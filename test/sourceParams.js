const { describe, it, before, beforeEach, after, afterEach } = require('node:test')

const assert = require('assert')
const path = require('path')
const { ref } = require('../config')
const captureLogs = require('./util/captureLogs')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')
const sampleConfig = require('./util/sampleConfig.json')
const sourceParams = require('../lib/sourceParams')

describe('sourceParams', () => {
  const appDir = path.join(__dirname, 'app/sourceParams')
  const config = {
    appDir,
    logging: { methods: { http: false, info: false, warn: false, verbose: false } },
    csrfProtection: false,
    expressSession: false
  }

  // makes an app and returns its params
  const paramsOf = (options, schema) => roosevelt({ ...config, ...options }, schema).expressApp.get('params')

  const realArgv = process.argv
  const envVars = ['PORT', 'NODE_PORT', 'HTTP_PORT', 'HTTPS_PORT', 'MY_APP_PORT', 'DISABLE_HTTPS', 'SWAP_HTTPS_TO_HTTP', 'QUIETER_STARTUP', 'MAKE_BUILD_ARTIFACTS']
  let realEnv

  before(() => {
    realEnv = Object.fromEntries(envVars.map(name => [name, process.env[name]]))
  })

  beforeEach(() => {
    process.argv = [...realArgv]
    for (const name of envVars) delete process.env[name]
  })

  afterEach(() => {
    process.argv = realArgv
    for (const name of envVars) {
      if (realEnv[name] === undefined) delete process.env[name]
      else process.env[name] = realEnv[name]
    }
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  describe('config objects', () => {
    describe('supplying part of an object param', () => {
      it('should keep the defaults of the rest of the object', () => {
        const { methods } = paramsOf({ logging: { methods: { info: false } } }).logging

        assert.strictEqual(methods.info, false)
        assert.strictEqual(methods.http, true)
        assert.strictEqual(methods.error, true)
      })

      it('should keep the defaults of the objects around it', () => {
        assert.strictEqual(paramsOf({ logging: { methods: { info: false } } }).logging.quieterStartup, false)
      })

      it('should keep the defaults of a param inside of another param', () => {
        const { bodyParser } = paramsOf({ bodyParser: { urlEncoded: { limit: '1mb' } } })

        assert.deepStrictEqual(bodyParser.urlEncoded, { limit: '1mb', extended: true })
        assert.deepStrictEqual(bodyParser.json, {})
      })

      it('should let an app turn a default off', () => {
        assert.strictEqual(paramsOf({ logging: { methods: { http: false } } }).logging.methods.http, false)
      })

      it('should pass through options for other modules', () => {
        assert.deepStrictEqual(paramsOf({ formidable: { maxFileSize: 99 } }).formidable, { maxFileSize: 99, multiples: true })
      })

      it('should have the defaults in place before a ref reads them', () => {
        assert.strictEqual(paramsOf({ logging: { methods: { info: false } }, localhostOnly: ref(params => params.logging.methods.http === true) }).localhostOnly, true)
      })

      it('should fill defaults into what a ref returns, the same as a literal', () => {
        const { methods } = paramsOf({ logging: ref(() => ({ methods: { info: false } })) }).logging

        assert.strictEqual(methods.info, false)
        assert.strictEqual(methods.http, true)
      })
    })

    // checks that an app's params have the values in the sample config, with its paths resolved
    function checkSampleParams (params, dir) {
      const expected = structuredClone(sampleConfig)
      const { requestHeader, ...exceptions } = expected.htmlValidator.exceptions // this is the old name of the header param
      expected.htmlValidator.exceptions = { header: requestHeader, ...exceptions }

      // the sample config does not have these, so they have their defaults
      expected.https.caPath = null
      expected.https.options = { cert: 'cert.pem', key: 'key.pem' }
      expected.logging.methods.error = true

      for (const name of ['staticsRoot', 'modelsPath', 'viewsPath', 'controllersPath', 'secretsPath', 'buildFolder', 'publicFolder']) expected[name] = path.join(dir, expected[name])
      for (const name of ['html', 'css', 'js']) expected[name].sourcePath = path.join(expected.staticsRoot, expected[name].sourcePath)
      for (const name of ['html', 'css', 'js']) expected[name].output = path.join(expected.publicFolder, expected[name].output)
      for (const name of ['clientViews', 'clientControllers', 'clientModels']) expected[name].output = path.join(expected.buildFolder, expected[name].output)

      const checked = Object.keys(params).filter(name => name in sampleConfig && !['preprocessedViewsPath', 'preprocessedStaticsPath'].includes(name))
      assert.ok(checked.length > 40)
      for (const name of checked) assert.deepStrictEqual(params[name], expected[name], `${name} was not correctly set`)
    }

    it('should set params from constructor', () => {
      checkSampleParams(paramsOf(structuredClone(sampleConfig)), appDir)
    })

    it('should set params from rooseveltConfig.js', () => {
      const dir = path.join(appDir, 'fromConfigFile')
      fs.outputFileSync(path.join(dir, 'rooseveltConfig.js'), `module.exports = ${JSON.stringify(sampleConfig)}`)

      checkSampleParams(roosevelt({ appDir: dir }).expressApp.get('params'), dir)
    })

    it('should resolve refs against the finished params', () => {
      const params = paramsOf({
        http: { port: 4000 },
        https: { port: ref(params => params.http.port + 1) },
        formidable: { multiples: ref(params => params.versionedPublic) },
        css: { sourcePath: 'coolCss', allowlist: [ref(params => path.join(params.css.sourcePath, 'hello.js'))] },
        js: { sourcePath: 'coolJavaScript', bundles: [{ output: ref(params => params.css.allowlist[0]) }] },
        symlinks: [{ source: ref(params => params.js.sourcePath), dest: ref(params => path.join(params.publicFolder, 'js')) }],
        versionedPublic: true,
        hostPublic: ref(params => params.makeBuildArtifacts)
      })

      assert.strictEqual(params.https.port, 4001, 'a ref returning a number should stay a number')
      assert.strictEqual(params.css.allowlist[0], path.join(params.staticsRoot, 'coolCss/hello.js'), 'a ref should see paths once they are resolved')
      assert.deepStrictEqual(params.symlinks, [{ source: path.join(params.staticsRoot, 'coolJavaScript'), dest: path.join(params.publicFolder, 'js') }], 'a ref inside an array should resolve')
      assert.strictEqual(params.js.bundles[0].output, path.join(params.staticsRoot, 'coolCss/hello.js'), 'a ref that reads a value produced by another ref should resolve')
      assert.strictEqual(params.formidable.multiples, true, 'a ref returning a boolean should stay a boolean')
      assert.strictEqual(params.hostPublic, false, 'a ref returning false should stay false')
    })
  })

  describe('command line', () => {
    const modeFlags = {
      'production-proxy': ['--production-proxy-mode', '--prodproxy', '-x'],
      production: ['--production-mode', '--prod', '-p'],
      development: ['--development-mode', '--dev', '-d']
    }
    for (const [mode, flags] of Object.entries(modeFlags)) {
      for (const flag of flags) {
        it(`should set ${mode} mode via ${flag}`, () => {
          process.argv.push(flag)
          assert.strictEqual(paramsOf({ mode: mode === 'development' ? 'production' : 'development' }).mode, mode)
        })
      }
    }

    for (const flag of ['--build', '-b']) {
      it(`should build and not serve via ${flag}`, () => {
        process.argv.push(flag)
        const params = paramsOf()

        assert.strictEqual(params.makeBuildArtifacts, 'staticsOnly')
        assert.strictEqual(params.buildOnly, true)
      })
    }

    it('should not turn a static site into a build only run just because it is a static site', () => {
      const params = paramsOf({ makeBuildArtifacts: 'staticsOnly' })

      assert.strictEqual(params.makeBuildArtifacts, 'staticsOnly')
      assert.strictEqual(params.buildOnly, false)
    })

    for (const [enable, flags] of [[true, ['--enable-validator', '--html-validator', '-h']], [false, ['--disable-validator', '--raw', '-r']]]) {
      for (const flag of flags) {
        it(`should ${enable ? 'enable' : 'disable'} html validator via ${flag}`, () => {
          process.argv.push(flag)
          assert.strictEqual(paramsOf({ mode: 'development', htmlValidator: { enable: !enable } }).htmlValidator.enable, enable)
        })
      }
    }

    for (const flag of modeFlags.development) {
      it(`should leave a js bundler verbose setting from the config alone when switching to development mode via ${flag}`, () => {
        process.argv.push(flag)
        const params = paramsOf({ mode: 'production', js: { verbose: true } })

        assert.strictEqual(params.mode, 'development')
        assert.strictEqual(params.js.verbose, true)
      })
    }

    for (const flag of ['--jsbundler', '--jsb', '-j']) {
      it(`should enable js bundler verbose error handler via ${flag}=verbose and ${flag}=verbose-file`, () => {
        process.argv = [...realArgv, `${flag}=verbose`]
        assert.strictEqual(paramsOf({ mode: 'development' }).js.verbose, true)

        process.argv = [...realArgv, `${flag}=verbose-file`]
        assert.strictEqual(paramsOf({ mode: 'development' }).js.verbose, 'file')
      })
    }

    it('should leave js bundler verbose off when --jsbundler is given no value', () => {
      process.argv.push('--jsbundler')
      assert.strictEqual(paramsOf({ mode: 'development' }).js.verbose, false)
    })
  })

  describe('environment variables', () => {
    it('should take the http port from PORT', () => {
      process.env.PORT = 20679
      assert.strictEqual(paramsOf().http.port, 20679)
    })

    it('should let NODE_PORT outrank PORT', () => {
      process.env.NODE_PORT = 20680
      process.env.PORT = 20679
      assert.strictEqual(paramsOf().http.port, 20680)
    })

    it('should let HTTP_PORT outrank both of them', () => {
      process.env.HTTP_PORT = 20681
      process.env.NODE_PORT = 20680
      process.env.PORT = 20679
      assert.strictEqual(paramsOf().http.port, 20681)
    })

    it('should give PORT to https alone when both servers are on, rather than starting both on it', () => {
      process.env.PORT = 20682
      const { http, https } = paramsOf({ http: { enable: true, port: 20683 }, https: { enable: true, port: 20684 } })

      assert.strictEqual(https.port, 20682)
      assert.strictEqual(http.port, 20683)
    })

    it('should give NODE_PORT to http when SWAP_HTTPS_TO_HTTP switches https off', () => {
      process.env.SWAP_HTTPS_TO_HTTP = 'true'
      process.env.NODE_PORT = 20685
      const { http, https } = paramsOf({ http: { enable: false, port: 20686 }, https: { enable: true, port: 20687 } })

      assert.strictEqual(https.enable, false)
      assert.strictEqual(http.enable, true)
      assert.strictEqual(http.port, 20685)
    })

    it('should give PORT to http when DISABLE_HTTPS switches https off', () => {
      process.env.DISABLE_HTTPS = 'true'
      process.env.PORT = 20688
      const { http, https } = paramsOf({ http: { enable: true, port: 20689 }, https: { enable: true, port: 20690 } })

      assert.strictEqual(https.enable, false)
      assert.strictEqual(http.port, 20688)
    })

    it('should take the https port from HTTPS_PORT', () => {
      process.env.HTTPS_PORT = 20678
      assert.strictEqual(paramsOf({ https: { port: 12345 } }).https.port, 20678)
    })

    it('should ignore an env var that is present but empty, and leave it as it is', () => {
      process.env.HTTPS_PORT = ''
      process.env.NODE_PORT = ''
      const { http, https } = paramsOf({ http: { port: 3000 }, https: { port: 12345 } })

      assert.strictEqual(https.port, 12345)
      assert.strictEqual(http.port, 3000)
      assert.strictEqual(process.env.HTTPS_PORT, '')
    })

    it('should take quieterStartup from QUIETER_STARTUP', () => {
      process.env.QUIETER_STARTUP = 'true'
      assert.strictEqual(paramsOf().logging.quieterStartup, true)
    })

    for (const flag of ['--quieter-startup', '-q']) {
      it(`should let the ${flag} flag outrank QUIETER_STARTUP`, () => {
        process.env.QUIETER_STARTUP = 'false'
        process.argv.push(flag)
        assert.strictEqual(paramsOf().logging.quieterStartup, true)
      })
    }

    it('should prefer the mode the app gave the constructor over NODE_ENV', () => {
      process.env.NODE_ENV = 'production'
      assert.strictEqual(paramsOf({ mode: 'development' }).mode, 'development')
    })

    it('should take the mode from NODE_ENV when the app gives the constructor none', () => {
      process.env.NODE_ENV = 'development'
      assert.strictEqual(paramsOf().mode, 'development')
    })

    it('should prefer NODE_ENV over a mode in the config file', () => {
      const dir = path.join(appDir, 'nodeEnvOverConfigFile')
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), "module.exports = { mode: 'production' }")
      process.env.NODE_ENV = 'development'
      assert.strictEqual(paramsOf({ appDir: dir }).mode, 'development')
    })

    it('should give each app the mode it was given, rather than one another app set NODE_ENV to earlier in the same process', () => {
      paramsOf({ mode: 'production' })
      assert.strictEqual(process.env.NODE_ENV, 'production')
      assert.strictEqual(paramsOf({ mode: 'development' }).mode, 'development')
    })

    it('should ignore an empty NODE_ENV and use the supplied mode param instead', () => {
      process.env.NODE_ENV = ''
      assert.strictEqual(paramsOf({ mode: 'development' }).mode, 'development')
    })
  })

  describe('special cases', () => {
    it('should start the routePrefix param with a slash and not end it with one', () => {
      for (const routePrefix of ['foo', 'foo/', '/foo', '/foo/', ' foo ']) assert.strictEqual(paramsOf({ routePrefix }).routePrefix, '/foo', routePrefix)
    })

    it('should default routePrefix to empty string if set to nonstring value', () => {
      assert.strictEqual(paramsOf({ routePrefix: [] }).routePrefix, '')
    })
  })

  describe('warning about typos', () => {
    // returns the warnings about an app's params
    const warningsOf = options => sourceParams({ appDir, ...options }).warnings

    it('should log the warnings when the app starts', () => {
      captureLogs.start()
      const params = paramsOf({ logging: { methods: { http: false, info: false } }, publicFoldr: 'public' })
      assert.match(captureLogs.stop(), /There is no `publicFoldr` param, so it has no effect\. Did you mean: publicFolder\?/)
      assert.strictEqual(params.publicFoldr, undefined)
    })

    it('should suggest names for params that are close to a real one, wherever they are', () => {
      for (const [options, name, suggestion] of [
        [{ makeBuildArtifact: true }, 'makeBuildArtifact', 'makeBuildArtifacts'],
        [{ css: { compilr: { enable: true } } }, 'css.compilr', 'compiler'],
        [{ html: { minifier: { enabled: true } } }, 'html.minifier.enabled', 'enable'],
        [{ clientViews: { blacklist: [] } }, 'clientViews.blacklist', 'blocklist'],
        [{ csrfProtection: { exemption: ['/webhook'] } }, 'csrfProtection.exemption', 'exemptions'],
        [{ css: { versionFile: { filename: '_version.scss', varName: 'version' } } }, 'css.versionFile.filename', 'fileName'],
        [{ expressSessionStore: { presetOptions: { checkperiod: 1 } } }, 'expressSessionStore.presetOptions.checkperiod', 'checkPeriod']
      ]) assert.deepStrictEqual(warningsOf(options), [`There is no \`${name}\` param, so it has no effect. Did you mean: ${suggestion}?`])
    })

    it('should not warn about names that are not close to one, or that belong to other modules', () => {
      assert.deepStrictEqual(warningsOf({ myOwnSetting: true, helmet: { frameguards: false }, formidable: { multiple: true }, html: { models: { mode: 1 } }, https: { options: { certs: 'cert.pem' } } }), [])
    })

    it('should leave params that the deprecation checker looks for to it', () => {
      assert.deepStrictEqual(warningsOf({ expressVersion: 5, onReqStart: () => {} }), [])
    })

    it('should run in production mode if the mode is invalid, and suggest one that is valid', () => {
      assert.strictEqual(paramsOf({ mode: 'weird' }).mode, 'production')
      assert.deepStrictEqual(warningsOf({ mode: 'weird' }), ['There is no "weird" mode, so this app is running in production mode. The modes are: development, production, production-proxy.'])
      assert.deepStrictEqual(warningsOf({ mode: 'developement' }), ['There is no "developement" mode, so this app is running in production mode. The modes are: development, production, production-proxy. Did you mean: development?'])
    })

    it('should warn about a makeBuildArtifacts value that counts as true', () => {
      assert.deepStrictEqual(warningsOf({ makeBuildArtifacts: 'staticOnly' }), ['The `makeBuildArtifacts` param is set to "staticOnly", which counts as true. It can be true, false, or "staticsOnly". Did you mean: staticsOnly?'])
      for (const makeBuildArtifacts of [true, false, 'staticsOnly']) assert.deepStrictEqual(warningsOf({ makeBuildArtifacts }), [])
    })

    it('should warn once about each env of a bundle that is not a mode', () => {
      const bundles = ['prodution', 'prodution', 'dev', 'development', 'production', undefined].map(env => ({ env, config: {} }))
      assert.deepStrictEqual(warningsOf({ js: { bundles } }), [
        'A bundle in `js.bundles` has its `env` set to "prodution", so it is never built. It can be development or production. Did you mean: production?',
        'A bundle in `js.bundles` has its `env` set to "dev", so it is never built. It can be development or production.'
      ])
    })
  })

  describe('where params are read from', () => {
    // makes a folder for a test to put a config file in, since node only loads the file at a path once
    let run = 0
    function freshDir () {
      const dir = path.join(appDir, 'readFrom', String(++run))
      fs.ensureDirSync(dir)
      return dir
    }

    // makes an app and returns what it printed with console.error, which is how a config file that fails to load is reported
    function consoleErrorsOf (options) {
      const realError = console.error
      const errors = []
      console.error = (...args) => errors.push(args.map(arg => arg instanceof Error ? arg.message : String(arg)).join(' '))
      try {
        paramsOf(options)
      } finally {
        console.error = realError
      }
      return errors
    }

    it('should show the error from a config file that requires a package that is not installed', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), "require('a-package-nobody-installed')\nmodule.exports = {}\n")

      const errors = consoleErrorsOf({ appDir: dir })

      assert.ok(errors.some(error => error.includes('a-package-nobody-installed')), `expected the missing package to be reported, got: ${JSON.stringify(errors)}`)
    })

    it('should say nothing when there is no config file at all', () => {
      assert.deepStrictEqual(consoleErrorsOf({ appDir: freshDir() }), [])
    })

    it('should read the package.json and config file of an app given a relative appDir', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'package.json'), { name: 'relativeAppDir', version: '1.2.3' })
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), 'module.exports = { http: { port: 20691 } }')

      const params = paramsOf({ appDir: path.relative(process.cwd(), dir) })

      assert.strictEqual(params.pkg.name, 'relativeAppDir')
      assert.strictEqual(params.http.port, 20691)
      assert.strictEqual(params.appDir, dir)
      assert.strictEqual(params.secretsPath, path.join(dir, 'secrets'))
    })

    describe('the html validator\'s header exception', () => {
      const exceptionsOf = options => paramsOf(options).htmlValidator.exceptions

      it('should be called header', () => {
        assert.deepStrictEqual(exceptionsOf(), { routes: [], header: 'Partial', modelValue: '_disableValidator' })
      })

      it('should still honor the old requestHeader name', () => {
        assert.strictEqual(exceptionsOf({ htmlValidator: { exceptions: { requestHeader: 'X-Old-Name' } } }).header, 'X-Old-Name')
      })

      it('should honor the old name from the config file too', () => {
        const dir = freshDir()
        fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), "module.exports = { htmlValidator: { exceptions: { requestHeader: 'X-From-Config' } } }")

        assert.strictEqual(exceptionsOf({ appDir: dir }).header, 'X-From-Config')
      })

      it('should let header win when both names are set', () => {
        assert.strictEqual(exceptionsOf({ htmlValidator: { exceptions: { header: 'X-New-Name', requestHeader: 'X-Old-Name' } } }).header, 'X-New-Name')
      })
    })

    describe('https.caPath', () => {
      it('should default to null, which keeps the authority in secretsPath', () => {
        assert.strictEqual(paramsOf().https.caPath, null)
      })

      it('should resolve a relative path against the app directory', () => {
        assert.strictEqual(paramsOf({ https: { caPath: 'sharedCA' } }).https.caPath, path.join(appDir, 'sharedCA'))
      })

      it('should leave an absolute path where it points, so an authority can be shared between apps', () => {
        const caPath = path.join(__dirname, 'app/elsewhere/ca')
        assert.strictEqual(paramsOf({ https: { caPath } }).https.caPath, caPath)
      })
    })
  })

  describe('overriding command line args', () => {
    const modeSchema = { rooseveltConfig: { mode: { commandLineArg: { development: ['--dev-mode-new'] } } } }
    const verboseSchema = { rooseveltConfig: { js: { verbose: { commandLineArg: ['--js-verbose'] } } } }
    const portSchema = { rooseveltConfig: { http: { port: { commandLineArg: ['--http-port'] } } } }

    it('should replace the flags of a value', () => {
      process.argv = [...realArgv, '--dev']
      assert.strictEqual(paramsOf({}, modeSchema).mode, 'production')

      process.argv = [...realArgv, '--dev-mode-new']
      assert.strictEqual(paramsOf({}, modeSchema).mode, 'development')
    })

    it('should leave the flags of values that were not overridden alone', () => {
      process.argv.push('--production-proxy-mode')
      assert.strictEqual(paramsOf({}, modeSchema).mode, 'production-proxy')
    })

    it('should replace a flag that carries a value', () => {
      process.argv = [...realArgv, '--jsbundler', 'verbose']
      assert.strictEqual(paramsOf({}, verboseSchema).js.verbose, false)

      process.argv = [...realArgv, '--js-verbose', 'verbose']
      assert.strictEqual(paramsOf({}, verboseSchema).js.verbose, true)
    })

    it('should add a flag to a param that has none, which outranks PORT', () => {
      process.env.PORT = 20679
      process.argv.push('--http-port', '20692')
      assert.strictEqual(Number(paramsOf({}, portSchema).http.port), 20692)
    })
  })

  describe('overriding environment variables', () => {
    const schema = { rooseveltConfig: { http: { port: { envVar: ['MY_APP_PORT'] } } } }

    it('should replace the environment variables of a param', () => {
      process.env.HTTP_PORT = 20678
      assert.strictEqual(paramsOf({ http: { port: 12345 } }, schema).http.port, 12345)

      process.env.MY_APP_PORT = 20693
      assert.strictEqual(paramsOf({ http: { port: 12345 } }, schema).http.port, 20693)
    })

    it('should let the new one outrank PORT and NODE_PORT', () => {
      process.env.MY_APP_PORT = 20693
      process.env.NODE_PORT = 20680
      process.env.PORT = 20679
      assert.strictEqual(paramsOf({}, schema).http.port, 20693)
    })
  })
})
