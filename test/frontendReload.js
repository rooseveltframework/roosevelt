const { describe, it, after } = require('node:test')

const net = require('net')
const path = require('path')
const assert = require('assert')
const { once } = require('events')
const { setTimeout } = require('timers/promises')
const fs = require('./util/fs')
const request = require('supertest')
const roosevelt = require('../roosevelt')

describe('frontend reload', () => {
  const appDir = path.join(__dirname, 'app/frontendReload')
  const reloadScript = '<script src="/express-browser-reload.js"></script>'
  const config = {
    appDir,
    logging: {
      methods: {
        info: false,
        http: false,
        warn: false,
        error: false
      }
    },
    csrfProtection: false,
    expressSession: false,
    mode: 'development',
    makeBuildArtifacts: false,
    htmlValidator: {
      enable: false
    },
    frontendReload: {
      enable: true
    },
    onServerInit: app => {
      const page = (req, res) => res.send(`<!DOCTYPE html><html lang="en"><head><title>page</title></head><body><p>${req.path}</p></body></html>`)
      const router = app.get('router')
      router.get('/HTMLTest/nested', page)
      router.get('/HTMLTest2', page)
      router.get('/included', page)
    }
  }

  // starts an app, runs a test on it, and stops it
  async function withRoosevelt (config, test) {
    const app = roosevelt({
      http: { port: 30109 },
      ...config
    })
    await app.startServer()
    try {
      await test(app.expressApp)
    } finally {
      await app.stopServer({ persistProcess: true })
    }
  }

  after(async () => {
    fs.removeSync(config.appDir)
  })

  it('should start reload http server in dev mode', async () => {
    await withRoosevelt(config, async app => {
      const res = await request(app).get('/express-browser-reload.js')
      assert.strictEqual(res.status, 200)
    })
  })

  it('should auto inject reload script into rendered html', async () => {
    await withRoosevelt(config, async app => {
      const res = await request(app).get('/included')
      assert.strictEqual(res.status, 200)
      assert.ok(res.text.includes(reloadScript))
    })
  })

  it('should not start reload in prod mode', async () => {
    await withRoosevelt({ ...config, mode: 'production' }, async app => {
      const res = await request(app).get('/express-browser-reload.js')
      assert.strictEqual(res.status, 404)
    })
  })

  it('should exclude multiple glob paths for auto inject reload script into rendered html', async () => {
    await withRoosevelt({
      ...config,
      frontendReload: {
        ...config.frontendReload,
        exceptionRoutes: [
          '/HTMLTest/*',
          '/HTMLTest2'
        ]
      }
    }, async app => {
      const res1 = await request(app).get('/HTMLTest/nested')
      const res2 = await request(app).get('/HTMLTest2?with=query')
      const res3 = await request(app).get('/included')

      assert.strictEqual(res1.status, 200)
      assert.strictEqual(res2.status, 200)
      assert.ok(!res1.text.includes(reloadScript), 'a route matching a glob should be excluded')
      assert.ok(!res2.text.includes(reloadScript), 'a route should be excluded whatever its query string')
      assert.ok(res3.text.includes(reloadScript), 'a route in neither entry should still get the script')
    })
  })

  it('should exclude nothing when exceptionRoutes is not a list', async () => {
    await withRoosevelt({
      ...config,
      frontendReload: {
        ...config.frontendReload,
        exceptionRoutes: null
      }
    }, async app => {
      const res = await request(app).get('/included')
      assert.ok(res.text.includes(reloadScript))
    })
  })

  it('should ask for the reload script under the route prefix, where its route is', async () => {
    await withRoosevelt({
      ...config,
      routePrefix: '/prefix',
      frontendReload: {
        ...config.frontendReload,
        exceptionRoutes: ['/prefix/HTMLTest2']
      }
    }, async app => {
      const page = await request(app).get('/prefix/included')
      assert.strictEqual(page.status, 200)
      assert.ok(page.text.includes('<script src="/prefix/express-browser-reload.js"></script>'), 'the injected script should point at the prefixed route')

      const script = await request(app).get('/prefix/express-browser-reload.js')
      assert.strictEqual(script.status, 200, 'the script should be served where the page asks for it')

      const excluded = await request(app).get('/prefix/HTMLTest2')
      assert.strictEqual(excluded.status, 200)
      assert.ok(!excluded.text.includes('express-browser-reload.js'))
    })
  })

  it('should answer the reload websocket once after the server is stopped and started again', async () => {
    const app = roosevelt({ ...config, http: { port: 30109 } })
    await app.startServer()
    const listeners = app.expressApp.get('httpServer').listenerCount('close')
    await app.stopServer({ persistProcess: true })
    await app.startServer()
    try {
      const socket = net.connect(30109, '127.0.0.1')
      // the client connects its websocket at the route its script was served from, so the handshake goes there too
      socket.write('GET /express-browser-reload.js HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')
      let answer = ''
      socket.on('data', chunk => { answer += chunk })
      // bounded, so a server that never answers fails this test instead of hanging and holding the port from the next one
      const first = await Promise.race([once(socket, 'data'), setTimeout(5000, 'none')])
      if (first === 'none') throw new Error('the reload websocket never answered')
      await setTimeout(100) // for a second answer to arrive in
      socket.destroy()

      assert.strictEqual(answer.match(/101 Switching Protocols/g).length, 1)
      assert.strictEqual(app.expressApp.get('httpServer').listenerCount('close'), listeners)
    } finally {
      await app.stopServer({ persistProcess: true })
    }
  })

  it('should not start reload when disabled', async () => {
    await withRoosevelt({
      ...config,
      frontendReload: {
        enable: false
      }
    }, async app => {
      const res = await request(app).get('/express-browser-reload.js')
      assert.strictEqual(res.status, 404)
    })
  })
})
