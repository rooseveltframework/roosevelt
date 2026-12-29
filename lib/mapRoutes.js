// serves the public folder, loads the app's controllers, and sets up the error pages
const fs = require('fs')
const path = require('path')
const setDebugMarkup = require('./tools/debugMarkup')
const docsUrl = require('./tools/docsUrl')
const errorStatus = require('./tools/errorStatus')
const { isInside } = require('./tools/files')
const walk = require('./tools/walkFiles')

module.exports = async app => {
  const router = app.get('router')
  const logger = app.get('logger')
  const appName = app.get('appName')
  const params = app.get('params')
  const fsr = require('./tools/fsr')(app)
  const isDevelopment = app.get('env') === 'development'

  // use roosevelt's own version of any error page the app does not have
  for (const [name, defaultPage] of Object.entries({ notFound: '404', forbidden: '403', internalServerError: '5xx', serviceUnavailable: '503' })) {
    const errorPage = path.join(params.controllersPath, params.errorPages[name])
    params.errorPages[name] = fs.existsSync(errorPage) ? errorPage : path.join(__dirname, `../defaultErrorPages/controllers/${defaultPage}.js`)
  }

  // make the mvc folders, which static sites do not need
  if (params.makeBuildArtifacts !== 'staticsOnly') for (const folder of [params.modelsPath, params.viewsPath, params.controllersPath]) fsr.ensureDirSync(folder)

  // serve the public folder
  if (params.hostPublic) {
    const hasVersionFolder = params.publicFolder !== params.unversionedPublic
    app.use(params.routePrefix || '/', app.get('express').static(params.unversionedPublic, {
      setHeaders: (res, file) => {
        if (hasVersionFolder && !isDevelopment && isInside(file, params.publicFolder)) res.set('Cache-Control', 'public, max-age=31536000, immutable') // a new version of the app gives every file in here a new address
      }
    }))
  }

  // list the routes in the app's router, and in any router added to it, whenever app.get('routes') is called
  Object.defineProperty(app.settings, 'routes', {
    configurable: true,
    enumerable: true,
    get: () => router.stack.flatMap(layer => layer.name === 'router' ? layer.handle.stack : layer).filter(({ route }) => route).map(({ route }) => ({ path: route.path, methods: Object.keys(route.methods).join(', ').toUpperCase() })),
    set (value) { Object.defineProperty(this, 'routes', { value, writable: true }) } // for an app that uses the name for something else
  })

  // keep the catch-all routes last whenever a route is added, since the 404 page is one of them, and the step that builds its debug markup right before them
  const isCatchAll = layer => [].concat(layer.route?.path).some(routePath => typeof routePath === 'string' && routePath.startsWith('*'))
  const buildDebugMarkup = (req, res, next) => {
    setDebugMarkup(req, res)
    next()
  }
  const rank = layer => isCatchAll(layer) ? 2 : layer.handle === buildDebugMarkup ? 1 : 0
  router.stack = new Proxy(router.stack, {
    set (stack, property, value) {
      stack[property] = value
      stack.sort((a, b) => rank(a) - rank(b))
      return true
    }
  })

  // load the controllers
  let controllers = []
  try {
    controllers = walk(params.controllersPath)
  } catch (err) {
    logger.error(`${appName} fatal error: could not load controller files from ${params.controllersPath}`)
    logger.error(err)
  }
  for (const file of controllers) {
    if (file === params.errorPages.notFound || path.extname(file) !== '.js') continue
    try {
      const controller = require(file)
      if ([1, 2].includes(controller.length)) await controller(router, app) // one that takes any other number of arguments does not define routes
    } catch (err) {
      logger.error(`${appName} failed to load controller file: ${file}. Please make sure it is coded correctly. See documentation at ${docsUrl}/coding-apps for examples.`)
      logger.error(err)
    }
  }

  // add the routes that come after the app's own: the sitemap, and the 404 page unless the app has a catch-all route
  app.get('sitemap').route(router)
  if (isDevelopment) router.use(buildDebugMarkup)
  try {
    if (!router.stack.some(isCatchAll)) require(params.errorPages.notFound)(router, app)
  } catch (err) {
    logger.error(`${appName} failed to load 404 controller file: ${params.errorPages.notFound}. Please make sure it is coded correctly. See documentation at ${docsUrl}/coding-apps for examples.`)
    logger.error(err)
  }
  app.use(params.routePrefix || '/', router)

  // show the error page
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err) // it is too late for an error page, so express closes the connection

    // an error that is the client's fault, such as a request body that is too large, does not need a stack trace
    const status = errorStatus(err)
    if (status < 500) logger.warn(`${status} ${req.method} ${req.originalUrl}: ${err.message}`)
    else logger.error(err.stack ?? err)

    setDebugMarkup(req, res, err)
    return require(params.errorPages.internalServerError)(app, err, req, res)
  })
}
