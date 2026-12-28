// session stores for express-session that also delete sessions nobody has used in a while. one keeps them in a sqlite file, and the others keep them in a postgresql, mysql, or mariadb database
//
// the sqlite store began as a hard fork of better-sqlite3-session-store: https://github.com/attestate/better-sqlite3-session-store, with the changes from this PR: https://github.com/attestate/better-sqlite3-session-store/pull/12
//
// times are kept as milliseconds since 1970, apart from the expiry in the sqlite store, which is an iso 8601 date in utc
const oneDay = 86400000
const noop = () => {}

// what the postgresql, mysql, and mariadb stores have in common. their client is anything with a query(sql, params) method, such as a connection pool
const server = {
  hasClient: client => typeof client?.query === 'function',
  lastAccessed: 'last_accessed',
  time: ms => ms,

  // the rows come back as { rows } from pg, [rows, fields] from mysql2, and the rows themselves from mariadb. a client can also return { error } if the query failed
  query: async (client, sql, params) => {
    const result = await client.query(sql, params)
    if (result?.error) throw result.error
    if (Array.isArray(result)) return Array.isArray(result[0]) ? result[0] : result
    return result?.rows ?? []
  }
}

const mysql = {
  ...server,
  name: 'MysqlStore',
  clientError: 'A client with a query method, such as a connection pool, must be provided to the MySQL or MariaDB session store',
  placeholder: () => '?',
  create: table => [
    `CREATE TABLE IF NOT EXISTS ${table} (sid VARCHAR(255) NOT NULL PRIMARY KEY, sess JSON NOT NULL, expire BIGINT NOT NULL, last_accessed BIGINT, INDEX ${table}_expire_index (expire))` // mysql has no CREATE INDEX IF NOT EXISTS
  ],
  upsert: table => `INSERT INTO ${table} (sid, sess, expire, last_accessed) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE sess = VALUES(sess), expire = VALUES(expire), last_accessed = VALUES(last_accessed)`
}

const dialects = {
  // the client is a better-sqlite3 database, which returns its results immediately, so this store calls back immediately too
  sqlite: {
    name: 'SqliteStore',
    hasClient: client => typeof client?.prepare === 'function',
    clientError: 'A client must be directly provided to the SQLite session store: a better-sqlite3 database',
    query: (client, sql, params = []) => {
      const statement = client.prepare(sql)
      return statement.reader ? statement.all(...params) : statement.run(...params) // all() only works for statements that return rows
    },
    placeholder: () => '?',
    time: ms => new Date(ms).toISOString(),
    lastAccessed: 'lastAccessed',
    create: table => [
      `CREATE TABLE IF NOT EXISTS ${table} (sid TEXT NOT NULL PRIMARY KEY, sess JSON NOT NULL, expire TEXT NOT NULL, lastAccessed INTEGER)`,
      `CREATE INDEX IF NOT EXISTS ${table}_expire_index ON ${table} (expire)`
    ],

    // adds the lastAccessed column to a table made before it existed, with every session counted as used now
    upgrade: store => {
      if (store.query(`PRAGMA table_info(${store.table})`).some(column => column.name === 'lastAccessed')) return
      store.query(`ALTER TABLE ${store.table} ADD COLUMN lastAccessed INTEGER`)
      store.query(`UPDATE ${store.table} SET lastAccessed = ?`, [Date.now()])
    },
    upsert: table => `INSERT OR REPLACE INTO ${table} (sid, sess, expire, lastAccessed) VALUES (?, ?, ?, ?)`,
    returnsRows: true
  },

  postgres: {
    ...server,
    name: 'PostgresStore',
    clientError: 'A client with a query method, such as a connection pool, must be provided to the PostgreSQL session store',
    placeholder: n => `$${n}`,
    create: table => [
      `CREATE TABLE IF NOT EXISTS ${table} (sid TEXT NOT NULL PRIMARY KEY, sess JSONB NOT NULL, expire BIGINT NOT NULL, last_accessed BIGINT)`,
      `CREATE INDEX IF NOT EXISTS ${table}_expire_index ON ${table} (expire)`
    ],
    upsert: table => `INSERT INTO ${table} (sid, sess, expire, last_accessed) VALUES (?, ?, ?, ?) ON CONFLICT (sid) DO UPDATE SET sess = excluded.sess, expire = excluded.expire, last_accessed = excluded.last_accessed`
  },

  mysql,
  mariadb: mysql
}

// calls a function with a value, once the value resolves if it is a promise
const after = (value, next) => value instanceof Promise ? value.then(next) : next(value)

// some drivers parse the json themselves
const parse = sess => typeof sess === 'string' ? JSON.parse(sess) : sess

module.exports = ({ Store }, dialectName) => {
  const dialect = dialects[dialectName]

  class SessionStore extends Store {
    // maxInactivity is how long a session can go unused before it is deleted, whenever its cookie expires. expired says whether to delete sessions that are expired or unused, and how often
    constructor ({ client, table, maxInactivity, expired } = {}) {
      super()
      if (!dialect.hasClient(client)) throw new Error(dialect.clientError)
      this.client = client
      this.table = table || 'sessions'
      if (!/^[a-z_][a-z0-9_]*$/i.test(this.table)) throw new Error(`The session store's table name must be a plain name, which ${this.table} is not`)
      this.maxInactivity = maxInactivity ?? 7889238000 // three months
      this.expired = { clear: expired?.clear ?? true, intervalMs: expired?.intervalMs ?? 900000 }
      this.prepareTable()
      this.reopen()
    }

    // runs a query written with ? for each value
    query (sql, params) {
      let n = 0
      return dialect.query(this.client, sql.replace(/\?/g, () => dialect.placeholder(++n)), params)
    }

    // makes the table, which every other method waits for. a failed attempt is forgotten so that the next method tries again, since the database could still be starting up
    prepareTable () {
      const created = dialect.create(this.table).reduce((previous, sql) => after(previous, () => this.query(sql)), undefined)
      this.ready = after(created, () => dialect.upgrade?.(this))
      if (this.ready instanceof Promise) this.ready.catch(() => { this.ready = null })
    }

    // runs an operation once the table is ready, then calls back with its result or error
    run (operation, cb) {
      let result
      try {
        if (this.ready === null) this.prepareTable()
        result = after(this.ready, operation)
      } catch (err) {
        return cb(err)
      }
      if (result instanceof Promise) return result.then(value => cb(null, value), cb)
      cb(null, result)
    }

    clearExpiredSessions () {
      return this.run(() => after(
        this.query(`DELETE FROM ${this.table} WHERE expire <= ?`, [dialect.time(Date.now())]),
        () => this.query(`DELETE FROM ${this.table} WHERE ${dialect.lastAccessed} IS NOT NULL AND ${dialect.lastAccessed} < ?`, [Date.now() - this.maxInactivity])
      ), err => err && console.error(err))
    }

    set (sid, sess, cb = noop) {
      const now = Date.now()
      this.run(() => this.query(dialect.upsert(this.table), [sid, JSON.stringify(sess), dialect.time(now + (sess.cookie?.maxAge || oneDay)), now]), cb)
    }

    get (sid, cb = noop) {
      this.run(() => after(this.query(`SELECT sess FROM ${this.table} WHERE sid = ? AND expire > ?`, [sid, dialect.time(Date.now())]), ([row]) => row ? parse(row.sess) : null), cb)
    }

    destroy (sid, cb = noop) {
      this.run(() => this.query(`DELETE FROM ${this.table} WHERE sid = ?`, [sid]), cb)
    }

    touch (sid, sess, cb = noop) {
      const expire = sess?.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + oneDay
      this.run(() => this.query(`UPDATE ${this.table} SET expire = ?, ${dialect.lastAccessed} = ? WHERE sid = ? AND expire > ?`, [dialect.time(expire), Date.now(), sid, dialect.time(Date.now())]), cb)
    }

    length (cb = noop) {
      this.run(() => after(this.query(`SELECT COUNT(*) AS count FROM ${this.table}`), ([row]) => Number(row.count)), cb) // some drivers return a string or a bigint
    }

    clear (cb = noop) {
      this.run(() => this.query(`DELETE FROM ${this.table}`), cb)
    }

    // gets every session, or the table's rows from the sqlite store
    all (cb = noop) {
      if (dialect.returnsRows) return this.run(() => this.query(`SELECT * FROM ${this.table}`), cb)
      this.run(() => after(this.query(`SELECT sid, sess FROM ${this.table} WHERE expire > ?`, [dialect.time(Date.now())]), rows => rows.map(row => ({ ...parse(row.sess), id: row.sid }))), cb)
    }

    // stops deleting expired sessions
    close () {
      clearInterval(this.interval)
      this.interval = null
    }

    // starts deleting expired sessions, or starts again after close
    reopen () {
      if (this.expired.clear) this.interval ??= setInterval(() => this.clearExpiredSessions(), this.expired.intervalMs).unref()
    }
  }

  Object.defineProperty(SessionStore, 'name', { value: dialect.name })
  return SessionStore
}
