const { describe, it, after, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const http = require('http')
const path = require('path')
const { promisify } = require('util')
const captureLogs = require('./util/captureLogs')
const closeSessionStores = require('./util/closeSessionStores')
const fakeDatabase = require('./util/fakeDatabase')
const fs = require('./util/fs')
const session = require('express-session')
const request = require('supertest')
const roosevelt = require('../roosevelt')
const sessionStore = require('../lib/sessionStore')
const Database = require('better-sqlite3')
const SqliteStore = sessionStore(session, 'sqlite')

describe('sqlite session store', () => {
  const appDir = path.join(__dirname, 'app/sessionStore')
  const startedApps = []
  let client
  let store

  // the store's methods, which take a callback, as functions that return a promise
  const [set, get, destroy, length, clear, touch, all] = ['set', 'get', 'destroy', 'length', 'clear', 'touch', 'all'].map(method => (...args) => promisify(store[method].bind(store))(...args))

  const liveSession = () => ({ cookie: { maxAge: 60000 }, user: 'someone' })

  beforeEach(() => {
    client = new Database(':memory:')
    store = new SqliteStore({ client, expired: { clear: false } })
  })

  afterEach(() => {
    client.close()
  })

  after(() => {
    closeSessionStores(startedApps)
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should refuse to be constructed without a client', () => {
    assert.throws(() => new SqliteStore({}), /A client must be directly provided/)
  })

  it('should store and retrieve a session', async () => {
    await set('abc', liveSession())

    const sess = await get('abc')
    assert.strictEqual(sess.user, 'someone')
  })

  it('should return nothing for a session that was never stored', async () => {
    assert.strictEqual(await get('nope'), null)
  })

  it('should overwrite a session that is set twice', async () => {
    await set('abc', liveSession())
    await set('abc', { cookie: { maxAge: 60000 }, user: 'someone else' })

    assert.strictEqual((await get('abc')).user, 'someone else')
    assert.strictEqual(await length(), 1, 'overwriting should not create a second row')
  })

  it('should destroy a session', async () => {
    await set('abc', liveSession())
    await destroy('abc')

    assert.strictEqual(await get('abc'), null)
  })

  it('should count the stored sessions', async () => {
    await set('a', liveSession())
    await set('b', liveSession())

    assert.strictEqual(await length(), 2)
  })

  it('should clear every session', async () => {
    await set('a', liveSession())
    await set('b', liveSession())
    await clear()

    assert.strictEqual(await length(), 0)
  })

  it('should return every session from all', async () => {
    await set('a', liveSession())
    await set('b', { cookie: { maxAge: 60000 }, user: 'another' })

    const rows = await all()
    assert.strictEqual(rows.length, 2)
    const users = rows.map(row => JSON.parse(row.sess).user)
    assert.ok(users.includes('someone'))
    assert.ok(users.includes('another'))
  })

  it('should extend the expiry of a session when touched', async () => {
    await set('abc', liveSession())
    const before = client.prepare('SELECT expire FROM sessions WHERE sid = ?').get('abc').expire

    const extended = new Date(Date.now() + 600000).toISOString()
    await touch('abc', { cookie: { expires: extended } })
    const after = client.prepare('SELECT expire FROM sessions WHERE sid = ?').get('abc').expire

    assert.strictEqual(after, extended)
    assert.ok(after > before, `touch should push the expiry out, got before=${before} after=${after}`)
  })

  it('should give a touched session a day to live when it carries no cookie expiry', async () => {
    await set('abc', liveSession())

    await touch('abc', { cookie: { maxAge: 600000 } }) // touch only uses cookie.expires
    const after = new Date(client.prepare('SELECT expire FROM sessions WHERE sid = ?').get('abc').expire).getTime()

    assert.ok(Math.abs(after - (Date.now() + 86400000)) < 60000, `expected roughly a day out, got ${new Date(after).toISOString()}`)
  })

  it('should not retrieve a session that has expired', async () => {
    await set('expired', { cookie: { maxAge: -1000 }, user: 'ghost' })

    assert.strictEqual(await get('expired'), null)
  })

  it('should delete expired sessions when clearExpiredSessions runs', async () => {
    await set('expired', { cookie: { maxAge: -1000 }, user: 'ghost' })
    await set('live', liveSession())

    store.clearExpiredSessions()

    assert.strictEqual(await length(), 1)
    assert.strictEqual((await get('live')).user, 'someone')
  })

  it('should start an interval to clear expired sessions when configured to', () => {
    const intervalClient = new Database(':memory:')
    const intervalStore = new SqliteStore({
      client: intervalClient,
      expired: { clear: true, intervalMs: 60000 }
    })

    try {
      assert.ok(intervalStore.interval, 'an interval should have been started')
      assert.strictEqual(intervalStore.interval.hasRef(), false, 'the interval should not keep the process alive')
    } finally {
      clearInterval(intervalStore.interval)
      intervalClient.close()
    }
  })

  it('should not start an interval when clearing is switched off', () => {
    assert.strictEqual(store.interval, undefined)
  })

  it('should be usable as the session store of a roosevelt app', async () => {
    fs.ensureDirSync(appDir)

    const app = roosevelt({
      appDir,
      makeBuildArtifacts: false,
      csrfProtection: false,
      htmlValidator: { enable: false },
      http: { enable: false },
      https: { enable: false },
      logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
      expressSession: true,
      expressSessionStore: { filename: path.join(appDir, 'sessions.sqlite') }
    })

    await app.initServer()
    startedApps.push(app.expressApp)

    assert.ok(app.expressApp.get('expressSessionStore'), 'roosevelt should have attached a session store')
  })

  it('should keep a session file given a relative filename in the app directory rather than the directory the process was started from', async () => {
    fs.ensureDirSync(appDir)

    const app = roosevelt({
      appDir,
      makeBuildArtifacts: false,
      csrfProtection: false,
      htmlValidator: { enable: false },
      http: { enable: false },
      https: { enable: false },
      logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
      expressSession: true,
      expressSessionStore: { filename: 'relative.sqlite' }
    })

    await app.initServer()
    startedApps.push(app.expressApp)

    assert.strictEqual(app.expressApp.get('expressSessionStore').client.name, path.join(appDir, 'relative.sqlite'))
    assert.ok(fs.existsSync(path.join(appDir, 'relative.sqlite')), 'the session file should be in the app directory')
    assert.strictEqual(fs.existsSync(path.join(process.cwd(), 'relative.sqlite')), false, 'the session file should not be in the directory the process was started from')
  })

  it('should close the sqlite database it opened when the app stops, and open it again when the app starts again', async () => {
    fs.ensureDirSync(appDir)

    const app = roosevelt({
      appDir,
      mode: 'production',
      makeBuildArtifacts: false,
      csrfProtection: false,
      htmlValidator: { enable: false },
      http: { port: 30490 },
      https: { enable: false },
      logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
      expressSession: true,
      expressSessionStore: { filename: 'reopened.sqlite' }
    })
    startedApps.push(app.expressApp)

    await app.startServer()
    const store = app.expressApp.get('expressSessionStore')
    assert.strictEqual(store.client.open, true)
    await promisify(store.set.bind(store))('kept', liveSession())

    await app.stopServer({ persistProcess: true })
    assert.strictEqual(store.client.open, false, 'the database should be closed once the app has stopped, or windows keeps the file locked')
    assert.strictEqual(store.interval, null, 'and expired sessions should no longer be cleared out')

    await app.startServer()
    try {
      assert.strictEqual(store.client.open, true, 'the database should be open again once the app is started again')
      assert.ok(store.interval, 'and clearing out expired sessions should have started again')
      const sess = await promisify(store.get.bind(store))('kept')
      assert.strictEqual(sess?.user, 'someone', 'the sessions kept before the app stopped should still be there')
    } finally {
      await app.stopServer({ persistProcess: true })
    }
  })

  describe('when the database cannot be reached', () => {
    let broken

    beforeEach(() => {
      broken = new SqliteStore({ client: new Database(':memory:'), expired: { clear: false } })
      broken.client = { prepare: () => { throw new Error('database is gone') } }
    })

    // returns the error a method gives its callback, which has to be called within half a second
    const callbackError = method => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the store never called back, so the error was swallowed')), 500)
      method(err => { clearTimeout(timer); resolve(err) })
    })

    it('should hand the error to set', async () => {
      const err = await callbackError(cb => broken.set('sid', liveSession(), cb))

      assert.ok(err instanceof Error, 'the callback should receive the error')
      assert.strictEqual(err.message, 'database is gone')
    })

    it('should hand the error to get', async () => {
      const err = await callbackError(cb => broken.get('sid', cb))

      assert.ok(err instanceof Error)
    })

    it('should hand the error to destroy', async () => {
      assert.ok(await callbackError(cb => broken.destroy('sid', cb)) instanceof Error)
    })

    it('should hand the error to length', async () => {
      assert.ok(await callbackError(cb => broken.length(cb)) instanceof Error)
    })

    it('should hand the error to clear', async () => {
      assert.ok(await callbackError(cb => broken.clear(cb)) instanceof Error)
    })

    it('should hand the error to touch', async () => {
      assert.ok(await callbackError(cb => broken.touch('sid', liveSession(), cb)) instanceof Error)
    })

    it('should hand the error to all', async () => {
      assert.ok(await callbackError(cb => broken.all(cb)) instanceof Error)
    })

    it('should not call the callback a second time with a result after reporting an error', async () => {
      let calls = 0
      await new Promise(resolve => {
        broken.all(() => { calls++; setTimeout(resolve, 20) })
      })

      assert.strictEqual(calls, 1, 'reporting an error should end the call')
    })
  })

  describe('inactivity based expiry', () => {
    // a session whose cookie is valid for years, as it is by default
    const longLivedSession = () => ({ cookie: { maxAge: 347126472000 }, user: 'someone' })

    // changes when a session was last used
    const backdate = (sid, msAgo) => client.prepare('UPDATE sessions SET lastAccessed = ? WHERE sid = ?').run(Date.now() - msAgo, sid)

    it('should default maxInactivity to roughly three months', () => {
      const defaultStore = new SqliteStore({ client: new Database(':memory:'), expired: { clear: false } })

      assert.strictEqual(defaultStore.maxInactivity, 7889238000)
    })

    it('should record when a session was last accessed', async () => {
      await set('abc', liveSession())

      const row = client.prepare('SELECT lastAccessed FROM sessions WHERE sid = ?').get('abc')
      assert.ok(row.lastAccessed > 0, 'lastAccessed should be stamped on write')
    })

    it('should update lastAccessed when a session is touched', async () => {
      await set('abc', liveSession())
      backdate('abc', 60000)
      const before = client.prepare('SELECT lastAccessed FROM sessions WHERE sid = ?').get('abc').lastAccessed

      await touch('abc', liveSession())

      const after = client.prepare('SELECT lastAccessed FROM sessions WHERE sid = ?').get('abc').lastAccessed
      assert.ok(after > before, `touch should refresh lastAccessed, got before=${before} after=${after}`)
    })

    it('should delete a session that has been inactive longer than maxInactivity', async () => {
      store = new SqliteStore({ client, maxInactivity: 1000, expired: { clear: false } })
      await set('dormant', longLivedSession())
      backdate('dormant', 5000)

      store.clearExpiredSessions()

      assert.strictEqual(await get('dormant'), null, 'a dormant session should be swept even though its cookie is still valid')
    })

    it('should keep a session that is still being used', async () => {
      store = new SqliteStore({ client, maxInactivity: 60000, expired: { clear: false } })
      await set('active', longLivedSession())

      store.clearExpiredSessions()

      assert.strictEqual((await get('active')).user, 'someone')
    })

    it('should keep a dormant session alive once it is touched again', async () => {
      store = new SqliteStore({ client, maxInactivity: 10000, expired: { clear: false } })
      await set('returning', longLivedSession())
      backdate('returning', 9000) // nearly swept

      await touch('returning', longLivedSession()) // the user comes back
      store.clearExpiredSessions()

      assert.strictEqual((await get('returning')).user, 'someone', 'touching should reset the inactivity clock')
    })

    it('should not sweep sessions whose cookie is still valid when maxInactivity is generous', async () => {
      store = new SqliteStore({ client, maxInactivity: 7889238000, expired: { clear: false } })
      await set('normal', longLivedSession())
      backdate('normal', 86400000) // idle for a day

      store.clearExpiredSessions()

      assert.strictEqual((await get('normal')).user, 'someone')
    })

    it('should add the lastAccessed column to a session file created before this feature existed', async () => {
      const legacy = new Database(':memory:')
      legacy.exec('CREATE TABLE IF NOT EXISTS sessions (sid TEXT NOT NULL PRIMARY KEY, sess JSON NOT NULL, expire TEXT NOT NULL)')
      legacy.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run('old', JSON.stringify(longLivedSession()), new Date(Date.now() + 347126472000).toISOString())

      const migrated = new SqliteStore({ client: legacy, expired: { clear: false } })

      const columns = legacy.prepare('PRAGMA table_info(sessions)').all().map(column => column.name)
      assert.ok(columns.includes('lastAccessed'), 'the column should have been added')

      migrated.clearExpiredSessions()
      const row = legacy.prepare('SELECT sid FROM sessions WHERE sid = ?').get('old')
      assert.ok(row, 'an existing session should not be wiped out by the upgrade')
      legacy.close()
    })

    it('should keep the sessions in a session file made by the previous version of the store', async () => {
      const previous = new Database(':memory:')
      previous.exec('CREATE TABLE IF NOT EXISTS sessions (sid TEXT NOT NULL PRIMARY KEY, sess JSON NOT NULL, expire TEXT NOT NULL, lastAccessed INTEGER)')
      const insert = previous.prepare('INSERT OR REPLACE INTO sessions VALUES (@sid, @sess, @expire, @lastAccessed)')
      insert.run({ sid: 'kept', sess: JSON.stringify(longLivedSession()), expire: new Date(Date.now() + 60000).toISOString(), lastAccessed: Date.now() })
      insert.run({ sid: 'gone', sess: JSON.stringify(longLivedSession()), expire: new Date(Date.now() - 60000).toISOString(), lastAccessed: Date.now() })

      store = new SqliteStore({ client: previous, expired: { clear: false } })
      assert.strictEqual((await get('kept')).user, 'someone')
      assert.strictEqual(await get('gone'), null, 'a session that had expired should still count as expired')

      const expires = new Date(Date.now() + 120000)
      await touch('kept', { ...longLivedSession(), cookie: { expires } })
      assert.strictEqual(previous.prepare('SELECT expire FROM sessions WHERE sid = ?').get('kept').expire, expires.toISOString(), 'the expiry should still be written as a date')

      store.clearExpiredSessions()
      assert.deepStrictEqual(previous.prepare('SELECT sid FROM sessions').all().map(row => row.sid), ['kept'])
      assert.deepStrictEqual(previous.prepare('PRAGMA table_info(sessions)').all().map(column => column.name), ['sid', 'sess', 'expire', 'lastAccessed'], 'the table should be unchanged')
      previous.close()
    })

    it('should be configurable through the expressSessionStore.maxInactivity param', async () => {
      fs.ensureDirSync(appDir)

      const app = roosevelt({
        appDir,
        makeBuildArtifacts: false,
        csrfProtection: false,
        htmlValidator: { enable: false },
        http: { enable: false },
        https: { enable: false },
        logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
        expressSession: true,
        expressSessionStore: { filename: path.join(appDir, 'configured.sqlite'), maxInactivity: 5000 }
      })

      await app.initServer()
      startedApps.push(app.expressApp)

      assert.strictEqual(app.expressApp.get('expressSessionStore').maxInactivity, 5000)
    })
  })

  describe('session cookie after a session is swept', () => {
    // starts an app that has a page which starts a session, and one that shows what is in it
    async function startApp (expressSession = true) {
      fs.ensureDirSync(appDir)
      const app = roosevelt({
        appDir,
        makeBuildArtifacts: false,
        csrfProtection: false,
        htmlValidator: { enable: false },
        http: { enable: false },
        https: { enable: false },
        logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
        expressSession,
        expressSessionStore: { filename: path.join(appDir, 'cookies.sqlite'), maxInactivity: 1000 },
        onServerInit: expressApp => {
          const router = expressApp.get('router')
          router.get('/login', (req, res) => { req.session.user = 'someone'; res.send('ok') })
          router.get('/me', (req, res) => res.send(String(req.session.user)))
        }
      })
      await app.initServer()
      startedApps.push(app.expressApp)
      return app.expressApp
    }

    it('should clear the stale cookie once the session it points at has been swept', async () => {
      const expressApp = await startApp()
      const login = await request(expressApp).get('/login')
      const cookie = login.headers['set-cookie']

      assert.strictEqual((await request(expressApp).get('/me').set('Cookie', cookie)).text, 'someone')

      // sweep the session
      const sessionStore = expressApp.get('expressSessionStore')
      sessionStore.client.prepare('UPDATE sessions SET lastAccessed = ?').run(Date.now() - 999999)
      sessionStore.clearExpiredSessions()

      const after = await request(expressApp).get('/me').set('Cookie', cookie)
      assert.strictEqual(after.text, 'undefined', 'the session data should be gone')
      assert.ok(/connect\.sid=;/.test(String(after.headers['set-cookie'] || '')), `expected the stale cookie to be cleared, got: ${after.headers['set-cookie']}`)
    })

    it('should not clear the cookie of a session that is still valid', async () => {
      const expressApp = await startApp()
      const login = await request(expressApp).get('/login')
      const cookie = login.headers['set-cookie']

      const response = await request(expressApp).get('/me').set('Cookie', cookie)

      assert.strictEqual(response.text, 'someone')
      assert.strictEqual(/connect\.sid=;/.test(String(response.headers['set-cookie'] || '')), false, 'a live session should keep its cookie')
    })

    // the cookie also has a dot before its signature
    it('should not clear the cookie of a session whose id has a dot in it', async () => {
      let made = 0
      const expressApp = await startApp({ secret: 'a secret', resave: false, saveUninitialized: false, genid: () => `server.1.${++made}` })
      const login = await request(expressApp).get('/login')
      const cookie = login.headers['set-cookie']

      const response = await request(expressApp).get('/me').set('Cookie', cookie)
      assert.strictEqual(response.text, 'someone')
      assert.strictEqual(response.headers['set-cookie'], undefined, 'a live session should keep its cookie')

      // one that was swept is still cleared
      const sessionStore = expressApp.get('expressSessionStore')
      sessionStore.client.prepare('UPDATE sessions SET lastAccessed = ?').run(Date.now() - 999999)
      sessionStore.clearExpiredSessions()
      const after = await request(expressApp).get('/me').set('Cookie', cookie)
      assert.ok(/connect\.sid=;/.test(String(after.headers['set-cookie'] || '')), `expected the stale cookie to be cleared, got: ${after.headers['set-cookie']}`)
    })

    it('should clear the stale cookie with the same options it was set with', async () => {
      const expressApp = await startApp({ secret: 'a secret', resave: false, saveUninitialized: false, name: 'visitor', cookie: { domain: 'example.com', path: '/me', sameSite: 'lax' } })

      const response = await request(expressApp).get('/me').set('Cookie', 'visitor=s%3Aswept.signature')
      const [cleared] = response.headers['set-cookie']
      assert.match(cleared, /^visitor=;/)
      for (const option of ['Domain=example.com', 'Path=/me', 'SameSite=Lax', 'HttpOnly']) assert.ok(cleared.includes(option), `expected ${option}, got: ${cleared}`)
    })

    it('should not try to clear anything when no session cookie was presented', async () => {
      const expressApp = await startApp()

      const response = await request(expressApp).get('/me')

      assert.strictEqual(/connect\.sid=;/.test(String(response.headers['set-cookie'] || '')), false)
    })

    it('should not mark the clearing cookie https only over plain http when the session cookie is secure: \'auto\'', async () => {
      // browsers ignore an https only cookie that arrives over http
      const expressApp = await startApp()
      const login = await request(expressApp).get('/login')
      const cookie = login.headers['set-cookie']
      const sessionStore = expressApp.get('expressSessionStore')
      sessionStore.client.prepare('UPDATE sessions SET lastAccessed = ?').run(Date.now() - 999999)
      sessionStore.clearExpiredSessions()

      const after = await request(expressApp).get('/me').set('Cookie', cookie)
      const cleared = String(after.headers['set-cookie'] || '')

      assert.ok(/connect\.sid=;/.test(cleared), `expected the stale cookie to be cleared, got: ${cleared}`)
      assert.strictEqual(/;\s*Secure/i.test(cleared), false, `the clearing cookie should not be marked https only over plain http, got: ${cleared}`)
    })
  })

  describe('an expressSession config of the app\'s own', () => {
    function startApp (expressSession) {
      fs.ensureDirSync(appDir)
      const app = roosevelt({
        appDir,
        makeBuildArtifacts: false,
        csrfProtection: false,
        htmlValidator: { enable: false },
        http: { enable: false },
        https: { enable: false },
        logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
        expressSession,
        expressSessionStore: { filename: path.join(appDir, 'ownConfig.sqlite') },
        onServerInit: expressApp => {
          const router = expressApp.get('router')
          router.get('/login', (req, res) => { req.session.user = 'someone'; res.send('ok') })
          router.get('/look', (req, res) => res.send(String(req.session.user)))
        }
      })
      return app.initServer().then(() => {
        startedApps.push(app.expressApp)
        return app.expressApp
      })
    }

    // gets the cookie an app sets when a session is started, without its name and value
    async function cookieOptions (expressSession) {
      const expressApp = await startApp(expressSession)
      expressApp.set('trust proxy', true) // so that a request can say it came over https
      const [cookie] = (await request(expressApp).get('/login').set('X-Forwarded-Proto', 'https')).headers['set-cookie']
      return cookie.replace(/^[^;]*; /, '').replace(/Expires=\w+, \d+ \w+ (\d+) [^;]+/, 'Expires=$1')
    }
    const farOff = new Date(Date.now() + 347126472000).getUTCFullYear()

    it('should keep the default of every setting the config leaves out', async () => {
      assert.strictEqual(await cookieOptions({}), `Path=/; Expires=${farOff}; HttpOnly; Secure; SameSite=Strict`)
      assert.strictEqual(await cookieOptions({ cookie: { sameSite: 'lax' } }), `Path=/; Expires=${farOff}; HttpOnly; Secure; SameSite=Lax`)
      assert.strictEqual(await cookieOptions({ cookie: { path: '/login', secure: false } }), `Path=/login; Expires=${farOff}; HttpOnly; SameSite=Strict`)

      // a visitor who has nothing in their session is not given one
      const expressApp = await startApp({ cookie: { sameSite: 'lax' } })
      const response = await request(expressApp).get('/look')
      assert.strictEqual(response.text, 'undefined')
      assert.strictEqual(response.headers['set-cookie'], undefined)
    })

    it('should let the config turn a default off', async () => {
      assert.strictEqual(await cookieOptions({ cookie: { maxAge: null, sameSite: false } }), 'Path=/; HttpOnly; Secure')
      assert.strictEqual(await cookieOptions({ cookie: { expires: new Date('2100-01-02') } }), 'Path=/; Expires=2100; HttpOnly; Secure; SameSite=Strict')
      assert.ok((await request(await startApp({ saveUninitialized: true })).get('/look')).headers['set-cookie'])
    })

    it('should keep the defaults of a cookie config that is a function', async () => {
      const cookie = req => ({ domain: 'example.com', sameSite: req.path === '/login' ? 'lax' : 'strict' })
      assert.strictEqual(await cookieOptions({ cookie }), `Domain=example.com; Path=/; Expires=${farOff}; HttpOnly; Secure; SameSite=Lax`)

      // over plain http, where a cookie marked https only would not be kept
      const expressApp = await startApp({ cookie })
      assert.doesNotMatch(String((await request(expressApp).get('/login')).headers['set-cookie']), /Secure/)
      assert.match(String((await request(expressApp).get('/look').set('Cookie', 'connect.sid=s%3Aswept.signature')).headers['set-cookie']), /^connect\.sid=; Domain=example\.com;.*SameSite=Strict/)
    })

    it('should sign the session cookie with the app\'s own secret rather than the generated one', async () => {
      const expressApp = await startApp({ secret: 'the app\'s own secret' })
      const login = await request(expressApp).get('/login')
      const value = decodeURIComponent(String(login.headers['set-cookie']).match(/connect\.sid=([^;]+)/)[1])

      assert.ok(value.startsWith('s:'), 'the cookie should be signed')
      assert.notStrictEqual(require('cookie-signature').unsign(value.slice(2), 'the app\'s own secret'), false, 'the cookie should be signed with the app\'s own secret')
    })

    it('should not generate a secret for an app that has its own, or need to be able to write one', async () => {
      const secretFile = path.join(appDir, 'secrets/sessionSecret.json')
      fs.removeSync(path.join(appDir, 'secrets'))
      await startApp({ secret: 'the app\'s own secret' })
      assert.strictEqual(fs.existsSync(secretFile), false)

      await startApp({})
      assert.ok(fs.readJsonSync(secretFile).secret, 'an app whose own config has no secret should still be given one')

      // nothing can be written to the secrets folder while there is a file in its place
      fs.removeSync(path.join(appDir, 'secrets'))
      fs.outputFileSync(path.join(appDir, 'secrets'), 'not a folder')
      try {
        const expressApp = await startApp({ secret: 'the app\'s own secret' })
        assert.strictEqual((await request(expressApp).get('/login')).status, 200)
      } finally {
        fs.removeSync(path.join(appDir, 'secrets'))
      }
    })

    it('should use a store the app put in its own expressSession config rather than make one in its place', async () => {
      const ownStore = new session.MemoryStore()
      const expressApp = await startApp({ store: ownStore })
      const login = await request(expressApp).get('/login')

      assert.strictEqual(expressApp.get('expressSessionStore'), ownStore)
      assert.strictEqual(Object.keys(ownStore.sessions).length, 1, 'the session should be kept in the app\'s own store')
      assert.ok(login.headers['set-cookie'])
    })
  })
})

// each database, with each driver that can be used for it
for (const [dialect, driver] of [['postgres', 'pg'], ['mysql', 'mysql2'], ['mysql', 'mariadb']]) {
  describe(`${dialect} session store, with ${driver}`, () => {
    const Store = sessionStore(session, dialect)
    const store = client => {
      const made = new Store({ client, expired: { clear: false } })
      for (const method of ['set', 'get', 'destroy', 'touch', 'length', 'clear', 'all']) made[method] = promisify(made[method].bind(made))
      return made
    }

    it('keeps, finds, touches, counts, lists, and deletes sessions', async () => {
      const db = fakeDatabase(driver)
      const sessions = store(db)
      await sessions.set('a', { cookie: { maxAge: 60000 }, email: 'a@example.com' })
      await sessions.set('b', { cookie: { maxAge: 60000 }, email: 'b@example.com' })
      await sessions.set('b', { cookie: { maxAge: 60000 }, email: 'b2@example.com' }) // replaces the one before
      assert.deepStrictEqual(await sessions.get('a'), { cookie: { maxAge: 60000 }, email: 'a@example.com' })
      assert.deepStrictEqual(await sessions.get('b'), { cookie: { maxAge: 60000 }, email: 'b2@example.com' })
      assert.strictEqual(await sessions.get('nope'), null)
      assert.strictEqual(await sessions.length(), 2)
      assert.deepStrictEqual((await sessions.all()).map(one => one.id).sort(), ['a', 'b'])

      const before = db.sessions.get('a').expire
      await sessions.touch('a', { cookie: { expires: new Date(Date.now() + 3600000) } })
      assert.ok(db.sessions.get('a').expire > before)

      await sessions.destroy('a')
      assert.strictEqual(await sessions.get('a'), null)
      await sessions.clear()
      assert.strictEqual(await sessions.length(), 0)
    })

    it('does not find a session that has expired, and clears out expired and long unused ones', async () => {
      const db = fakeDatabase(driver)
      const made = new Store({ client: db, maxInactivity: 1000, expired: { clear: false } })
      const sessions = store(db)
      await sessions.set('old', { cookie: { maxAge: 60000 } })
      db.sessions.get('old').expire = Date.now() - 1
      assert.strictEqual(await sessions.get('old'), null)
      await sessions.set('unused', { cookie: { maxAge: 60000 } })
      db.sessions.get('unused').last_accessed = Date.now() - 5000
      await sessions.set('used', { cookie: { maxAge: 60000 } })
      await made.clearExpiredSessions()
      assert.deepStrictEqual([...db.sessions.keys()], ['used'])
    })

    it('reports a query that failed, including from a client that resolves to { error } rather than rejecting', async () => {
      const error = new Error('the database is down')
      const sessions = store({ query: async sql => /^\s*CREATE/.test(sql) ? { rows: [] } : { error } })
      await assert.rejects(sessions.get('a'), /the database is down/)
    })

    it('tries to make its table again after the database could not be reached when the app started', async () => {
      const db = fakeDatabase(driver)
      let down = true
      const query = db.query.bind(db)
      db.query = async (sql, params) => {
        if (down) throw new Error('the database is not up yet')
        return query(sql, params)
      }
      const sessions = store(db)
      await assert.rejects(sessions.get('a'), /the database is not up yet/)

      down = false // the database comes up

      await sessions.set('a', { cookie: { maxAge: 60000 }, email: 'a@example.com' })
      assert.deepStrictEqual(await sessions.get('a'), { cookie: { maxAge: 60000 }, email: 'a@example.com' })
      assert.ok(db.statements.some(sql => /^\s*CREATE TABLE/.test(sql)), 'the table should have been made once the database was up')
    })

    it('needs a client, and a table name that is only a name', () => {
      assert.throws(() => new Store({}), /client with a query method/)
      assert.throws(() => new Store({ client: fakeDatabase(driver), table: 'sessions; drop table x' }), /plain name/)
    })
  })
}

describe('database session store presets', () => {
  const appDir = path.join(__dirname, 'app/sessionStorePresets')
  const port = 30350
  const context = {}

  function config (options = {}) {
    return {
      appDir,
      makeBuildArtifacts: true,
      csrfProtection: false,
      htmlValidator: { enable: false },
      viewEngine: 'html: teddy',
      https: { enable: false },
      http: { port },
      logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
      expressSession: true,
      onBeforeControllers: app => {
        app.get('router').route('/count').get((req, res) => {
          req.session.visits = (req.session.visits || 0) + 1
          res.send(String(req.session.visits))
        })
      },
      ...options
    }
  }

  // visits a page that counts the visits in a session twice, and returns what it said both times
  async function visitTwice () {
    const get = cookie => new Promise((resolve, reject) => http.get({ host: 'localhost', port, path: '/count', agent: false, headers: cookie ? { cookie } : {} }, response => {
      let body = ''
      response.on('data', chunk => { body += chunk })
      response.on('end', () => resolve({ body, cookie: response.headers['set-cookie']?.[0]?.split(';')[0] }))
    }).on('error', reject))
    const first = await get()
    const second = await get(first.cookie)
    return [first.body, second.body]
  }

  afterEach(async () => {
    if (context.app) await context.app.stopServer({ persistProcess: true })
    context.app = null
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  for (const [preset, driver, name] of [['postgres', 'pg', 'PostgresStore'], ['mysql', 'mysql2', 'MysqlStore'], ['mariadb', 'mariadb', 'MysqlStore']]) {
    it(`keeps sessions in the app's own database with the ${preset} preset, which it sets as app.get('db') in its onBeforeMiddleware event`, async () => {
      fs.ensureDirSync(appDir)
      const db = fakeDatabase(driver)
      context.app = roosevelt(config({
        expressSessionStore: { preset },
        onBeforeMiddleware: app => app.set('db', db)
      }))
      await context.app.startServer()
      assert.strictEqual(context.app.expressApp.get('expressSessionStore').constructor.name, name)
      assert.deepStrictEqual(await visitTwice(), ['1', '2'])
      assert.strictEqual(db.sessions.size, 1)
    })
  }

  it('keeps sessions in the database given to it as presetOptions.client, such as a connection pool', async () => {
    fs.ensureDirSync(appDir)
    const db = fakeDatabase('pg')
    context.app = roosevelt(config({ expressSessionStore: { preset: 'postgres', presetOptions: { client: db } } }))
    await context.app.startServer()
    assert.deepStrictEqual(await visitTwice(), ['1', '2'])
    assert.strictEqual(db.sessions.size, 1)
  })

  it('refuses without a database to keep sessions in', async () => {
    fs.ensureDirSync(appDir)
    await assert.rejects(roosevelt(config({ expressSessionStore: { preset: 'postgres' } })).initServer(), /needs a database/)
  })

  it('logs an error when there is no preset by the given name', async () => {
    fs.ensureDirSync(appDir)
    captureLogs.start()
    await roosevelt(config({ logging: { methods: { info: false } }, expressSessionStore: { preset: 'postgresql' } })).initServer()

    const captured = captureLogs.stop()
    assert.match(captured, /There is no "postgresql" session store preset/)
    assert.match(captured, /Did you mean: postgres\?/)
  })
})
