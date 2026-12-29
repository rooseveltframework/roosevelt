const { describe, it, after, beforeEach } = require('node:test')
const rooseveltConfig = require('../config')
const captureLogs = require('./util/captureLogs')
/* eslint no-template-curly-in-string: 0 */

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const vm = require('vm')
const roosevelt = require('../roosevelt')

describe('js bundler', () => {
  const appDir = path.join(__dirname, 'app/jsBundler')

  const appConfig = {
    appDir,
    mode: 'production',
    logging: {
      methods: {
        http: false,
        info: false,
        warn: false,
        error: false,
        verbose: false
      }
    },
    makeBuildArtifacts: true,
    csrfProtection: false,
    expressSession: false,
    htmlValidator: { enable: false }
  }

  // builds an app and returns what it logged
  async function captureInit (config) {
    captureLogs.start()
    await roosevelt(config).initServer()
    return captureLogs.stop()
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.ensureDirSync(path.join(appDir, 'statics/js'))
    fs.writeFileSync(path.join(appDir, 'statics/js/a.js'), 'module.exports = 1\n')
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  describe('custom bundler', () => {
    it('should run the custom bundler function', async () => {
      let called = false

      await roosevelt({
        ...appConfig,
        js: {
          sourcePath: 'js',
          bundler: { enable: true },
          bundles: [{ config: {} }],
          customBundlerFunction: () => { called = true }
        }
      }).initServer()

      assert.strictEqual(called, true)
    })

    it('should pass the bundle, config, and app to the custom bundler function', async () => {
      let received = null

      await roosevelt({
        ...appConfig,
        js: {
          sourcePath: 'js',
          bundler: { enable: true },
          bundles: [{ config: { marker: 'my config' } }],
          customBundlerFunction: (bundle, config, app) => {
            received = { bundle: !!bundle, marker: config.marker, appName: app.get('appName') }
          }
        }
      }).initServer()

      assert.strictEqual(received.bundle, true)
      assert.strictEqual(received.marker, 'my config')
      assert.ok(received.appName, 'the roosevelt app should have been passed through')
    })

    it('should read a custom bundler config supplied as a file path', async () => {
      fs.writeFileSync(path.join(appDir, 'customConfig.js'), 'module.exports = { marker: "from a file" }')
      let marker = null

      await roosevelt({
        ...appConfig,
        js: {
          sourcePath: 'js',
          bundler: { enable: true },
          bundles: [{ config: 'customConfig.js' }],
          customBundlerFunction: (bundle, config) => { marker = config.marker }
        }
      }).initServer()

      assert.strictEqual(marker, 'from a file')
    })

    it('should only run bundles matching the current mode', async () => {
      const bundlesOf = async mode => {
        const ran = []
        await roosevelt({
          ...appConfig,
          mode,
          js: {
            sourcePath: 'js',
            bundler: { enable: true },
            bundles: [
              { env: 'production', config: { name: 'production' } },
              { env: 'production-proxy', config: { name: 'proxy' } },
              { env: 'development', config: { name: 'development' } },
              { config: { name: 'all' } }
            ],
            customBundlerFunction: (bundle, config) => { ran.push(config.name) }
          }
        }).initServer()
        return ran
      }

      assert.deepStrictEqual(await bundlesOf('production'), ['production', 'all'])
      assert.deepStrictEqual(await bundlesOf('production-proxy'), ['production', 'proxy', 'all'])
      assert.deepStrictEqual(await bundlesOf('development'), ['development', 'all'])
    })

    it('should skip a rebuild when the custom bundler reports what it read and nothing changed', async () => {
      const source = path.join(appDir, 'statics/js/a.js')
      const output = path.join(appDir, 'public/js/custom.js')
      let runs = 0

      const config = () => ({
        ...appConfig,
        js: {
          sourcePath: 'js',
          bundler: { enable: true },
          bundles: [{ config: {} }],
          customBundlerFunction: () => {
            runs++
            fs.outputFileSync(output, 'bundled\n')
            return { outputs: [output], sources: [source] }
          }
        }
      })

      await roosevelt(config()).initServer()
      assert.strictEqual(runs, 1, 'the first start should build')

      await roosevelt(config()).initServer()
      assert.strictEqual(runs, 1, 'nothing changed, so the second start should not build again')

      fs.writeFileSync(source, 'module.exports = 2\n')
      await roosevelt(config()).initServer()
      assert.strictEqual(runs, 2, 'the source changed, so it should build again')
    })

    it('should keep building every time when the custom bundler reports nothing', async () => {
      let runs = 0

      const config = () => ({
        ...appConfig,
        js: {
          sourcePath: 'js',
          bundler: { enable: true },
          bundles: [{ config: {} }],
          customBundlerFunction: () => { runs++ }
        }
      })

      await roosevelt(config()).initServer()
      await roosevelt(config()).initServer()

      assert.strictEqual(runs, 2, 'a bundler that says nothing about its files cannot be skipped')
    })

    it('should not run when bundling is disabled', async () => {
      let called = false

      await roosevelt({
        ...appConfig,
        js: {
          sourcePath: 'js',
          bundler: { enable: false },
          bundles: [{ config: {} }],
          customBundlerFunction: () => { called = true }
        }
      }).initServer()

      assert.strictEqual(called, false)
    })
  })

  describe('choosing a bundler', () => {
    it('should log an error when the named bundler is not one roosevelt supports', async () => {
      const captureModule = module => captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        js: {
          sourcePath: 'js',
          bundler: { enable: true, module },
          bundles: [{ config: {} }]
        }
      })

      const captured = await captureModule('someBundlerThatDoesNotExist')
      assert.match(captured, /does not have built in support for the "someBundlerThatDoesNotExist" JS bundler.* webpack, rspack, esbuild, rollup/)
      assert.doesNotMatch(captured, /Did you mean/)
      assert.match(await captureModule('es-build'), /Did you mean: esbuild\?/)
    })

    it('should log an error when the named bundler is supported but not installed', async () => {
      // hide rollup, which is installed in this repo
      const Module = require('module')
      const realResolveFilename = Module._resolveFilename
      let hidden = false
      Module._resolveFilename = function (request, ...rest) {
        if (request === 'rollup') {
          hidden = true
          throw Object.assign(new Error("Cannot find module 'rollup'"), { code: 'MODULE_NOT_FOUND' })
        }
        return realResolveFilename.call(this, request, ...rest)
      }

      let captured = ''
      try {
        const app = roosevelt({
          ...appConfig,
          logging: { methods: { http: false, info: false, verbose: false } },
          js: {
            sourcePath: 'js',
            bundler: { enable: true, module: 'rollup' },
            bundles: [{ config: {} }]
          }
        })

        captureLogs.start()
        try {
          await app.initServer()
        } finally {
          captured = captureLogs.stop()
        }
      } finally {
        Module._resolveFilename = realResolveFilename
      }

      assert.ok(hidden, 'rollup was loaded without being looked for, so this test did not hide it')
      assert.ok(captured.includes('failed to include your JS bundler'), `expected a missing bundler error, got: ${JSON.stringify(captured.slice(0, 300))}`)
      assert.ok(captured.includes('rollup'), 'the error should name the module the app needs to install')
      assert.ok(captured.includes('JS bundling has been disabled'), 'bundling should be switched off rather than crashing the app')
    })
  })

  describe('bundles that are only the path of a file', () => {
    // each one's options have it add something to the bundle, other than webpack's and rspack's, which have it find a module
    const banner = '/* made with options */'
    const bundlers = [
      { module: 'webpack', options: { resolve: { alias: { renamed: path.join(appDir, 'lib/shared.js') } } } },
      { module: 'rspack', options: { resolve: { alias: { renamed: path.join(appDir, 'lib/shared.js') } } } },
      { module: 'esbuild', options: { banner: { js: banner } } },
      { module: 'rollup', options: { output: { banner } } }
    ]
    const readBundle = file => fs.readFileSync(path.join(appDir, 'public', file), 'utf8')
    const js = params => ({ ...appConfig, viewEngine: 'html: teddy', logging: { methods: { http: false, info: false } }, js: params })

    beforeEach(() => {
      // a module in each of the places that they are looked for in
      const modules = { 'node_modules/package-module.js': 1, 'statics/js/js-module.js': 2, '.build/js/build-module.js': 3, 'lib/shared.js': 4, 'mvc/controllers/controller-module.js': 5 }
      for (const [file, value] of Object.entries(modules)) fs.outputFileSync(path.join(appDir, file), `export default ${value}\n`)
      fs.outputFileSync(path.join(appDir, 'statics/js/pages/entry.js'), "import a from 'package-module'\nimport b from 'js-module'\nimport c from 'build-module'\nimport d from 'lib/shared'\nimport e from 'controller-module'\nreport([a, b, c, d, e])\n")
      fs.outputFileSync(path.join(appDir, 'node_modules/some-package/browser.js'), "report('from a package')\n")

      // stand in for the two plugins that rollup needs to load packages
      fs.outputFileSync(path.join(appDir, 'node_modules/@rollup/plugin-commonjs/index.js'), "module.exports = () => ({ name: 'commonjs' })")
      fs.outputFileSync(path.join(appDir, 'node_modules/@rollup/plugin-node-resolve/index.js'), `
        const fs = require('fs')
        const path = require('path')
        exports.nodeResolve = ({ modulePaths }) => ({
          name: 'node-resolve',
          resolveId: (name, importer) => importer && [path.join(__dirname, '../..'), ...modulePaths].map(folder => path.join(folder, name + '.js')).find(fs.existsSync)
        })
      `)
    })

    for (const { module, options } of bundlers) {
      it(`should be built with ${module}`, async () => {
        const params = js({ bundler: { enable: true, module, options }, bundles: ['pages/entry.js', 'pages/entry.js:entry.min.js', 'node_modules/some-package/browser.js'] })
        assert.strictEqual(await captureInit(params), '')
        assert.deepStrictEqual(fs.readdirSync(path.join(appDir, 'public/js'), { recursive: true }).sort(), ['browser.js', 'entry.min.js', 'pages', path.join('pages', 'entry.js')])

        const reports = []
        for (const file of ['js/pages/entry.js', 'js/entry.min.js', 'js/browser.js']) vm.runInNewContext(readBundle(file), { report: value => reports.push(value) })
        assert.strictEqual(JSON.stringify(reports), '[[1,2,3,4,5],[1,2,3,4,5],"from a package"]')
        if (options.resolve) {
          fs.outputFileSync(path.join(appDir, 'statics/js/pages/entry.js'), "import d from 'renamed'\nreport(d)\n")
          assert.strictEqual(await captureInit(params), '')
          vm.runInNewContext(readBundle('js/entry.min.js'), { report: value => reports.push(value) })
          assert.strictEqual(reports.at(-1), 4)
        } else assert.ok(readBundle('js/entry.min.js').includes(banner))
      })
    }

    it('should go in the folder that js.output names, end in .js, and not be built again if nothing changed', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/js/typed.ts'), 'const greeting: string = "hi"\nreport(greeting)\n')
      const params = js({ bundler: { enable: true, module: 'esbuild' }, bundles: 'typed.ts', output: 'scripts' })
      const output = path.join(appDir, 'public/scripts/typed.js')

      assert.strictEqual(await captureInit(params), '')
      const { mtimeMs } = fs.statSync(output)
      await captureInit(params)
      assert.strictEqual(fs.statSync(output).mtimeMs, mtimeMs)

      fs.outputFileSync(path.join(appDir, 'statics/js/typed.ts'), 'report("changed")\n')
      await captureInit(params)
      assert.match(readBundle('scripts/typed.js'), /changed/)
    })

    it('should be reported when they do not exist, without stopping the others', async () => {
      const captured = await captureInit(js({ bundler: { enable: true, module: 'esbuild' }, bundles: ['missing.js', 'a.js'] }))
      assert.match(captured, /JS bundling error: .*statics.js.missing\.js, which is specified in js\.bundles, does not exist/)
      assert.ok(fs.existsSync(path.join(appDir, 'public/js/a.js')))
    })

    it('should give a custom bundler function where the file is, where to write the bundle, and the options', async () => {
      const received = []
      await captureInit(js({ bundler: { enable: true, options: { target: 'es2022' } }, bundles: ['a.js:a.min.js'], customBundlerFunction: (bundle, config) => { received.push(bundle, config) } }))
      assert.deepStrictEqual(received, [{ source: path.join(appDir, 'statics/js/a.js'), output: path.join(appDir, 'public/js/a.min.js') }, { target: 'es2022' }])
    })
  })

  it('should write every output of a rollup config that has more than one', async () => {
    fs.outputFileSync(path.join(appDir, 'statics/js/entry.js'), 'export const greeting = "hi"\n')
    const outputs = ['public/js/module.js', 'public/js/nested/common.js'].map(file => path.join(appDir, file))
    const build = () => captureInit({
      ...appConfig,
      logging: { methods: { http: false, warn: false, verbose: false } },
      js: {
        sourcePath: 'js',
        bundler: { enable: true, module: 'rollup' },
        bundles: [{ config: { input: path.join(appDir, 'statics/js/entry.js'), output: [{ file: outputs[0], format: 'es' }, { file: outputs[1], format: 'cjs', sourcemap: true }] } }]
      }
    })

    const captured = await build()
    assert.match(fs.readFileSync(outputs[0], 'utf8'), /export \{ greeting \}/, captured)
    assert.match(fs.readFileSync(outputs[1], 'utf8'), /exports\.greeting = greeting/, captured)
    assert.strictEqual(fs.existsSync(outputs[0] + '.map'), false, 'an output that does not say whether to have a source map should go by the mode')
    assert.ok(fs.existsSync(outputs[1] + '.map'), 'one that says to have a source map should have one')

    assert.strictEqual((await build()).includes('writing new JS file'), false, 'nothing changed, so nothing should be built')
    fs.removeSync(outputs[1])
    await build()
    assert.ok(fs.existsSync(outputs[1]))
  })

  describe('supported bundlers', () => {
    const bundlers = [
      {
        module: 'rspack',
        config: () => ({ entry: rooseveltConfig.ref(param => path.join(param.js.sourcePath, 'entry.js')), output: { path: rooseveltConfig.ref(param => path.join(param.publicFolder, 'js')), filename: 'out.js' } })
      },
      {
        module: 'esbuild',
        config: () => ({ entryPoints: [rooseveltConfig.ref(param => path.join(param.js.sourcePath, 'entry.js'))], bundle: true, outfile: rooseveltConfig.ref(param => path.join(param.publicFolder, 'js/out.js')) })
      },
      {
        module: 'rollup',
        config: () => ({ input: rooseveltConfig.ref(param => path.join(param.js.sourcePath, 'entry.js')), output: { file: rooseveltConfig.ref(param => path.join(param.publicFolder, 'js/out.js')), format: 'iife' } })
      }
    ]

    for (const bundler of bundlers) {
      describe(bundler.module, () => {
        function writeSources () {
          fs.outputFileSync(path.join(appDir, 'statics/js/helper.js'), 'export const helper = () => "hi"\n')
          fs.outputFileSync(path.join(appDir, 'statics/js/entry.js'), 'import { helper } from "./helper.js"\nconsole.log(helper())\n')
        }

        function config () {
          return {
            ...appConfig,
            js: {
              sourcePath: 'js',
              bundler: { enable: true, module: bundler.module },
              bundles: [{ config: bundler.config() }]
            }
          }
        }

        it('should write a bundle', async () => {
          writeSources()

          await roosevelt(config()).initServer()

          const output = path.join(appDir, 'public/js/out.js')
          assert.ok(fs.existsSync(output), `${bundler.module} did not write a bundle`)
          assert.ok(fs.readFileSync(output, 'utf8').includes('hi'), 'the bundle should contain the code it was pointed at')
        })

        it('should skip the rebuild when nothing changed, and rebuild when a source it read changes', async () => {
          writeSources()

          await roosevelt(config()).initServer()
          const output = path.join(appDir, 'public/js/out.js')
          const first = fs.statSync(output).mtimeMs

          await roosevelt(config()).initServer()
          assert.strictEqual(fs.statSync(output).mtimeMs, first, 'nothing changed, so the bundle should not have been rewritten')

          fs.outputFileSync(path.join(appDir, 'statics/js/helper.js'), 'export const helper = () => "changed"\n')
          await roosevelt(config()).initServer()

          assert.ok(fs.readFileSync(output, 'utf8').includes('changed'), 'editing an imported file should have triggered a rebuild')
        })
      })
    }
  })

  it('should skip a rebuild when nothing changed in an esbuild config that sets absWorkingDir', async () => {
    const config = {
      ...appConfig,
      js: {
        sourcePath: 'js',
        bundler: { enable: true, module: 'esbuild' },
        bundles: [{ config: { absWorkingDir: appDir, entryPoints: ['statics/js/a.js'], outfile: 'public/js/out.js' } }]
      }
    }
    const output = path.join(appDir, 'public/js/out.js')

    await roosevelt(config).initServer()
    const { mtimeMs } = fs.statSync(output)
    await roosevelt(config).initServer()
    assert.strictEqual(fs.statSync(output).mtimeMs, mtimeMs)
  })

  describe('bundling error handling', () => {
    function explodingConfig (verbose) {
      return {
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        js: {
          sourcePath: 'js',
          verbose,
          bundler: { enable: true },
          bundles: [{ config: {} }],
          customBundlerFunction: () => { throw new Error('bundling exploded') }
        }
      }
    }

    // only the verbose error has one
    const stackTrace = /\n\s+at /

    it('should log a terse error when verbose is off', async () => {
      const captured = await captureInit(explodingConfig(false))

      assert.ok(captured.includes('JS bundling error: bundling exploded'), `expected a terse error, got: ${JSON.stringify(captured.slice(0, 300))}`)
      assert.ok(!stackTrace.test(captured), `expected no stack trace from a terse error, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })

    it('should log a verbose error when verbose is on', async () => {
      const captured = await captureInit(explodingConfig(true))

      assert.ok(captured.includes('Error: bundling exploded') && stackTrace.test(captured), `expected the whole error with its stack trace, got: ${JSON.stringify(captured.slice(0, 300))}`)
      assert.ok(!captured.includes('JS bundling error: bundling exploded'), `expected the verbose error rather than the terse one, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })

    it('should write an error file with the real error to the app directory when verbose is set to file', async () => {
      const errorFile = path.join(appDir, 'jsBundlerError.txt')
      const strayFile = path.join(process.cwd(), 'jsBundlerError.txt')
      const strayExisted = fs.existsSync(strayFile)

      await captureInit(explodingConfig('file'))

      assert.ok(fs.existsSync(errorFile), 'jsBundlerError.txt should have been written to the app directory')
      const contents = fs.readFileSync(errorFile, 'utf8')
      assert.ok(contents.includes('bundling exploded'), `the error file should say what went wrong, got: ${JSON.stringify(contents)}`)
      assert.ok(stackTrace.test(contents), 'the error file should include the stack trace')
      if (!strayExisted) assert.strictEqual(fs.existsSync(strayFile), false, 'jsBundlerError.txt should not have been written to the working directory')
    })

    it('should write the errors webpack reports to the error file', async () => {
      await captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
        js: {
          sourcePath: 'js',
          verbose: 'file',
          bundler: { enable: true, module: 'webpack' },
          bundles: [{ config: { mode: 'production', entry: rooseveltConfig.ref(param => path.join(param.js.sourcePath, 'doesNotExist.js')), output: { path: rooseveltConfig.ref(param => path.join(param.publicFolder, 'js')), filename: 'out.js' } } }]
        }
      })

      const contents = fs.readFileSync(path.join(appDir, 'jsBundlerError.txt'), 'utf8')
      assert.ok(contents.includes('doesNotExist.js'), `the error file should contain webpack's error, got: ${JSON.stringify(contents)}`)
    })
  })

  describe('webpack configs', () => {
    const quietConfig = bundles => ({
      ...appConfig,
      js: {
        sourcePath: 'js',
        bundler: { enable: true, module: 'webpack' },
        bundles
      }
    })

    it('should build an array of webpack configs', async () => {
      fs.writeFileSync(path.join(appDir, 'statics/js/b.js'), 'module.exports = 2\n')
      await roosevelt(quietConfig([{
        config: [
          { mode: 'production', entry: rooseveltConfig.ref(param => path.join(param.js.sourcePath, 'a.js')), output: { path: rooseveltConfig.ref(param => path.join(param.publicFolder, 'js')), filename: 'first.js' } },
          { mode: 'production', entry: rooseveltConfig.ref(param => path.join(param.js.sourcePath, 'b.js')), output: { path: rooseveltConfig.ref(param => path.join(param.publicFolder, 'js')), filename: 'second.js' } }
        ]
      }])).initServer()

      assert.ok(fs.existsSync(path.join(appDir, 'public/js/first.js')), 'the first config was not built')
      assert.ok(fs.existsSync(path.join(appDir, 'public/js/second.js')), 'the second config was not built')

      const cache = fs.readJsonSync(path.join(appDir, '.build/buildCache.json'))
      const outputs = Object.keys(cache.artifacts['js:bundle:0'].outputs)
      assert.ok(outputs.includes(path.join(appDir, 'public/js/first.js')) && outputs.includes(path.join(appDir, 'public/js/second.js')), `both bundles should be recorded, got: ${outputs}`)
    })

    it('should build a webpack config that does not set an output path', async () => {
      // webpack minifies in worker processes, which would look for the test setup file in the working directory that this test changes
      fs.writeFileSync(path.join(appDir, 'webpack.config.js'), "module.exports = { mode: 'production', optimization: { minimize: false }, context: __dirname, entry: './statics/js/a.js', output: { filename: 'noPath.js' } }\n")

      // the default output path is the dist folder of the working directory
      const cwd = process.cwd()
      process.chdir(appDir)
      let captured
      try {
        captured = await captureInit({ ...quietConfig([{ config: 'webpack.config.js' }]), logging: { methods: { http: false, info: false, warn: false, verbose: false } } })
      } finally {
        process.chdir(cwd)
      }

      assert.ok(fs.existsSync(path.join(appDir, 'dist/noPath.js')), 'the bundle was not written to webpack\'s default output path')
      assert.ok(!captured.includes('JS bundling error'), `the build should not have failed, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })

    it('should rebuild when a file the config file requires changes', async () => {
      fs.writeFileSync(path.join(appDir, 'webpack.common.js'), "module.exports = { filename: 'common.js' }\n")
      fs.writeFileSync(path.join(appDir, 'webpack.config.js'), "const path = require('path')\nconst common = require('./webpack.common.js')\nmodule.exports = { mode: 'production', context: __dirname, entry: './statics/js/a.js', output: { path: path.join(__dirname, 'public/js'), filename: common.filename } }\n")

      // the path to a config file can be absolute
      const bundles = [{ config: path.join(appDir, 'webpack.config.js') }]
      await roosevelt(quietConfig(bundles)).initServer()
      assert.ok(fs.existsSync(path.join(appDir, 'public/js/common.js')), 'the bundle was not built from the shared config')

      fs.writeFileSync(path.join(appDir, 'webpack.common.js'), "module.exports = { filename: 'edited.js' }\n")
      await roosevelt(quietConfig(bundles)).initServer()
      assert.ok(fs.existsSync(path.join(appDir, 'public/js/edited.js')), 'editing the shared config should have rebuilt the bundle from its new contents')
    })
  })

  describe('source map warning', () => {
    it('should warn when the public folder has map files in production mode', async () => {
      fs.outputFileSync(path.join(appDir, 'public/js/bundle.js.map'), '{}')

      const captured = await captureInit({
        ...appConfig,
        mode: 'production',
        prodSourceMaps: false,
        logging: { methods: { http: false, info: false, verbose: false } },
        js: { sourcePath: 'js', bundler: { enable: false } }
      })

      assert.ok(captured.includes('source map'), `expected a source map warning, got: ${JSON.stringify(captured.slice(0, 400))}`)
    })

    it('should not warn about map files when prodSourceMaps is enabled', async () => {
      fs.outputFileSync(path.join(appDir, 'public/js/bundle.js.map'), '{}')

      const captured = await captureInit({
        ...appConfig,
        mode: 'production',
        prodSourceMaps: true,
        logging: { methods: { http: false, info: false, verbose: false } },
        js: { sourcePath: 'js', bundler: { enable: false } }
      })

      assert.strictEqual(captured.includes('source map (`.map`) files'), false)
    })
  })
})
