const path = require('path')
const fs = require('fs-extra')
const cookieParser = require('cookie-parser')
const session = require('express-session')
const Sqlite = require('better-sqlite3')
const sessionStore = require('./sessionStore')
const SqliteStore = sessionStore(session)
const helmet = require('helmet')
const { csrfSync } = require('csrf-sync')
const wildcardMatch = require('./tools/wildcardMatch')
const docsUrl = require('./tools/docsUrl')
const setDebugMarkup = require('./tools/debugMarkup')
const requireFromApp = require('./tools/requireFromApp')
const { viewsFolder } = require('./tools/viewsFolder')

// the methods that do not change state, which neither csrf layer checks
const safeMethods = ['GET', 'HEAD', 'OPTIONS']

module.exports = app => {
  const express = app.get('express') // the app's own express, which roosevelt.js loaded from the app
  const logger = app.get('logger')
  const startupNotice = require('./tools/startupNotice')(app)
  const params = app.get('params')
  const viewEngineParam = params.viewEngine

  // tell express how much of what a proxy says about a request to believe
  //
  // without this, a request forwarded by a web server looks like it came from that web server over plain http, so req.ip is the proxy rather than the visitor and secure cookies are never sent
  if (params.trustProxy !== false) app.set('trust proxy', params.trustProxy)

  // enable cookie parser
  //
  // this runs first so that anything below it, notably the session cookie check, can read req.cookies
  app.use(cookieParser())

  // enable express-session
  if (params.expressSession && params.makeBuildArtifacts !== 'staticsOnly') {
    // a store the app put in its own expressSession config is the one it means to use, so no other is made in its place
    let store = typeof params.expressSession === 'object' ? params.expressSession.store : undefined
    if (store) {
      // nothing to make
    } else if (params.expressSessionStore.instance) store = params.expressSessionStore.instance
    else {
      if (params.expressSessionStore.preset === 'default' && (params.mode === 'production-proxy' || (params.localhostOnly && !params.hostPublic))) startupNotice('sessionStoreScaling', `Session store as-configured keeps sessions in a file on this server only, so no other server can read them. If you run your app on more than one server, a visitor will be signed out whenever a request lands on a different one than signed them in. If you want to replicate your app across multiple servers, switch to a session store every server can reach, such as Roosevelt's postgres, mysql, or mariadb presets, or Redis. Read more about scaling sessions in the Roosevelt docs: ${docsUrl}/deployment`)
      if (params.expressSessionStore.preset === 'default') {
        // a relative filename is taken to be relative to the app rather than to wherever the process happened to be started from, which would otherwise scatter session files, and lose everyone's sessions, whenever the app was started from a different directory. sqlite's special names for a database kept in memory or in a temporary file are not paths, so they are left as they are
        const filename = params.expressSessionStore.filename
        const openDb = () => {
          const db = new Sqlite(filename && filename !== ':memory:' ? path.resolve(app.get('appDir'), filename) : filename)
          db.pragma('journal_mode = WAL') // it is generally important to set the WAL pragma for performance reasons https://github.com/WiseLibs/better-sqlite3/blob/master/docs/performance.md
          return db
        }
        store = new SqliteStore({
          client: openDb(),
          maxInactivity: params.expressSessionStore.maxInactivity,
          expired: {
            clear: true,
            intervalMs: params.expressSessionStore.presetOptions.checkPeriod,
            unrefInterval: true
          }
        })

        // roosevelt opened this database, so it closes it when the app shuts down, and opens it again if the app is started again
        //
        // leaving it open kept the file locked after the app stopped, which on windows stops it from being deleted or moved
        const stopClearing = store.close.bind(store)
        const startClearing = store.reopen.bind(store)
        store.close = () => {
          stopClearing()
          if (store.client.open) store.client.close()
        }
        store.reopen = () => {
          if (!store.client.open) {
            store.client = openDb()
            store.prepareTable() // a database kept in memory comes back empty, and needs its table made again
          }
          startClearing()
        }
      } else if (['postgres', 'mysql', 'mariadb'].includes(params.expressSessionStore.preset)) {
        // sessions in a database every server running the app can reach, the one given as presetOptions.client, or the app's own, which it can set as app.get('db') in its onBeforeMiddleware event, which comes before this. mariadb is written the same as mysql
        const preset = params.expressSessionStore.preset
        const client = params.expressSessionStore.presetOptions.client || app.get('db')
        if (!client) throw new Error(`The ${preset} session store preset needs a database to keep sessions in: pass a client with a query method, such as a connection pool, as expressSessionStore.presetOptions.client, or set your app's database as app.get('db') in its onBeforeMiddleware event.`)
        const Store = sessionStore(session, preset === 'mariadb' ? 'mysql' : preset)
        store = new Store({
          client,
          table: params.expressSessionStore.presetOptions.table,
          maxInactivity: params.expressSessionStore.maxInactivity,
          expired: {
            clear: true,
            intervalMs: params.expressSessionStore.presetOptions.checkPeriod,
            unrefInterval: true
          }
        })
      } else if (params.expressSessionStore.preset === 'express-session-default') store = null
    }

    let sessionOptions
    let secureDecidedByRoosevelt = false
    const generatedSecret = () => fs.readJsonSync(path.join(params.secretsPath, 'sessionSecret.json')).secret // only read when it is used, since it is not generated for an app that has its own
    if (typeof params.expressSession === 'boolean') {
      secureDecidedByRoosevelt = true
      // use default config
      sessionOptions = {
        // used to sign the session ID cookie
        secret: generatedSecret(),

        // setting to true forces the session to be saved to the session store even if session wasn't modified during the request
        resave: false,

        // setting to true forces an "uninitialized" session to be saved to the store - a session is "uninitialized" when it is new but not modified
        saveUninitialized: false,
        cookie: {
          // 'auto' lets express-session mark the cookie https only per request, working it out from the same trust proxy setting roosevelt configures, so it covers an app serving https itself and an app whose web server serves https on its behalf
          //
          // deciding this once at startup cannot cover both, and getting it wrong in the strict direction is worse than it sounds: express refuses to send a cookie it has been told is https only over a connection it believes is plain http, so an app behind a plain http web server would hand out no session cookie at all and simply never keep anyone signed in
          secure: 'auto',
          sameSite: 'strict',
          maxAge: 347126472000 // set very far in the future (~11 years) to basically never expire
        }
      }
    } else {
      // user has supplied their own config
      //
      // a secret the app gave is kept, so that cookies it signed with that secret, perhaps on other servers sharing it, stay valid. the generated one fills in only when it gave none
      sessionOptions = {
        ...params.expressSession,
        secret: params.expressSession.secret ?? generatedSecret()
      }

      // sameSite is one of the protections that stops another site from making requests as your logged in users, and a hand written session config can leave it out without meaning to
      const sameSite = String(params.expressSession?.cookie?.sameSite ?? '').toLowerCase()
      if (sameSite !== 'strict' && sameSite !== 'lax' && sameSite !== 'true') {
        startupNotice('sameSiteUnset', 'Your `expressSession` config does not set `cookie.sameSite` to `strict` or `lax`. That setting is one of the protections that stops another site from making requests as your logged in users. Roosevelt\'s `csrfProtection` still covers you, but do not disable it while `sameSite` is unset.')
      }
    }

    if (store) sessionOptions.store = store
    app.set('expressSessionStore', store) // expose the instance of the express-session store as an express variable
    const expressSession = session(sessionOptions)

    app.use(expressSession)
    app.set('expressSession', expressSession) // expose the instance of express-session as an express variable

    // 'auto' means a request arriving over plain http produces a cookie that is not marked https only, which is correct for a deployment with no encryption anywhere but is usually a mistake in a production mode
    //
    // the common cause is a web server that serves https to visitors but was never told to pass the visitor's protocol along, which leaves the app believing every visitor is on plain http
    //
    // this waits for a request because nothing at startup reveals what the web server in front will report, and it speaks up only once so that a busy app does not repeat it on every hit
    if (secureDecidedByRoosevelt && (params.mode === 'production' || params.mode === 'production-proxy')) {
      let saidSo = false
      app.use((req, res, next) => {
        if (!saidSo && !req.secure) {
          saidSo = true
          startupNotice('insecureSessionCookie', `Roosevelt is handing out session cookies that are not marked HTTPS only, because requests are reaching this app over plain HTTP. Anyone able to watch the network can read them and use them to sign in as your users. If a web server sits in front of this app, check that it serves HTTPS and that it sets the \`X-Forwarded-Proto\` header, and check that \`trustProxy\` matches how many web servers are in front. Read more: ${docsUrl}/deployment`)
        }
        next()
      })
    }

    // a session that was deleted for inactivity leaves the browser holding a cookie for a session that no longer exists
    //
    // express-session quietly starts a fresh session in that case and says nothing, so the dead cookie is cleared here rather than left to linger until its own far off expiry
    const sessionCookieName = sessionOptions.name || 'connect.sid'
    app.use((req, res, next) => {
      // express-session stores the id as `s:<id>.<signature>` once it has been signed. the signature never has a dot in it, but an id from the app's own genid can, so the signature is what follows the last one
      const presented = req.cookies[sessionCookieName]
      const presentedId = presented?.startsWith('s:') ? presented.slice(2, presented.lastIndexOf('.')) : presented
      if (presentedId && req.sessionID && presentedId !== req.sessionID) {
        res.clearCookie(sessionCookieName, {
          path: sessionOptions.cookie?.path || '/',
          httpOnly: sessionOptions.cookie?.httpOnly ?? true,
          // 'auto' is express-session's own setting, which clearCookie does not understand and takes to mean https only, so a clearing cookie sent over plain http would be ignored by the browser. it is worked out for this request the way express-session does
          secure: sessionOptions.cookie?.secure === 'auto' ? req.secure : sessionOptions.cookie?.secure,
          sameSite: sessionOptions.cookie?.sameSite
        })
      }
      next()
    })
  }

  // enable typical express middlewares
  if (params.logging.methods.http) app.use(require('morgan')('combined')) // dumps http requests to the console
  app.use(express.urlencoded(params.bodyParser.urlEncoded)) // defines req.body by parsing http requests
  app.use(express.json(params.bodyParser.json)) // when the HTTP request contains JSON data this parser is used
  app.use(require('method-override')()) // lets a POST request be treated as PUT, DELETE, and suchlike by sending the X-HTTP-Method-Override header, for clients that cannot send those methods themselves. a hidden _method form field is not read

  // enable multipart forms (file uploads)
  //
  // where this goes matters: it comes after the cross-site check, so that a request refused for coming from another site is not parsed and its files are not written to disk, and before the token check, so that a token sent as a multipart form's _csrf field is there to be checked
  let multipartEnabled = false
  function enableMultipart () {
    if (multipartEnabled || typeof params.formidable !== 'object') return
    multipartEnabled = true
    require('./enableMultipart.js')(app)
  }

  // enable CSRF protection middleware
  if (params.csrfProtection && params.makeBuildArtifacts !== 'staticsOnly') {
    const exemptions = params.csrfProtection?.exemptions
    const trustedOrigins = params.csrfProtection?.trustedOrigins || []
    const requireTokens = params.csrfProtection?.requireTokens ?? false
    const blockCrossSiteRequests = params.csrfProtection?.blockCrossSiteRequests !== false

    if (requireTokens && !params.expressSession) {
      logger.warn('`csrfProtection` is set to require tokens, but `expressSession` is disabled. You must enable `expressSession` for tokens to work properly.')
    }

    // the browser tells us where a request came from, and page scripts cannot change what it says
    //
    // note that requests from another subdomain of your own site are reported as coming from you, so this cannot tell them apart; only a token can
    function browserSaysItCameFromThisSite (req) {
      const site = req.headers['sec-fetch-site']
      return site === 'same-origin' || site === 'same-site'
    }

    // an origin the app has said it expects requests from, such as a payment provider posting back after checkout
    function fromATrustedOrigin (req) {
      return trustedOrigins.includes(req.headers.origin)
    }

    // exemptions are routes, so they are matched against the path alone; matching the whole url would let a query string, such as a webhook's signature, stop an exempted route from matching
    function isExempt (req) {
      return !!exemptions && wildcardMatch(req.path, exemptions)
    }

    if (blockCrossSiteRequests) {
      app.use((req, res, next) => {
        if (safeMethods.includes(req.method)) return next()
        if (isExempt(req)) return next()
        if (browserSaysItCameFromThisSite(req) || fromATrustedOrigin(req)) return next()

        // when tokens are always required, the token check below is what decides, so nothing is rejected here
        if (requireTokens === true) return next()

        // when tokens are the fallback, a request that arrived without the header goes on to the token check
        if (requireTokens === 'whenHeaderMissing' && !req.headers['sec-fetch-site']) return next()

        // the two reasons a request lands here need different fixes, so the log says which one happened
        if (req.headers['sec-fetch-site']) logger.warn(`Blocked a ${req.method} request to ${req.url} because the browser said it came from another site. Add its origin to \`csrfProtection.trustedOrigins\` if you expect it.`)
        else logger.warn(`Blocked a ${req.method} request to ${req.url} because it did not say where it came from, which is what anything other than a browser will do. Add this route to \`csrfProtection.exemptions\` if you expect it.`)
        setDebugMarkup(req, res)
        return require(params.errorPages.forbidden)(app, req, res)
      })
    }

    enableMultipart()

    if (requireTokens) {
      function extractToken (req) { // eslint-disable-line
        // formidable hands back every multipart form field as an array of the values sent for it
        return req.headers['x-csrf-token'] || [].concat(req.body?._csrf)[0] || null
      }

      // the requests that do not need a token: exempted routes, and in fallback mode a request the browser vouched for as coming from this site, or one from a trusted origin
      //
      // a request the browser reports as coming from another site still needs one, because with blockCrossSiteRequests off nothing else would stop it
      function skipCsrfProtection (req) {
        if (isExempt(req)) return true
        return requireTokens === 'whenHeaderMissing' && (browserSaysItCameFromThisSite(req) || fromATrustedOrigin(req))
      }

      const {
        invalidCsrfTokenError,
        csrfSynchronisedProtection
      } = csrfSync({ getTokenFromRequest: extractToken, skipCsrfProtection })

      // anything registered after this will be considered "protected"
      //
      // apply the protection to all non-GET, HEAD, or OPTIONS routes
      //
      // every request goes through csrf-sync, even ones that are skipped, because it is what defines req.csrfToken(), which a page needs to hand out a token whether or not this request needed one
      app.use(csrfSynchronisedProtection)

      // custom middleware to handle CSRF errors
      app.use((error, req, res, next) => {
        if (error) {
          if (error === invalidCsrfTokenError) {
            setDebugMarkup(req, res)
            require(params.errorPages.forbidden)(app, req, res)
          } else next(error)
        } else next()
      })
    }
  }

  // when csrf protection is off there is no check for this to come after or before
  enableMultipart()

  // set helmet middleware
  if (params.mode !== 'development' && params.helmet) {
    let { contentSecurityPolicy } = params.helmet
    if (contentSecurityPolicy === undefined) {
      // helmet's default policy, less what stops ordinary pages from working
      //
      // helmet puts back any of its defaults that is merely missing, so a directive is left out by setting it to null
      contentSecurityPolicy = {
        directives: {
          'script-src': [...helmet.contentSecurityPolicy.getDefaultDirectives()['script-src'], '\'unsafe-inline\''], // allow inline script tags, which there are many reasons to have. for example, the layouts the app generator makes have one so that check-if-css-is-disabled can tell when a css file fails to load, and some apps use one to set a variable to json data from a model
          'form-action': null // allow submitting to forms on other domains, and being redirected to one after submitting a form, such as to pay or to sign in
        }
      }
    }
    const overHttps = helmet({ ...params.helmet, contentSecurityPolicy })
    let overHttp = overHttps

    // upgrade-insecure-requests has the browser load everything on the page over https, which breaks a page served over plain http by an app with no https to load it over. helmet adds it to a policy that does not mention it, so with one of those, only pages requested over https are sent it. fixes https://github.com/rooseveltframework/roosevelt/issues/964
    //
    // true asks for helmet's own default policy, so it is left as it is
    if (typeof contentSecurityPolicy === 'object') {
      const { directives } = contentSecurityPolicy
      const mentionsIt = Object.keys(directives || {}).some(name => /^upgrade-?insecure-?requests$/i.test(name)) // helmet takes the names of directives in camel case too
      if (!mentionsIt) overHttp = helmet({ ...params.helmet, contentSecurityPolicy: { ...contentSecurityPolicy, directives: { ...directives, 'upgrade-insecure-requests': null } } })
    }
    app.use((req, res, next) => (req.secure ? overHttps : overHttp)(req, res, next))
  }

  // close connections gracefully if server is being shut down
  app.use(function (req, res, next) {
    if (app.get('roosevelt:state') !== 'disconnecting') return next()
    setDebugMarkup(req, res)
    require(params.errorPages.serviceUnavailable)(app, req, res)
  })

  // set templating engine(s)
  let defaultEngine
  function registerViewEngine (paramValue) {
    let viewExt
    let viewEngine
    let viewModule

    try {
      paramValue = paramValue.split(':')
      if (paramValue.length !== 2) {
        throw new Error('viewEngine param formatted incorrectly!')
      }
      viewExt = paramValue[0].trim()
      if (!defaultEngine) {
        defaultEngine = viewExt
        app.set('view engine', viewExt)
      }
      viewEngine = paramValue[1].trim()
      viewModule = requireFromApp(app.get('appDir'), viewEngine, require) // the view engine is the app's to install, so it is loaded from the app
      app.set(viewEngine, viewModule)
      app.set('view: ' + viewExt, (viewModule.__express ? viewModule.__express : viewModule))
      app.engine(viewExt, (viewModule.__express ? viewModule.__express : viewModule))
    } catch (e) {
      if (e.toString().includes('viewEngine param formatted incorrectly!')) {
        logger.error(`${app.get('appName')} fatal error: viewEngine param must be formatted as "fileExtension: nodeModule"`)
      } else {
        logger.error('Failed to register viewEngine, please ensure "viewEngine" param is configured properly.')
      }
      startupNotice('viewEngineDisabled', 'viewEngine has been disabled.')
    }
  }
  app.set('views', viewsFolder(app)) // this alternative spelling of this express variable is used internally by express and should be kept in parity with roosevelt's list
  if (Array.isArray(viewEngineParam)) viewEngineParam.forEach(registerViewEngine)
  else if (viewEngineParam !== 'none' && viewEngineParam !== null) registerViewEngine(viewEngineParam)
  else startupNotice('noViewEngine', 'No view engine specified. viewEngine has been disabled.')
}
