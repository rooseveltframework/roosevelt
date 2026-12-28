const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const path = require('path')
const captureLogs = require('./util/captureLogs')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')

describe('method params', () => {
  const appDir = path.join(__dirname, 'app/paramFunctions')
  const params = {
    appDir,
    logging: { methods: { http: false } },
    http: { port: 30113 },
    expressSession: false
  }

  beforeEach(() => {
    captureLogs.start()
  })

  afterEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should fire each event in order', async () => {
    const fired = []
    const events = ['onBeforeMiddleware', 'onBeforeControllers', 'onBeforeStatics', 'onServerInit', 'onServerStart', 'onAppExit']
    const app = roosevelt({ ...params, makeBuildArtifacts: true, ...Object.fromEntries(events.map(event => [event, expressApp => fired.push([event, expressApp])])) })

    await app.startServer()
    await app.stopServer({ persistProcess: true })
    assert.deepStrictEqual(fired.map(([event]) => event), events)
    for (const [event, expressApp] of fired) assert.strictEqual(expressApp, app.expressApp, event)
  })

  it('should log an error if there is a controller that is not coded properly', async () => {
    fs.copySync(path.join(__dirname, './util/errController.js'), path.join(appDir, 'mvc/controllers/errController.js'))
    await roosevelt(params).initServer()

    assert.match(captureLogs.peek(), /Roosevelt Express failed to load controller file: .*errController\.js/)
  })

  it('should log an error naming the custom 404 page passed in when it has a syntax error', async () => {
    const notFound = path.join(appDir, 'mvc/controllers/broken404.js')
    fs.outputFileSync(notFound, 'module.exports = (router) => {\n  router.route(\n')
    await roosevelt({ ...params, errorPages: { notFound: 'broken404.js' } }).initServer()

    const logs = captureLogs.peek()
    assert.ok(logs.includes(`Roosevelt Express failed to load 404 controller file: ${notFound}`), logs)
    assert.match(logs, /Unexpected end of (input|file)/, 'the underlying error should be shown too') // bun says file
    assert.ok(!logs.includes('Roosevelt Express failed to load controller file'), 'it should not be loaded as an ordinary controller as well')
  })
})
