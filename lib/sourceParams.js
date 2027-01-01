// works out an app's params from every place they can be set. from most to least important, those are command line flags, environment variables, the constructor, the config file, and the defaults
const fs = require('fs')
const path = require('path')
const sourceConfigs = require('source-configs')
const minifyHtmlAttributes = require('./minifyHtmlAttributes')
const ref = require('./tools/configRef')
const didYouMean = require('./tools/didYouMean')
const loadEnvFile = require('./tools/loadEnvFile')

const modes = ['development', 'production', 'production-proxy']

// the names of the params inside of params that source-configs does not look inside of
const nestedParams = {
  canonicalUrls: ['keepCapitals', 'lowercase'],
  csrfProtection: ['blockCrossSiteRequests', 'exemptions', 'requireTokens', 'trustedOrigins'],
  'css.versionFile': ['fileName', 'varName'],
  'expressSessionStore.presetOptions': ['checkPeriod', 'client', 'table']
}

function isObject (value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && !ref.isRef(value)
}

// gets the environment variables in a list that are set to something
function nonEmptyEnvVars (names) {
  return [].concat(names).filter(name => process.env[name])
}

// applies the command line flags and environment variables that the app's schema gives to params. schema and flags are the parts of the schema and commandLineFlags below for the same params
function applyAppSchema (appSchema, schema, flags) {
  for (const [name, node] of Object.entries(appSchema)) {
    if (!isObject(node)) continue
    const { envVar, commandLineArg } = node
    if (envVar !== undefined && schema?.[name]) schema[name].envVar = nonEmptyEnvVars(envVar)
    if (commandLineArg !== undefined) {
      if (Array.isArray(flags?.[name])) flags[name] = [].concat(commandLineArg)
      else if (flags?.[name]) Object.assign(flags[name], commandLineArg) // only replaces the flags of the values it lists
      else if (schema?.[name]) schema[name].commandLineArg = commandLineArg
    }
    applyAppSchema(node, schema?.[name], flags?.[name])
  }
}

// adds what is missing from an object, and from the objects inside it
function addMissing (target, defaults) {
  if (!isObject(target) || !isObject(defaults)) return
  for (const key in defaults) {
    if (key in target) addMissing(target[key], defaults[key])
    else target[key] = structuredClone(defaults[key])
  }
}

// adds the defaults missing from params that are set to an object with only some of what is in the default, which source-configs returns as they are
function addMissingDefaults (params, schema) {
  for (const [name, node] of Object.entries(schema)) {
    if ('default' in node) addMissing(params[name], node.default)
    else addMissingDefaults(params[name], node)
  }
}

module.exports = (options, appSchema) => {
  const warnings = [] // for the caller to log, since the params configure the logger
  // envExample names the file the app's .env is made from when it has none. the load below happens before the config file is read, which is why this can only be set in the constructor, and it is taken out of the options so the merge later does not treat it as a param
  const { envExample, ...appOptions } = options
  const appDir = path.resolve(appOptions.appDir)

  let pkg = {}
  try {
    pkg = require(path.join(appDir, 'package.json'))
  } catch {} // the app does not need one

  // this comes before the config file, which can use the variables too
  try {
    loadEnvFile(appDir, envExample ?? '.env.example')
  } catch (err) {
    warnings.push(`Could not load your app's .env file: ${err.message}`)
  }

  let configFile = {}
  for (const name of ['roosevelt.config.js', 'rooseveltConfig.js']) {
    const file = path.join(appDir, name)
    if (!fs.existsSync(file)) continue
    try {
      configFile = require(file) || {}
      break
    } catch (err) {
      console.error('❌', err)
    }
  }

  // the command line flags, listed by the value each one sets its param to. if flags for more than one value are given, the first value here wins
  const commandLineFlags = {
    mode: {
      'production-proxy': ['--production-proxy-mode', '--prodproxy', '-x'],
      production: ['--production-mode', '--prod', '-p'],
      development: ['--development-mode', '--dev', '-d']
    },
    makeBuildArtifacts: {
      staticsOnly: ['--build', '-b']
    },
    htmlValidator: {
      enable: {
        false: ['--disable-validator', '--raw', '-r'],
        true: ['--enable-validator', '--html-validator', '-h']
      }
    },
    js: {
      verbose: ['--jsbundler', '--jsb', '-j'] // given "verbose" or "verbose-file"
    },
    logging: {
      quieterStartup: {
        true: ['--quieter-startup', '-q']
      }
    }
  }

  const schema = {
    appDir: { default: appDir },
    http: {
      enable: { default: true },
      port: { envVar: nonEmptyEnvVars('HTTP_PORT'), default: 11637 } // NODE_PORT and PORT also set this one when https is off
    },
    https: {
      enable: { default: false },
      autoCert: { default: true },
      autoCertWarning: { default: true },
      port: { envVar: nonEmptyEnvVars(['HTTPS_PORT', 'NODE_PORT', 'PORT']), default: 11437 },
      options: { default: {} },
      caPath: { default: null } // null is the folder that secretsPath names
    },
    mode: { envVar: nonEmptyEnvVars('NODE_ENV'), default: 'production' },
    deprecationChecks: { default: 'development-mode' },
    makeBuildArtifacts: { envVar: nonEmptyEnvVars('MAKE_BUILD_ARTIFACTS'), default: false },
    buildOnly: { default: false },
    localhostOnly: { default: false },
    trustProxy: { envVar: nonEmptyEnvVars('TRUST_PROXY'), default: 'auto' },
    logging: {
      default: {
        quieterStartup: false,
        methods: { http: true, info: true, warn: true, error: true, verbose: false }
      }
    },
    minify: { default: true },
    expressSessionStore: {
      filename: { default: 'sessions.sqlite' },
      instance: { default: null },
      maxInactivity: { default: 7889238000 }, // three months
      preset: { default: 'default' },
      presetOptions: { default: { checkPeriod: 86400000 } } // one day
    },
    htmlValidator: {
      enable: { default: true },
      exceptions: {
        routes: { default: [] },
        header: { default: 'Partial' },
        modelValue: { default: '_disableValidator' }
      },
      validatorConfig: { default: {} }
    },
    formidable: { default: { multiples: true } },
    helmet: { default: {} },
    canonicalUrls: { default: true },
    cleanText: { default: true },
    csrfProtection: { default: true },
    expressSession: { default: true },
    bodyParser: {
      urlEncoded: { default: { extended: true } },
      json: { default: {} }
    },
    watchStatics: {
      enable: { default: true },
      additionalPaths: { default: [] },
      debounce: { default: 100 }
    },
    frontendReload: {
      enable: { default: true },
      exceptionRoutes: { default: [] },
      expressBrowserReloadParams: { default: { skipDeletingConnections: true } }
    },
    helperPrograms: { default: [] },
    shutdownTimeout: { default: 30000 },
    secretsPath: { default: 'secrets' },
    modelsPath: { default: 'mvc/models' },
    viewsPath: { default: 'mvc/views' },
    preprocessedViewsPath: { default: '.build/preprocessed_views' },
    preprocessedStaticsPath: { default: '.build/preprocessed_statics' },
    viewEngine: { default: 'none' },
    controllersPath: { default: 'mvc/controllers' },
    errorPages: {
      notFound: { default: '404.js' },
      forbidden: { default: '403.js' },
      internalServerError: { default: '5xx.js' },
      serviceUnavailable: { default: '503.js' },
      view: { default: null },
      model: { default: null }
    },
    routePrefix: { default: null },
    sitemap: {
      enable: { default: false },
      baseUrl: { default: null },
      path: { default: '/sitemap.xml' },
      staticPages: { default: true },
      routesFile: { default: 'sitemap-routes.json' },
      urls: { default: null },
      exclude: { default: [] },
      cacheSeconds: { default: null },
      robotsTxt: { default: true },
      file: { default: false },
      noindexExcluded: { default: true }
    },
    staticsRoot: { default: 'statics' },
    html: {
      sourcePath: { default: 'pages' },
      allowlist: { default: null },
      blocklist: { default: null },
      models: { default: {} },
      output: { default: '' },
      folderPerPage: { default: false },
      minifier: {
        enable: { default: true },
        exceptionRoutes: { default: false },
        options: {
          default: {
            collapseWhitespace: true,
            collapseBooleanAttributes: true,
            removeAttributeQuotes: true,
            removeEmptyAttributes: true
          }
        }
      }
    },
    css: {
      sourcePath: { default: 'css' },
      compiler: {
        enable: { default: false },
        module: { default: 'sass' },
        options: { default: {} }
      },
      minifier: {
        enable: { default: true },
        options: { default: {} }
      },
      allowlist: { default: null },
      output: { default: 'css' },
      versionFile: { default: null }
    },
    js: {
      sourcePath: { default: 'js' },
      bundler: {
        enable: { default: false },
        module: { default: 'webpack' },
        options: { default: {} }
      },
      bundles: { default: [] },
      output: { default: 'js' },
      customBundlerFunction: { default: null },
      verbose: { default: false }
    },
    buildFolder: { default: '.build' },
    incrementalBuilds: { default: true },
    publicFolder: { default: 'public' },
    favicon: { default: 'none' },
    symlinks: { default: ['images', 'fonts'] },
    copy: { default: [] },
    minifyHtmlAttributes: {
      enable: { default: false },
      minifyHtmlAttributesParams: { default: {} }
    },
    prodSourceMaps: { default: false },
    versionedPublic: { default: false },
    hostPublic: { default: true },
    clientViews: {
      enable: { default: false },
      allowlist: { default: {} },
      blocklist: { default: [] },
      output: { default: 'js' },
      exposeAll: { default: false },
      defaultBundle: { default: 'views.js' },
      minify: { default: false },
      minifyOptions: { default: {} }
    },
    clientControllers: {
      enable: { default: false },
      allowlist: { default: {} },
      blocklist: { default: [] },
      output: { default: 'js' },
      exposeAll: { default: false },
      defaultBundle: { default: 'controllers.js' }
    },
    clientModels: {
      enable: { default: false },
      allowlist: { default: [] },
      blocklist: { default: [] },
      output: { default: 'js/models' },
      exposeAll: { default: false },
      apiRoute: { default: '/api' }
    },
    onBeforeMiddleware: { default: {} },
    onBeforeControllers: { default: {} },
    onBeforeStatics: { default: {} },
    onStaticsRebuilt: { default: {} },
    onServerInit: { default: {} },
    onServerStart: { default: {} },
    onAppExit: { default: {} },
    onClientViewsProcess: { default: {} },
    cssCompiler: { default: {} }
  }

  if (appSchema?.rooseveltConfig) applyAppSchema(appSchema.rooseveltConfig, schema, commandLineFlags)
  const params = sourceConfigs(schema, { sources: ['command line', 'environment variable', appOptions, configFile], logging: false })

  // gets the values given to any of a list of command line flags. a flag such as --some-flag is stored as both some-flag and someFlag
  const flagValues = flags => [].concat(flags).flatMap(flag => {
    const name = flag.replace(/^-+/, '')
    return [params.commandLineArgs[name], params.commandLineArgs[name.replace(/-([a-z])/g, (match, letter) => letter.toUpperCase())]]
  }).filter(value => value !== undefined)

  // gets the value that the command line flags set a param to, such as development if --dev is given
  const flaggedValue = flags => Object.keys(flags).find(value => flagValues(flags[value]).some(Boolean))

  // the constructor's mode outranks NODE_ENV, which is set below and would otherwise decide the mode of any other app started in this process
  params.mode = flaggedValue(commandLineFlags.mode) ?? appOptions.mode ?? params.mode
  if (!modes.includes(params.mode)) {
    warnings.push(`There is no "${params.mode}" mode, so this app is running in production mode. The modes are: ${modes.join(', ')}.${didYouMean(params.mode, modes)}`)
    params.mode = 'production'
  }
  process.env.NODE_ENV = params.mode === 'development' ? 'development' : 'production'

  const buildFlag = flaggedValue(commandLineFlags.makeBuildArtifacts)
  if (buildFlag) {
    params.makeBuildArtifacts = buildFlag
    params.buildOnly = true
  }

  const jsBundlerFlag = flagValues(commandLineFlags.js.verbose)[0]
  if (jsBundlerFlag === 'verbose') params.js.verbose = true
  if (jsBundlerFlag === 'verbose-file') params.js.verbose = 'file'

  const htmlValidatorFlag = flaggedValue(commandLineFlags.htmlValidator.enable)
  if (htmlValidatorFlag) params.htmlValidator.enable = htmlValidatorFlag === 'true'

  // use the old name of the html validator's header exception if the app sets that one and not the new one
  const exceptions = [appOptions, configFile].map(source => source.htmlValidator?.exceptions).find(exceptions => exceptions?.header !== undefined || exceptions?.requestHeader !== undefined)
  if (exceptions && exceptions.header === undefined) params.htmlValidator.exceptions.header = exceptions.requestHeader

  // make the paths absolute
  params.appDir = appDir
  for (const name of ['staticsRoot', 'secretsPath', 'modelsPath', 'viewsPath', 'controllersPath', 'buildFolder']) params[name] = path.join(appDir, params[name])
  for (const name of ['preprocessedViewsPath', 'preprocessedStaticsPath']) if (params[name]) params[name] = path.join(appDir, params[name]) // these can be turned off
  params.unversionedPublic = path.join(appDir, params.publicFolder)
  params.publicFolder = path.join(params.unversionedPublic, params.versionedPublic ? pkg.version || '' : '')
  params.html.sourcePath = path.join(params.staticsRoot, params.html.sourcePath)
  params.html.output = path.join(params.unversionedPublic, params.html.output)
  for (const name of ['css', 'js']) params[name].output = path.join(params.publicFolder, params[name].output)
  for (const name of ['css', 'js']) params[name].sourcePath = path.join(minifyHtmlAttributes.isEnabled(params) ? params.preprocessedStaticsPath : params.staticsRoot, params[name].sourcePath)
  for (const name of ['clientViews', 'clientControllers', 'clientModels']) params[name].output = path.join(params.buildFolder, params[name].output)
  if (typeof params.https.caPath === 'string' && params.https.caPath) params.https.caPath = path.resolve(appDir, params.https.caPath) // can be outside of the app
  params.pkg = pkg

  // works out everything that depends on the mode, on other environment variables, or on other params
  const finishParams = () => {
    addMissingDefaults(params, schema)

    if (params.mode === 'development') {
      params.minify = false
      params.hostPublic = true
    } else params.htmlValidator.enable = false
    if (params.mode === 'production-proxy') {
      params.localhostOnly = true
      params.hostPublic = false // the web server in front of the app does this
    }
    // TRUST_PROXY comes in as a string, such as '2' or 'true', which express would take for an address
    if (typeof params.trustProxy === 'string' && /^-?\d+$/.test(params.trustProxy)) params.trustProxy = Number(params.trustProxy)
    if (['true', 'false'].includes(params.trustProxy)) params.trustProxy = params.trustProxy === 'true'
    if (params.trustProxy === 'auto') params.trustProxy = params.mode === 'production-proxy' ? 1 : false // how many proxies are in front of the app

    const quieterStartup = flaggedValue(commandLineFlags.logging.quieterStartup) || process.env.QUIETER_STARTUP
    if (['true', 'false'].includes(quieterStartup)) params.logging.quieterStartup = quieterStartup === 'true'

    if (process.env.DISABLE_HTTP === 'true') params.http.enable = false
    if (process.env.DISABLE_HTTPS === 'true') params.https.enable = false
    if (process.env.SWAP_HTTPS_TO_HTTP === 'true' && params.https.enable) {
      params.http.enable = true
      params.https.enable = false
    }

    // when https is off, NODE_PORT or PORT sets the http port, unless that was set by a flag or environment variable of its own
    const port = process.env.NODE_PORT || process.env.PORT
    const { envVar, commandLineArg = [] } = schema.http.port
    if (port && !isNaN(port) && params.http.enable && !params.https.enable && !envVar.length && !flagValues(commandLineArg).length) params.http.port = Number(port)

    // start the route prefix with a slash and do not end it with one
    const routePrefix = typeof params.routePrefix === 'string' ? params.routePrefix.trim().replace(/^\/|\/$/g, '') : ''
    params.routePrefix = routePrefix && `/${routePrefix}`
  }
  finishParams()

  // replace each ref with its value. this takes more than one pass if a ref reads a param that is set with another ref
  let unresolved
  for (let pass = 1; pass <= 10 && unresolved?.length !== 0; pass++) {
    unresolved = []
    const seen = new WeakSet() // an object can be in the params more than once, or inside of itself
    const resolveRefs = (object, prefix) => {
      if (seen.has(object)) return
      seen.add(object)
      for (const key in object) {
        const value = object[key]
        if (ref.isRef(value)) {
          object[key] = ref.resolve(value, params)
          if (ref.isRef(object[key])) unresolved.push(prefix + key)
        } else if (value && typeof value === 'object') resolveRefs(value, `${prefix}${key}.`)
      }
    }
    resolveRefs(params, '')
  }
  if (unresolved.length) throw new Error(`Roosevelt could not work out a value for ${unresolved.join(', ')}. Did you write a circular ref?`)
  finishParams() // again, for the values that refs returned

  // name the files to keep the https certificate in, unless the app has one some other way
  if (!['cert', 'key', 'pfx', 'SNICallback', 'pskCallback'].some(name => name in Object(params.https.options))) params.https.options = { cert: 'cert.pem', key: 'key.pem', ...params.https.options }

  // a symlink or copy that is a string goes from the statics folder, or from a package if it starts with node_modules/, to the public folder. it can end with a colon and a different path for the public folder
  const isDefault = [appOptions, configFile].every(source => source.symlinks === undefined)
  const expand = entry => {
    if (typeof entry !== 'string') return entry
    const isFromPackage = entry.startsWith('node_modules/')
    const [source, dest = isFromPackage ? path.basename(source) : source] = entry.split(':')
    return { source: path.join(isFromPackage ? appDir : params.staticsRoot, source), dest: path.join(params.publicFolder, dest) }
  }
  params.symlinks = [].concat(params.symlinks).map(entry => isDefault ? { ...expand(entry), isDefault } : expand(entry))
  params.copy = [].concat(params.copy).map(expand)

  // warn about names and values that look like typos. the deprecation checker has its own messages for expressVersion and onReqStart
  for (const { path: name, suggestions } of params.unknownConfigs) {
    if (suggestions.length && !['expressVersion', 'onReqStart'].includes(name)) warnings.push(`There is no \`${name}\` param, so it has no effect. Did you mean: ${suggestions.join(', ')}?`)
  }
  for (const [name, validNames] of Object.entries(nestedParams)) {
    for (const key of Object.keys(Object(name.split('.').reduce((value, key) => value[key], params)))) {
      const suggestion = !validNames.includes(key) && didYouMean(key, validNames)
      if (suggestion) warnings.push(`There is no \`${name}.${key}\` param, so it has no effect.${suggestion}`)
    }
  }
  if (typeof params.makeBuildArtifacts === 'string' && params.makeBuildArtifacts !== 'staticsOnly') warnings.push(`The \`makeBuildArtifacts\` param is set to "${params.makeBuildArtifacts}", which counts as true. It can be true, false, or "staticsOnly".${didYouMean(params.makeBuildArtifacts, ['staticsOnly'])}`)
  for (const env of new Set([].concat(params.js.bundles).map(bundle => bundle?.env))) {
    if (env && !modes.includes(env)) warnings.push(`A bundle in \`js.bundles\` has its \`env\` set to "${env}", so it is never built. It can be development or production.${didYouMean(env, ['development', 'production'])}`)
  }

  return { params, warnings }
}
