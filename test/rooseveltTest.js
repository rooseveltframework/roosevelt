const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const net = require('net')
const path = require('path')
const { execFile } = require('child_process')
const { once } = require('events')
const { setTimeout } = require('timers/promises')
const { pathToFileURL } = require('url')
const { promisify } = require('util')
const captureLogs = require('./util/captureLogs')
const closeServers = require('./util/closeServers')
const fs = require('./util/fs')
const httpRequest = require('./util/httpRequest')
const roosevelt = require('../roosevelt')

describe('roosevelt.js', () => {
  const appDir = path.join(__dirname, 'app/rooseveltTest')
  const port = 30121
  const url = `http://localhost:${port}`
  const httpsServer = { enable: true, port: 30005, autoCert: false, options: { cert: null } } // it does not need a certificate to listen
  let app

  function makeApp (options) {
    app = roosevelt({
      appDir,
      logging: { methods: { http: false } },
      expressSession: false,
      http: { port },
      ...options
    })
    return app
  }

  // starts an app and requests a route of it that takes a second to respond. returns { response }, the promise of the response, once the app has the request
  async function startWithOpenRequest (options) {
    fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    let received
    const isReceived = new Promise(resolve => { received = resolve })
    await makeApp({
      onBeforeControllers: app => {
        app.use((req, res, next) => {
          received()
          next()
        })
      },
      ...options
    }).startServer()
    const response = httpRequest(`${url}/longWait`).then(({ status, data }) => `${status} ${data}`, err => err.code)
    await isReceived
    return { response }
  }

  // tries to connect to the app, and returns the error code, or undefined if it connected
  const connect = async () => {
    const socket = net.connect(port, '127.0.0.1')
    try {
      await once(socket, 'connect')
    } catch (err) {
      return err.code
    } finally {
      socket.destroy()
    }
  }

  beforeEach(() => {
    captureLogs.start()
  })

  afterEach(async () => {
    await closeServers(app?.expressApp)
    app = undefined
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should set params correctly after initServer is called', async () => {
    await makeApp({ http: undefined }).initServer()

    const params = app.expressApp.get('params')
    assert.strictEqual(params.http.port, 11637)
    assert.strictEqual(params.https.port, 11437)
    assert.strictEqual(params.viewEngine, 'none')
    assert.strictEqual(params.favicon, 'none')
  })

  it('should not leave kill signal listeners behind after its servers close', async () => {
    const listeners = () => ['SIGTERM', 'SIGINT'].map(signal => process.listenerCount(signal))
    const before = listeners()

    await makeApp().startServer()
    assert.deepStrictEqual(listeners(), before.map(count => count + 1), 'a running app should be listening for both')
    await app.stopServer({ persistProcess: true })
    assert.deepStrictEqual(listeners(), before)

    // the app can close the server without stopServer
    await app.startServer()
    await new Promise(resolve => app.expressApp.get('httpServer').close(resolve))
    assert.deepStrictEqual(listeners(), before)
  })

  it('should only initialize the app once however many times initServer and startServer are called', async () => {
    let count = 0
    makeApp({ onServerInit: () => { count++ } })
    await app.initServer()
    await app.initServer()
    await app.startServer()

    assert.strictEqual(count, 1)
  })

  it('should not start the app before it is initialized when initServer was called without waiting for it', async () => {
    let isInitialized = false
    makeApp({
      onServerInit: async () => {
        await setTimeout(50)
        isInitialized = true
      },
      onServerStart: () => assert.ok(isInitialized)
    })
    app.initServer()
    await app.startServer()

    assert.ok(isInitialized)
  })

  it('should listen on 127.0.0.1 and say so when localhostOnly is on', async () => {
    await makeApp({ localhostOnly: true, https: httpsServer }).startServer()

    const logs = captureLogs.peek()
    assert.ok(logs.includes('Roosevelt Express will only respond to requests coming from localhost'))
    assert.ok(logs.includes('Roosevelt Express HTTPS server listening on port'))
    for (const name of ['httpServer', 'httpsServer']) assert.strictEqual(app.expressApp.get(name).address().address, '127.0.0.1')
  })

  it('should log an error when another process is using its port, and be able to start once the port is free', async () => {
    fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    const blocker = net.createServer().listen(port)
    await once(blocker, 'listening')
    try {
      await assert.rejects(makeApp().startServer(), /EADDRINUSE/)
    } finally {
      await new Promise(resolve => blocker.close(resolve))
    }
    assert.ok(captureLogs.peek().includes(`Another process is using port ${port}`))

    await app.startServer()
    assert.strictEqual((await httpRequest(`${url}/HTMLTest`)).status, 200)
  })

  it('should not report an error a server raises after it started listening as another process using its port', async () => {
    await makeApp().startServer()
    app.expressApp.get('httpServer').emit('error', Object.assign(new Error('something else went wrong with the server'), { code: 'ESOMETHINGELSE' }))

    const logs = captureLogs.peek()
    assert.ok(logs.includes('something else went wrong with the server'))
    assert.ok(!logs.includes('Another process is using port'))
  })

  it('should reject every later attempt to start an app that failed to initialize with the same error', async () => {
    let attempts = 0
    const failure = new Error('the database is not up yet')
    makeApp({
      onBeforeMiddleware: () => {
        attempts++
        throw failure
      }
    })

    for (const method of ['startServer', 'startServer', 'initServer']) await assert.rejects(app[method](), err => err === failure, method)
    assert.strictEqual(attempts, 1)
    assert.strictEqual(await connect(), 'ECONNREFUSED')
  })

  it('should reject startServer\'s promise when onServerStart throws', async () => {
    const unhandled = []
    const onUnhandled = reason => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      await assert.rejects(makeApp({ onServerStart: () => { throw new Error('onServerStart failed') } }).startServer(), /onServerStart failed/)
      await setTimeout(0)
      assert.deepStrictEqual(unhandled, [])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('should reject with a clear error when the HTTPS cert is empty or missing', async () => {
    for (const options of [{ cert: 'not a certificate', key: 'not a key' }, undefined]) {
      makeApp({ http: { enable: false }, https: { ...httpsServer, options } })
      await assert.rejects(app.startServer(), /HTTPS cert appears to be empty.*roosevelt-generate-certs/)
    }
  })

  it('should reject with a clear error when the HTTPS options cannot be used for another reason', async () => {
    makeApp({ http: { enable: false }, https: { ...httpsServer, options: { pfx: Buffer.from('not a pfx file') } } })

    await assert.rejects(app.startServer(), err => {
      assert.match(err.message, /Cannot start HTTPS server because the HTTPS options could not be used/)
      assert.ok(err.cause, 'the original error should be kept as the cause')
      return true
    })
  })

  describe('without appDir', () => {
    // runs an app that prints its appDir param
    async function appDirOf (file, source, cwd = appDir) {
      fs.outputFileSync(path.join(appDir, file), source)
      const { stdout } = await promisify(execFile)(process.execPath, [path.join(appDir, file)], { cwd })
      return stdout.trim()
    }
    const location = path.join(__dirname, '../roosevelt.js')
    const run = "({ makeBuildArtifacts: false, logging: { methods: { http: false, info: false, warn: false, error: false } } })\nconsole.log(app.expressApp.get('params').appDir)\n"

    it('should use the folder of the file that required roosevelt', async () => {
      fs.outputFileSync(path.join(appDir, 'nested/loader.js'), `const app = require(${JSON.stringify(location)})${run}`)

      assert.strictEqual(await appDirOf('app.js', "require('./nested/loader')\n"), path.join(fs.realpathSync(appDir), 'nested'))
    })

    it('should use the folder of the file the app was started with when roosevelt was imported', async () => {
      const source = `import roosevelt from ${JSON.stringify(pathToFileURL(location))}\nconst app = roosevelt${run}`

      assert.strictEqual(await appDirOf('app.mjs', source), fs.realpathSync(appDir))
      assert.strictEqual(await appDirOf('app.mjs', source, __dirname), fs.realpathSync(appDir), 'where it was started from should make no difference')
    })
  })

  describe('stopping', () => {
    for (const servers of ['the http server', 'both servers']) {
      it(`should finish an open request, but refuse new connections, when it is stopped with ${servers} on`, async () => {
        const { response } = await startWithOpenRequest({ https: { ...httpsServer, enable: servers === 'both servers' } })
        const { exit } = process
        let hasExited = false
        process.exit = () => { hasExited = true }
        try {
          const stopping = app.stopServer()
          assert.strictEqual(await connect(), 'ECONNREFUSED')
          await stopping
        } finally {
          process.exit = exit
        }

        assert.strictEqual(await response, '200 longWait done')
        assert.strictEqual(hasExited, true, 'the process should be told to exit')
        assert.ok(captureLogs.peek().includes('Roosevelt Express successfully closed all connections and shut down gracefully'))
      })

      it(`should cut off an open request once shutdownTimeout runs out with ${servers} on`, async () => {
        const { response } = await startWithOpenRequest({ shutdownTimeout: 300, https: { ...httpsServer, enable: servers === 'both servers' } })
        app.expressApp.set('expressSessionStore', { close: () => app.expressApp.set('sessionStoreClosed', true) })
        await app.stopServer({ persistProcess: true })

        assert.notStrictEqual(await response, '200 longWait done')
        assert.ok(captureLogs.peek().includes('Roosevelt Express could not close all connections in time; forcefully shutting down'))
        assert.strictEqual(app.expressApp.get('roosevelt:state'), null)
        assert.strictEqual(app.expressApp.get('staticsWatchers'), null)
        assert.strictEqual(app.expressApp.get('sessionStoreClosed'), true)
        assert.strictEqual(app.expressApp.get('httpServer').listening, false)
      })
    }

    it('should settle the promise stopServer returns when it has to wait for an idle connection to close', async () => {
      await makeApp().startServer()
      const socket = net.connect(port, 'localhost')
      await once(app.expressApp.get('httpServer'), 'connection')

      const stopping = app.stopServer({ persistProcess: true })
      await setTimeout(100)
      socket.destroy()
      assert.strictEqual(await Promise.race([stopping, setTimeout(5000, 'still pending', { ref: false })]), undefined)
    })

    it('should wait on a shutdown that is already under way', async () => {
      let exits = 0
      await makeApp({ onAppExit: () => { exits++ } }).startServer()

      const first = app.stopServer({ persistProcess: true })
      assert.strictEqual(app.stopServer({ persistProcess: true }), first)
      await first
      assert.strictEqual(exits, 1)
      assert.strictEqual(app.expressApp.get('roosevelt:state'), null)
    })

    it('should wait for an asynchronous onAppExit to finish', async () => {
      let isFinished = false
      await makeApp({
        onAppExit: async () => {
          await setTimeout(200)
          isFinished = true
        }
      }).startServer()
      await app.stopServer({ persistProcess: true })

      assert.ok(isFinished)
    })

    it('should log an error and finish the shutdown when onAppExit fails', async () => {
      await makeApp({ onAppExit: async () => { throw new Error('onAppExit went wrong') } }).startServer()
      await app.stopServer({ persistProcess: true })

      assert.ok(captureLogs.peek().includes('onAppExit went wrong'))
      assert.strictEqual(app.expressApp.get('httpServer').listening, false)
    })

    it('should stop waiting for onAppExit once shutdownTimeout runs out', async () => {
      await makeApp({ shutdownTimeout: 200, onAppExit: () => new Promise(() => {}) }).startServer()
      await app.stopServer({ persistProcess: true })

      assert.ok(captureLogs.peek().includes('onAppExit event did not finish in time'))
    })
  })
})
