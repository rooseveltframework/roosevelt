const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const path = require('path')
const { ref } = require('../config')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')

describe('webpack', () => {
  const appDir = path.join(__dirname, 'app/webpack')

  // makes a webpack config that bundles a file from the app's js folder
  const bundle = (entry, filename, config) => ({
    entry: ref(params => path.join(params.js.sourcePath, entry)),
    output: { path: ref(params => path.join(params.publicFolder, 'js')), filename },
    ...config
  })

  // builds an app with the given bundles, and returns the names of the files that were made
  async function build (mode, bundles) {
    await roosevelt({
      appDir,
      mode,
      logging: { methods: { info: false, warn: false, error: false } },
      csrfProtection: false,
      expressSession: false,
      htmlValidator: { enable: false },
      makeBuildArtifacts: true,
      js: { sourcePath: 'js', bundler: { enable: true, module: 'webpack' }, bundles }
    }).initServer()
    return fs.readdirSync(path.join(appDir, 'public/js')).sort()
  }

  beforeEach(() => {
    fs.outputFileSync(path.join(appDir, 'statics/js/a.js'), "const x = 7\nconst y = require('./b')\nconst z = require('./c')\nx + y + z\n")
    fs.outputFileSync(path.join(appDir, 'statics/js/b.js'), 'module.exports = 10\n')
    fs.outputFileSync(path.join(appDir, 'statics/js/c.js'), 'module.exports = 8\n')
    fs.outputFileSync(path.join(appDir, 'statics/js/d.js'), "console.log('hello world')\n")
    fs.outputFileSync(path.join(appDir, 'statics/js/e.js'), 'function aLongName (argument) {\n  return argument + 1\n}\nconsole.log(aLongName(1))\n')
    fs.outputFileSync(path.join(appDir, 'config.js'), `
      const path = require('path')

      module.exports = {
        mode: 'production',
        context: __dirname,
        entry: './statics/js/d.js',
        output: {
          path: path.join(__dirname, 'public/js'),
          filename: 'configBundle.js'
        }
      }
    `)
  })

  afterEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should only build the bundles for the mode the app is in, with source maps in development mode', async () => {
    const bundles = () => [
      { env: 'production', config: bundle('a.js', 'prod.js', { mode: 'production' }) },
      { env: 'development', config: bundle('a.js', 'dev.js') }
    ]

    assert.deepStrictEqual(await build('production', bundles()), ['prod.js'])
    fs.removeSync(path.join(appDir, 'public'))
    assert.deepStrictEqual(await build('development', bundles()), ['dev.js', 'dev.js.map'])
  })

  it('should build a bundle with no env in every mode', async () => {
    const bundles = () => [{ config: bundle('a.js', 'any.js', { mode: 'production' }) }]

    assert.deepStrictEqual(await build('production', bundles()), ['any.js'])
    fs.removeSync(path.join(appDir, 'public'))
    assert.deepStrictEqual(await build('development', bundles()), ['any.js', 'any.js.map'])
  })

  it('should minify the bundle in production mode', async () => {
    assert.deepStrictEqual(await build('production', [{ config: bundle('e.js', 'minified.js') }]), ['minified.js'], 'webpack should not write a license file beside the bundle')
    assert.strictEqual(fs.readFileSync(path.join(appDir, 'public/js/minified.js'), 'utf8').includes('aLongName'), false)
  })

  it('should not minify the bundle in development mode', async () => {
    await build('development', [{ config: bundle('e.js', 'readable.js') }])
    assert.ok(fs.readFileSync(path.join(appDir, 'public/js/readable.js'), 'utf8').includes('aLongName'))
  })

  it('should bundle from a mix of config objects and files', async () => {
    assert.deepStrictEqual(await build('development', [{ config: 'config.js' }, { config: bundle('a.js', 'any.js', { mode: 'production' }) }]), ['any.js', 'any.js.map', 'configBundle.js', 'configBundle.js.map'])
  })
})
