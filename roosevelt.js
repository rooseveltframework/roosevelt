const os = require('os')
const path = require('path')
const fs = require('fs')
const http = require('http')
const https = require('https')
const { once } = require('events')
const Logger = require('roosevelt-logger')
const certsGenerator = require('./lib/scripts/certsGenerator')
const sessionSecretGenerator = require('./lib/scripts/sessionSecretGenerator')
const appLogger = require('./lib/tools/appLogger')
const appModulePath = require('./lib/tools/appModulePath')
const { isTrustedByOS, mkcertInstallCommand } = require('./lib/tools/certTrust')
const docsUrl = require('./lib/tools/docsUrl')
const { isFolder } = require('./lib/tools/files')
const requireFromApp = require('./lib/tools/requireFromApp')

module.exports = (options = {}, schema) => {
  // the app's folder defaults to that of the file that required roosevelt, or of the file the process was started with if roosevelt was imported
  if (!options.appDir) {
    try {
      options.appDir = path.dirname(module.parent?.filename || require.resolve(process.argv[1]))
    } catch {
      options.appDir = process.cwd() // the process was not started with a file, such as when it is run with --eval
    }
  }

  // source user-supplied params
  const { params, warnings } = require('./lib/sourceParams')(options, schema)
  const { appDir, pkg } = params

  // express is a peer dependency, so it is loaded from the app
  let express
  try {
    express = requireFromApp(appDir, 'express', require)
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND' || !err.message.includes('\'express\'')) throw err
    throw new Error('Roosevelt could not find Express. Express is a peer dependency, which means your app needs to install it itself. Run `npm install express` to fix this. Roosevelt supports Express 4 and Express 5.')
  }

  const app = express()
  const router = express.Router()
  const logger = new Logger(params.logging)
  const appName = pkg.name || 'Roosevelt Express'
  const servers = [] // the http and https servers, if they are enabled
  const connections = new Set()
  let startupNotice
  let stopHelperPrograms
  let initializing // the promise of the app being initialized
  let stopping // the promise of the shutdown that is under way

  appLogger.use(logger)
  app.set('params', params) // expose app configuration

  // express gives templates all of the app's settings, which include its configuration and whatever else is given to app.set(), such as a database connection. give them only the ones that view engines use
  app.locals.settings = {
    get views () { return app.get('views') },
    get 'view engine' () { return app.get('view engine') },
    get 'view cache' () { return app.get('view cache') },
    get 'view options' () { return app.get('view options') }
  }

  for (const warning of warnings) logger.warn(warning)
  if (params.deprecationChecks === true || (params.deprecationChecks === 'development-mode' && params.mode === 'development')) require('./lib/deprecationChecker')(options, params)

  // initializes the app once. every call gets the same promise, so if it fails, it fails for all of them
  async function initServer (args) {
    if (args) throw new Error('Roosevelt\'s initServer method does not take arguments. You may have meant to pass parameters to Roosevelt\'s constructor instead.')
    initializing ??= (async () => {
      // expose express variables
      app.set('express', express)
      app.set('router', router)
      app.set('env', params.mode === 'production-proxy' ? 'production' : params.mode)
      app.set('logger', logger)
      app.set('appDir', appDir)
      app.set('package', pkg)
      app.set('appName', appName)
      app.set('appVersion', pkg.version)
      app.set('routePrefix', params.routePrefix)
      app.set('modelsPath', params.modelsPath)
      app.set('viewsPath', params.viewsPath)
      app.set('preprocessedViewsPath', params.preprocessedViewsPath)
      app.set('preprocessedStaticsPath', params.preprocessedStaticsPath)
      app.set('controllersPath', params.controllersPath)
      app.set('staticsRoot', params.staticsRoot)
      app.set('htmlPath', params.html.sourcePath)
      app.set('htmlModels', params.html.models)
      app.set('cssPath', params.css.sourcePath)
      app.set('jsPath', params.js.sourcePath)
      app.set('htmlRenderedOutput', params.html.output)
      app.set('cssCompiledOutput', params.css.output)
      app.set('buildFolder', params.buildFolder)
      app.set('clientControllersBundledOutput', params.clientControllers.output)
      app.set('clientViewsBundledOutput', params.clientViews.output)
      app.set('publicFolder', params.unversionedPublic)

      // make the app, the folders the models and controllers folders are in, and the static pages folder requirable by name
      for (const dir of [appDir, path.dirname(params.modelsPath), params.html.sourcePath, path.dirname(params.controllersPath)]) appModulePath.addPath(dir)

      startupNotice = require('./lib/tools/startupNotice')(app)

      // app starting message
      const staticsOnly = params.makeBuildArtifacts === 'staticsOnly'
      logger.info('💭', logger.style('bold', `${staticsOnly ? `Building ${appName} static site` : `Starting ${appName}`} in ${app.get('env')} mode...`))

      // generate a secret for the session if the app has none
      if (params.expressSession && params.expressSession.secret == null && !staticsOnly && !fs.existsSync(path.join(params.secretsPath, 'sessionSecret.json'))) sessionSecretGenerator(params.secretsPath)

      if (params.http.enable) servers.push({ protocol: 'http', server: http.createServer(app) })
      if (params.https.enable) {
        const httpsOptions = params.https.options

        // generate certs in development mode if they are configured as files. certs that are current or that the app supplied are left alone
        if (app.get('env') === 'development' && params.https.autoCert && !staticsOnly && [httpsOptions.cert, httpsOptions.key].every(param => typeof param === 'string' && param.endsWith('.pem'))) {
          const certs = await certsGenerator(params.secretsPath, httpsOptions, params.https.caPath)
          if (certs?.certWasWritten) logger.info('🔐', logger.style('cyan', `${appName} generated an HTTPS certificate signed by ${certs.signer === 'mkcert' ? 'mkcert' : `its own development authority at ${certs.caCertPath}`}.`))

          // warn if this machine trusts neither a generated cert nor the authority that signed it
          if (certs && params.https.autoCertWarning && certs.certIsOurs !== false && isTrustedByOS(certs.caCertPath) === false && isTrustedByOS(certs.certPath) === false) {
            if (certs.signer === 'mkcert') startupNotice('mkcertNotTrusted', '🔓', `mkcert is installed, but this machine does not trust its authority yet, so your browser will warn about this app's HTTPS certificate. Run \`mkcert -install\`, then restart your browser and restart this app. More info: ${docsUrl}/config-http`)
            else startupNotice('mkcertMissing', '🔓', `Your browser will warn about this app's HTTPS certificate because it is untrusted. Install mkcert so Roosevelt can generate one your browser accepts:\n\n    ${mkcertInstallCommand()}\n    mkcert -install\n\nThen restart your browser and restart this app. More info: ${docsUrl}/config-http`)
          }
        }

        // replace any that are the name of a file in the secrets folder with what is in the file
        for (const name of ['ca', 'cert', 'key', 'pfx']) {
          const readCert = param => {
            if (Array.isArray(param)) return param.map(readCert)
            const file = typeof param === 'string' && path.join(params.secretsPath, param)
            return file && fs.existsSync(file) && !isFolder(file) ? fs.readFileSync(file) : param
          }
          if (httpsOptions[name]) httpsOptions[name] = readCert(httpsOptions[name])
        }

        try {
          servers.push({ protocol: 'https', server: https.createServer(httpsOptions, app) })
        } catch (error) {
          if (error.code === 'ERR_OSSL_PEM_NO_START_LINE') throw new Error('Cannot start HTTPS server because the HTTPS cert appears to be empty. This error happens most commonly when you forget to generate them first. Run `npx roosevelt-generate-certs` in your app directory, then start the server again.', { cause: error })
          throw new Error(`Cannot start HTTPS server because the HTTPS options could not be used: ${error.message}. Check the \`https.options\` param. More info: ${docsUrl}/config-http`, { cause: error })
        }
      }

      for (const { protocol, server } of servers) {
        app.set(`${protocol}Server`, server)
        server.on('error', err => logger.error(err))
        server.on('connection', connection => {
          connections.add(connection)
          connection.on('close', () => connections.delete(connection))
        })

        // stop listening for kill signals once every server is closed, or each app started in a process would leave its listeners behind
        server.on('close', () => {
          if (servers.some(({ server }) => server.listening)) return
          process.off('SIGTERM', stopServer)
          process.off('SIGINT', stopServer)
        })
      }

      // fire user-defined onBeforeMiddleware event
      if (typeof params.onBeforeMiddleware === 'function') await params.onBeforeMiddleware(app)

      // enable gzip compression
      app.use(require('compression')())

      // enable favicon support
      if (params.favicon && params.favicon !== 'none') {
        const faviconPath = path.join(params.staticsRoot, params.favicon)
        if (fs.existsSync(faviconPath)) app.get('/favicon.ico', (req, res) => res.sendFile(faviconPath, { maxAge: '1y', dotfiles: 'allow' })) // the app can be inside a folder that starts with a dot
        else logger.warn(`Favicon ${params.favicon} does not exist. Please ensure the "favicon" param is configured correctly.`)
      }

      require('./lib/setExpressConfigs')(app)
      app.set('sitemap', require('./lib/sitemap')(app))
      app.set('buildCache', require('./lib/tools/buildCache')(app))
      require('./lib/htmlMinifier')(app)
      if (app.get('env') === 'development' && params.htmlValidator.enable) require('express-html-validator')(app, params.htmlValidator)
      require('./lib/injectReload')(app)

      // fire user-defined onBeforeControllers event
      if (typeof params.onBeforeControllers === 'function') await params.onBeforeControllers(app)

      await require('./lib/mapRoutes')(app)
      await require('./lib/buildStatics')(app)

      // fire user-defined onServerInit event
      if (typeof params.onServerInit === 'function') await params.onServerInit(app)

      // the sitemap can list routes that onServerInit adds
      await app.get('sitemap').review()
      await app.get('sitemap').write()
    })()
    return initializing
  }

  async function startServer (args) {
    if (args) throw new Error('Roosevelt\'s startServer method does not take arguments. You may have meant to pass parameters to Roosevelt\'s constructor instead.')
    await initServer()
    if (params.buildOnly) return

    app.get('expressSessionStore')?.reopen?.() // stopServer closes it

    // add the browser reload script, the first time the app is started
    if (app.get('env') === 'development' && params.frontendReload.enable && !app.get('reloadSockets')) {
      const reloadSockets = new Set()
      app.set('reloadSockets', reloadSockets) // the browser connections a rebuild reloads
      const reloads = []
      for (const { server } of servers) {
        reloads.push(require('express-browser-reload')(router, server, params.frontendReload.expressBrowserReloadParams))
        server.on('upgrade', (req, socket) => {
          reloadSockets.add(socket)
          socket.on('close', () => reloadSockets.delete(socket))
        })
      }
      // rebuilds call this, which closes those connections and gives the pages that reconnect a new identity, which is what makes them reload
      app.set('reload', () => {
        for (const { reload } of reloads) reload()
      })
    }

    stopHelperPrograms = require('./lib/helperPrograms')(app)

    // the address other devices on the network can reach the app at
    const networkAddress = Object.values(os.networkInterfaces()).flat().find(nic => nic.family === 'IPv4' && !nic.internal)?.address || '127.0.0.1'

    await Promise.all(servers.map(async ({ protocol, server }) => {
      const { port } = params[protocol]
      try {
        server.listen(port, params.localhostOnly ? '127.0.0.1' : null) // the name localhost can lead to an ipv6 address only
        await once(server, 'listening')
      } catch (err) {
        if (err.code === 'EADDRINUSE') logger.error(logger.style('bold', `Another process is using port ${port}. Either kill that process or change this app's port number.`))
        throw err
      }
      logger.info('🎧', logger.style('bold', `${appName} ${protocol.toUpperCase()} server listening on port ${port} (${app.get('env')} mode) ➡️  ${protocol}://${params.localhostOnly ? '127.0.0.1' : 'localhost'}:${port} (${protocol}://${networkAddress}:${port})`))
    }))

    if (servers.length) {
      if (params.localhostOnly) startupNotice('localhostOnly', `${appName} will only respond to requests coming from localhost. If you wish to override this behavior and have it respond to requests coming from outside of localhost, then set "localhostOnly" to false. See the Roosevelt documentation for more information: ${docsUrl}/config-deployment`)
      if (!params.hostPublic) startupNotice('hostPublicDisabled', `Hosting of public folder is disabled. Your CSS, JS, images, and other files served via your public folder will not load unless you serve them via another web server. If you wish to override this behavior and have Roosevelt host your public folder even in production mode, then set "hostPublic" to true. See the Roosevelt documentation for more information: ${docsUrl}/config-deployment`)

      // fire user-defined onServerStart event
      if (typeof params.onServerStart === 'function') await params.onServerStart(app)
    } else logger.warn('You called startServer but both http and https are disabled, so no servers are starting.')

    require('./lib/watchStatics')(app)

    // shut down gracefully when the process is told to stop. each listener is removed first in case startServer was called before
    for (const signal of ['SIGTERM', 'SIGINT']) process.off(signal, stopServer).on(signal, stopServer)
  }

  // shuts down everything the app is using, then exits the process unless persistProcess is set. calls made while a shutdown is under way get the same promise
  function stopServer (args) {
    stopping ??= (async () => {
      // fire user-defined onAppExit event
      const onAppExit = (async () => {
        if (typeof params.onAppExit === 'function') await params.onAppExit(app)
      })().catch(err => {
        logger.error(`${appName} onAppExit event failed:`)
        logger.error(err)
      })

      // waits for something, and returns whether the shutdown timeout ran out first
      let timer
      const timeout = new Promise(resolve => { timer = setTimeout(resolve, params.shutdownTimeout) })
      const isLate = promise => Promise.race([promise.then(() => false), timeout.then(() => true)])

      app.set('roosevelt:state', 'disconnecting')
      logger.info('\n💭 ', logger.style('magenta', `${appName} received kill signal, attempting to shut down gracefully.`))

      // stop accepting new connections, close the idle ones, and close the rest once their response is sent
      const keepAliveTimeouts = servers.map(({ server }) => server.keepAliveTimeout)
      for (const { server } of servers) {
        server.close()
        server.keepAliveTimeout = 1
      }
      const connectionsClosed = Promise.all(Array.from(connections, connection => new Promise(resolve => connection.on('close', resolve))))
      if (app.get('env') === 'development') for (const connection of connections) connection.destroy()
      const isForced = await isLate(connectionsClosed)

      for (const watcher of app.get('staticsWatchers') || []) watcher.close()
      app.set('staticsWatchers', null)
      app.get('expressSessionStore')?.close?.()

      if (isForced) {
        logger.error(`${appName} could not close all connections in time; forcefully shutting down`)
        for (const connection of connections) connection.destroy()
      } else {
        logger.info('✅', logger.style('green', `${appName} successfully closed all connections and shut down gracefully.`))
        if (await isLate(onAppExit)) logger.error(`${appName} onAppExit event did not finish in time; shutting down without waiting for it`)
      }
      if (stopHelperPrograms) await isLate(stopHelperPrograms()) // these come last because onAppExit might use them
      clearTimeout(timer)
      if (!args?.persistProcess) process.exit()

      // leave the app ready to be started again
      await Promise.all(servers.map(({ server }) => new Promise(resolve => server.close(resolve))))
      servers.forEach(({ server }, index) => { server.keepAliveTimeout = keepAliveTimeouts[index] })
      app.set('roosevelt:state', null)
      stopping = undefined
    })()
    return stopping
  }

  return {
    expressApp: app,
    initServer,
    init: initServer,
    startServer,
    start: startServer,
    stopServer,
    stop: stopServer
  }
}
