const { describe, it, after, beforeEach } = require('node:test')
const captureLogs = require('./util/captureLogs')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const roosevelt = require('../roosevelt')

describe('controllers bundler', () => {
  const appDir = path.join(__dirname, 'app/controllersBundler')
  const controllersDir = path.join(appDir, 'mvc/controllers')

  const appConfig = {
    appDir,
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

  const plainController = `module.exports = (router, app) => {
  router.get('/plain', (req, res) => res.send('plain'))
}
`

  // writes a controller, with a comment on its first line if there is one
  function writeController (name, decorator) {
    const file = path.join(controllersDir, name)
    fs.ensureDirSync(path.dirname(file))
    fs.writeFileSync(file, decorator ? `${decorator}\n${plainController}` : plainController)
  }

  // reads a bundle, or returns null if there is none
  function readBundle (bundleName) {
    const file = path.join(appDir, '.build/js', bundleName)
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.ensureDirSync(controllersDir)
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should not generate a bundle when the feature is disabled', async () => {
    writeController('a.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: false, exposeAll: true } }).initServer()

    assert.strictEqual(readBundle('controllers.js'), null)
  })

  it('should name the bundle after controllers rather than views when nothing says otherwise', () => {
    const params = roosevelt({ ...appConfig, makeBuildArtifacts: false }).expressApp.get('params')

    assert.strictEqual(params.clientControllers.defaultBundle, 'controllers.js')
    assert.notStrictEqual(params.clientControllers.defaultBundle, params.clientViews.defaultBundle, 'the two bundlers should not default to the same filename')
  })

  it('should not generate a bundle when makeBuildArtifacts is false', async () => {
    writeController('a.js')

    await roosevelt({ ...appConfig, makeBuildArtifacts: false, clientControllers: { enable: true, exposeAll: true, defaultBundle: 'controllers.js' } }).initServer()

    assert.strictEqual(readBundle('controllers.js'), null)
  })

  it('should not add the allowlist comments to the allowlist param, so building again does not add them twice', async () => {
    writeController('a.js')
    writeController('b.js', '// roosevelt-allowlist chosen.js')

    const app = roosevelt({ ...appConfig, incrementalBuilds: false, clientControllers: { enable: true, allowlist: { 'chosen.js': ['a.js'] } } })
    await app.initServer()

    // rebuild it without the comment
    writeController('b.js')
    await require('../lib/controllersBundler')(app.expressApp)
    await require('../lib/controllersBundler')(app.expressApp)

    assert.deepStrictEqual(app.expressApp.get('params').clientControllers.allowlist, { 'chosen.js': ['a.js'] }, 'expected the allowlist param to be left as the app set it')
    const bundle = readBundle('chosen.js')
    assert.ok(bundle.includes("require('a.js')"), `got: ${bundle}`)
    assert.ok(!bundle.includes("require('b.js')"), `expected a controller whose comment was removed to drop out of the bundle, got: ${bundle}`)
  })

  it('should add an allowlist comment to a bundle the allowlist param gives as a single glob', async () => {
    writeController('a.js')
    writeController('b.js', '// roosevelt-allowlist chosen.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, allowlist: { 'chosen.js': 'a.js' } } }).initServer()

    const bundle = readBundle('chosen.js')
    assert.ok(bundle && bundle.includes("require('a.js')") && bundle.includes("require('b.js')"), `got: ${bundle}`)
  })

  it('should bundle every controller when exposeAll is enabled', async () => {
    writeController('a.js')
    writeController('b.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, exposeAll: true, defaultBundle: 'controllers.js' } }).initServer()

    const bundle = readBundle('controllers.js')
    assert.ok(bundle.includes('a.js'), 'a.js should be in the bundle')
    assert.ok(bundle.includes('b.js'), 'b.js should be in the bundle')
  })

  it('should bundle controllers in subdirectories', async () => {
    writeController(path.join('nested', 'deep.js'))

    await roosevelt({ ...appConfig, clientControllers: { enable: true, exposeAll: true, defaultBundle: 'controllers.js' } }).initServer()

    assert.ok(readBundle('controllers.js').includes('deep.js'))
  })

  it('should omit controllers named in the blocklist param', async () => {
    writeController('a.js')
    writeController('secret.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, exposeAll: true, defaultBundle: 'controllers.js', blocklist: ['secret.js'] } }).initServer()

    const bundle = readBundle('controllers.js')
    assert.ok(bundle.includes('a.js'))
    assert.strictEqual(bundle.includes('secret.js'), false, 'a blocklisted controller should not be bundled')
  })

  it('should omit controllers carrying a roosevelt-blocklist comment', async () => {
    writeController('a.js')
    writeController('secret.js', '// roosevelt-blocklist')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, exposeAll: true, defaultBundle: 'controllers.js' } }).initServer()

    const bundle = readBundle('controllers.js')
    assert.ok(bundle.includes('a.js'))
    assert.strictEqual(bundle.includes('secret.js'), false, 'a controller decorated as blocklisted should not be bundled')
  })

  it('should bundle controllers into the bundle named by their roosevelt-allowlist comment', async () => {
    writeController('a.js', '// roosevelt-allowlist mine.js')
    writeController('b.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, defaultBundle: 'controllers.js' } }).initServer()

    const bundle = readBundle('mine.js')
    assert.ok(bundle, 'the bundle named in the decorator should have been written')
    assert.ok(bundle.includes('a.js'), 'the decorated controller should be in its named bundle')
    assert.strictEqual(bundle.includes('b.js'), false, 'an undecorated controller should not be in it')
  })

  it('should add several decorated controllers to the same named bundle', async () => {
    writeController('a.js', '// roosevelt-allowlist shared.js')
    writeController('b.js', '// roosevelt-allowlist shared.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, defaultBundle: 'controllers.js' } }).initServer()

    const bundle = readBundle('shared.js')
    assert.ok(bundle.includes('a.js'))
    assert.ok(bundle.includes('b.js'))
  })

  it('should bundle the files named in the allowlist param', async () => {
    writeController('a.js')
    writeController('b.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, allowlist: { 'listed.js': ['a.js'] } } }).initServer()

    const bundle = readBundle('listed.js')
    assert.ok(bundle.includes('a.js'))
    assert.strictEqual(bundle.includes('b.js'), false, 'only the allowlisted controller should be bundled')
  })

  it('should not use exposeAll when an allowlist is supplied', async () => {
    writeController('a.js')
    writeController('b.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, exposeAll: true, defaultBundle: 'controllers.js', allowlist: { 'listed.js': ['a.js'] } } }).initServer()

    assert.ok(readBundle('listed.js'), 'the allowlisted bundle should exist')
    assert.strictEqual(readBundle('controllers.js'), null, 'the exposeAll bundle should not have been generated')
  })

  it('should write a bundle that requires each controller and exports a function', async () => {
    writeController('a.js')

    await roosevelt({ ...appConfig, clientControllers: { enable: true, exposeAll: true, defaultBundle: 'controllers.js' } }).initServer()

    const bundle = readBundle('controllers.js')
    assert.ok(bundle.startsWith('/* Do not edit; generated automatically by Roosevelt */'), 'the bundle should be marked as generated')
    assert.ok(bundle.includes('module.exports = (router, app) => {'), 'the bundle should export a function')
    assert.ok(bundle.includes("require('a.js')(router, app)"), 'the bundle should require each controller')
  })

  it('should log an error when a bundle cannot be built', async () => {
    writeController('a.js')

    // a file cannot be written where there is a folder
    const bundle = path.join(appDir, '.build/js/controllers.js')
    fs.ensureDirSync(bundle)

    captureLogs.start()
    await roosevelt({
      ...appConfig,
      logging: { methods: { http: false, info: false, warn: false, verbose: false } },
      clientControllers: { enable: true, exposeAll: true, defaultBundle: 'controllers.js' }
    }).initServer()
    const captured = captureLogs.stop()

    assert.ok(captured.includes(`Failed to create controller bundle ${bundle}`), `expected a failure to be logged, got: ${captured}`)
  })
})
