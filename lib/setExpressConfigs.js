// sets up everything the app's routes rely on: sessions, request parsing, csrf protection, security headers, and view engines
const { randomBytes } = require('crypto')
const fs = require('fs')
const { METHODS } = require('http')
const path = require('path')
const cookieParser = require('cookie-parser')
const { csrfSync } = require('csrf-sync')
const session = require('express-session')
const helmet = require('helmet')
const sessionStore = require('./sessionStore')
const setDebugMarkup = require('./tools/debugMarkup')
const didYouMean = require('./tools/didYouMean')
const docsUrl = require('./tools/docsUrl')
const { readJson } = require('./tools/files')
const requireFromApp = require('./tools/requireFromApp')
const { viewsFolder } = require('./tools/viewsFolder')
const wildcardMatch = require('./tools/wildcardMatch')
const { cspNonce } = require('../config')

module.exports = app => {
  const express = app.get('express')
  const logger = app.get('logger')
  const params = app.get('params')
  const startupNotice = require('./tools/startupNotice')(app)
  const isStaticSite = params.makeBuildArtifacts === 'staticsOnly'

  // answers a request with one of the error pages that take no error
  const showErrorPage = (name, req, res) => {
    setDebugMarkup(req, res)
    return require(params.errorPages[name])(app, req, res)
  }

  // add res.redirectLocal, which works like res.redirect, but leads to the home page instead of to another site
  app.response.redirectLocal = function (...args) {
    const address = args.pop()
    const base = `https://${this.req.get('host')}`
    const url = typeof address === 'string' && URL.parse(address, base)
    const isLocal = url && url.host === new URL(base).host && !url.pathname.startsWith('//')
    this.redirect(args[0] ?? 302, isLocal ? url.pathname + url.search + url.hash : `${params.routePrefix}/`)
  }

  // use what a proxy says about a request, such as the visitor's address
  if (params.trustProxy !== false) app.set('trust proxy', params.trustProxy)

  app.use(cookieParser())

  // give templates a nonce that is different in every response. see cspNonce in config.js
  app.use((req, res, next) => {
    res.locals.cspNonce = randomBytes(16).toString('base64url')
    next()
  })

  // enable sessions
  if (params.expressSession && !isStaticSite) {
    const { instance, preset, presetOptions, filename, maxInactivity } = params.expressSessionStore
    const storeOptions = { table: presetOptions.table, maxInactivity, expired: { intervalMs: presetOptions.checkPeriod } }
    const presets = ['default', 'postgres', 'mysql', 'mariadb', 'express-session-default']
    let store = params.expressSession.store || instance

    if (store || preset === 'express-session-default') {
      // there is no store to make
    } else if (preset === 'default') {
      if (params.mode === 'production-proxy' || (params.localhostOnly && !params.hostPublic)) startupNotice('sessionStoreScaling', `Session store as-configured keeps sessions in a file on this server only, so no other server can read them. If you run your app on more than one server, a visitor will be signed out whenever a request lands on a different one than signed them in. If you want to replicate your app across multiple servers, switch to a session store every server can reach, such as Roosevelt's postgres, mysql, or mariadb presets, or Redis. Read more about scaling sessions in the Roosevelt docs: ${docsUrl}/deployment`)

      const Database = require('better-sqlite3')
      const openDatabase = () => {
        // sqlite keeps the database in memory if it is named :memory:, or in a temporary file if it has no name
        const isFile = filename && filename !== ':memory:'
        const file = isFile ? path.resolve(app.get('appDir'), filename) : filename || ''
        if (isFile) fs.mkdirSync(path.dirname(file), { recursive: true })
        const database = new Database(file)
        database.pragma('journal_mode = WAL')
        return database
      }
      store = new (sessionStore(session, 'sqlite'))({ client: openDatabase(), ...storeOptions })

      // close the database when the app shuts down, and open it again if the app is started again
      const { close, reopen } = store
      store.close = () => {
        close.call(store)
        if (store.client.open) store.client.close()
      }
      store.reopen = () => {
        if (!store.client.open) {
          store.client = openDatabase()
          store.prepareTable() // a database in memory comes back empty
        }
        reopen.call(store)
      }
    } else if (presets.includes(preset)) {
      const client = presetOptions.client || app.get('db')
      if (!client) throw new Error(`The ${preset} session store preset needs a database to keep sessions in: pass a client with a query method, such as a connection pool, as expressSessionStore.presetOptions.client, or set your app's database as app.get('db') in its onBeforeMiddleware event.`)
      store = new (sessionStore(session, preset))({ client, ...storeOptions })
    } else logger.error(`There is no "${preset}" session store preset, so sessions will be kept in memory and lost whenever the app restarts. The presets are: ${presets.join(', ')}.${didYouMean(preset, presets)}`)

    // fill in what the app's own session config leaves out
    const { cookie, ...ownOptions } = params.expressSession // true has neither
    const cookieDefaults = {
      secure: 'auto', // only send it over https if the request came over https
      sameSite: 'strict',
      maxAge: 347126472000 // about 11 years
    }
    const sessionOptions = {
      resave: false, // do not save a session that a request did not change
      saveUninitialized: false, // do not save a new session that has nothing in it
      ...ownOptions,
      cookie: typeof cookie === 'function'
        ? req => ({ ...cookieDefaults, secure: req.secure, ...cookie(req) }) // express-session does not understand auto here
        : { ...cookieDefaults, ...cookie }
    }
    sessionOptions.secret ??= readJson(path.join(params.secretsPath, 'sessionSecret.json')).secret
    if (store) sessionOptions.store = store

    const expressSession = session(sessionOptions)
    app.use(expressSession)
    app.set('expressSession', expressSession)
    app.set('expressSessionStore', store)

    // warn once if a request in a production mode comes over plain http, since its session cookie will not be marked https only
    if (sessionOptions.cookie.secure === 'auto' && params.mode !== 'development') {
      let hasWarned = false
      app.use((req, res, next) => {
        if (!hasWarned && !req.secure) {
          hasWarned = true
          startupNotice('insecureSessionCookie', `Roosevelt is handing out session cookies that are not marked HTTPS only, because requests are reaching this app over plain HTTP. Anyone able to watch the network can read them and use them to sign in as your users. If a web server sits in front of this app, check that it serves HTTPS and that it sets the \`X-Forwarded-Proto\` header, and check that \`trustProxy\` matches how many web servers are in front. Read more: ${docsUrl}/deployment`)
        }
        next()
      })
    }

    // clear the cookie of a session that no longer exists, which express-session leaves in the browser when it starts a new one
    const cookieName = sessionOptions.name || 'connect.sid'
    app.use((req, res, next) => {
      const value = req.cookies[cookieName] || ''
      const id = value.startsWith('s:') ? value.slice(2, value.lastIndexOf('.')) : value // a signed cookie is s:<id>.<signature>
      if (id && req.sessionID && id !== req.sessionID) {
        const { maxAge, expires, secure, ...cookieOptions } = typeof sessionOptions.cookie === 'function' ? sessionOptions.cookie(req) : sessionOptions.cookie
        res.clearCookie(cookieName, { path: '/', httpOnly: true, ...cookieOptions, secure: secure === 'auto' ? req.secure : secure })
      }
      next()
    })
  }

  // set security headers, after sessions, which the functions in a policy can use, and before anything that can refuse a request
  if (params.mode !== 'development' && params.helmet) {
    let { contentSecurityPolicy } = params.helmet
    if (contentSecurityPolicy === undefined) {
      // use helmet's default policy, but allow what ordinary pages do. null leaves a directive out
      contentSecurityPolicy = {
        directives: {
          'script-src': [...helmet.contentSecurityPolicy.getDefaultDirectives()['script-src'], cspNonce], // inline scripts that carry the response's nonce, such as the app generator's layouts
          'form-action': null // forms that submit to other sites, or lead to them, such as to pay or to sign in
        }
      }
    }
    const overHttps = helmet({ ...params.helmet, contentSecurityPolicy })
    let overHttp = overHttps

    // helmet adds upgrade-insecure-requests to a policy that does not mention it, which breaks pages on a site without https, so it is left out over http: https://github.com/rooseveltframework/roosevelt/issues/964
    if (typeof contentSecurityPolicy === 'object') {
      const { directives } = contentSecurityPolicy
      if (!Object.keys(directives || {}).some(name => /^upgrade-?insecure-?requests$/i.test(name))) overHttp = helmet({ ...params.helmet, contentSecurityPolicy: { ...contentSecurityPolicy, directives: { ...directives, 'upgrade-insecure-requests': null } } })
    }
    app.use((req, res, next) => (req.secure ? overHttps : overHttp)(req, res, next))

    // do not have browsers only use https for localhost, since that would cover every other app on the same computer too
    app.use((req, res, next) => {
      if (/(^|\.)localhost$/i.test(req.hostname)) res.removeHeader('Strict-Transport-Security')
      next()
    })

    // have browsers keep using a page they already have if only its nonce would be different
    app.use((req, res, next) => {
      const nonce = res.locals.cspNonce
      const getPolicies = () => Object.entries(res.getHeaders()).filter(([, value]) => String(value).includes(nonce))
      if (!getPolicies().length) return next()

      const { send } = res
      res.send = (...args) => {
        const [body] = args
        if (args.length === 1 && typeof body === 'string' && body.includes(nonce)) { // express 4 can be given a status too, which it only sets after this
          const policies = getPolicies()
          const etag = res.get('ETag') || app.get('etag fn')?.(Buffer.from(`${body}${policies}`.replaceAll(nonce, '')))
          if (etag) res.set('ETag', etag)
          if (req.fresh) for (const [name] of policies) res.removeHeader(name) // the page they have only works with the policy it came with
        }
        return send.apply(res, args)
      }
      next()
    })
  }

  // log requests
  if (params.logging.methods.http) app.use(require('morgan')('combined'))

  // refuse an address with a nul character in it, which some databases fail on
  if (params.cleanText) {
    app.use((req, res, next) => {
      if (!req.url.includes('%00')) return next()
      next(Object.assign(new Error('There is a NUL character in the address'), { status: 400 }))
    })
  }

  // parse request bodies
  app.use(express.urlencoded(params.bodyParser.urlEncoded))
  app.use(express.json(params.bodyParser.json))

  app.use((req, res, next) => {
    req.body ??= {} // express 5 leaves this undefined when there is no body, such as when a form is submitted empty

    // treat a POST request as the method its X-HTTP-Method-Override header names, for clients that cannot send that method
    req.originalMethod ??= req.method
    if (req.originalMethod === 'POST') {
      res.vary('X-HTTP-Method-Override')
      const method = req.get('X-HTTP-Method-Override')?.split(',')[0].trim().toUpperCase()
      if (METHODS.includes(method)) req.method = method
    }
    next()
  })

  // enable csrf protection
  const csrfProtection = !isStaticSite && params.csrfProtection
  const { requireTokens, blockCrossSiteRequests } = csrfProtection || {}
  const isExempt = req => wildcardMatch(req.path, csrfProtection?.exemptions || [])
  const isTrusted = req => req.headers['sec-fetch-site'] === 'same-origin' || [].concat(csrfProtection.trustedOrigins || []).includes(req.headers.origin)
  if (requireTokens && !params.expressSession) logger.warn('`csrfProtection` is set to require tokens, but `expressSession` is disabled. You must enable `expressSession` for tokens to work properly.')

  // block requests from other sites, unless every request needs a token anyway
  if (csrfProtection && blockCrossSiteRequests !== false && requireTokens !== true) {
    app.use((req, res, next) => {
      const { origin, 'sec-fetch-site': site } = req.headers
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || isExempt(req) || isTrusted(req)) return next()
      if (!site && requireTokens === 'whenHeaderMissing') return next()
      if (site) logger.warn(`Blocked a ${req.method} request to ${req.url} because the browser said it came from ${site === 'same-site' ? 'another subdomain or port of your site' : 'another site'}. ${origin && origin !== 'null' ? `Add ${origin} to \`csrfProtection.trustedOrigins\`` : 'It did not say which one, so add this route to `csrfProtection.exemptions`'} if you expect it.`)
      else logger.warn(`Blocked a ${req.method} request to ${req.url} because it did not say where it came from, which is what anything other than a browser will do. Add this route to \`csrfProtection.exemptions\` if you expect it.`)
      return showErrorPage('forbidden', req, res)
    })
  }

  // enable multipart forms. this comes after the check above so that the files in a blocked request are never saved, and before the one below so that a token in the form can be found
  if (typeof params.formidable === 'object') require('./enableMultipart')(app)

  // clean up the text in request bodies
  if (params.cleanText) {
    app.use((req, res, next) => {
      const isForm = req.is(['urlencoded', 'multipart']) && !isExempt(req) // other servers post to the exempt routes, and some of them sign exactly what they send
      const parts = [req.body]
      for (const part of parts) {
        if (!Array.isArray(part) && ![Object.prototype, null].includes(Object.getPrototypeOf(part))) continue // such as a buffer
        for (const [name, value] of Object.entries(part)) {
          if (typeof value === 'string') part[name] = (isForm ? value.replace(/\r\n?/g, '\n') : value).replaceAll('\0', '')
          else if (value) parts.push(value)
        }
      }
      next()
    })
  }

  // block requests without the right token
  if (requireTokens) {
    const { invalidCsrfTokenError, csrfSynchronisedProtection } = csrfSync({
      getTokenFromRequest: req => req.headers['x-csrf-token'] || [].concat(req.body?._csrf)[0] || null, // formidable makes every field an array
      skipCsrfProtection: req => isExempt(req) || (requireTokens === 'whenHeaderMissing' && isTrusted(req))
    })
    app.use(csrfSynchronisedProtection) // this also defines req.csrfToken()
    app.use((err, req, res, next) => err === invalidCsrfTokenError ? showErrorPage('forbidden', req, res) : next(err))
  }

  // refuse new requests while the app is shutting down
  app.use((req, res, next) => app.get('roosevelt:state') === 'disconnecting' ? showErrorPage('serviceUnavailable', req, res) : next())

  // register the view engines, the first of which is the default
  app.set('views', viewsFolder(app)) // the name express uses for viewsPath
  const viewEngines = params.viewEngine === 'none' ? [] : [].concat(params.viewEngine ?? [])
  if (!viewEngines.length) startupNotice('noViewEngine', 'No view engine specified. viewEngine has been disabled.')
  let defaultEngine
  for (const viewEngine of viewEngines) {
    const [extension, name, ...rest] = String(viewEngine).split(':').map(part => part.trim())
    if (!name || rest.length) {
      logger.error(`${app.get('appName')} fatal error: viewEngine param must be formatted as "fileExtension: nodeModule"`)
      startupNotice('viewEngineDisabled', 'viewEngine has been disabled.')
      continue
    }

    defaultEngine ??= extension
    app.set('view engine', defaultEngine)
    try {
      const engine = requireFromApp(app.get('appDir'), name, require)
      app.set(name, engine)
      app.set(`view: ${extension}`, engine.__express || engine)
      app.engine(extension, engine.__express || engine)
    } catch (err) {
      logger.error(`Failed to register viewEngine, please ensure "viewEngine" param is configured properly. ${err.message.split('\n')[0]}`)
      startupNotice('viewEngineDisabled', 'viewEngine has been disabled.')
    }
  }
}
