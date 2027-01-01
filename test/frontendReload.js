const { describe, it, after } = require('node:test')

const path = require('path')
const assert = require('assert')
const { once } = require('events')
const { setTimeout } = require('timers/promises')
const { gzipSync } = require('zlib')
const fs = require('./util/fs')
const request = require('supertest')
const roosevelt = require('../roosevelt')
const { connect, openPage } = require('./util/liveReload')
const { eventually } = require('./util/watching')

describe('frontend reload', () => {
  const appDir = path.join(__dirname, 'app/frontendReload')
  const origin = 'http://localhost:30109'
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
      await test(app.expressApp, app)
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

  it('should keep the bytes of pages that are not UTF-8', async () => {
    await withRoosevelt({
      ...config,
      onServerInit: app => app.get('router').get('/latin1', (req, res) => res.type('text/html; charset=latin1').send(Buffer.from('<html><body>olé</body></html>', 'latin1')))
    }, async app => {
      const res = await request(app).get('/latin1').responseType('blob') // makes res.body a buffer
      const html = res.body.toString('latin1')
      assert.ok(html.startsWith(`<html><body>olé${reloadScript}`), html)
      assert.ok(html.endsWith('</body></html>'), html)
    })
  })

  it('should leave pages that a route has compressed alone', async () => {
    const html = '<html><body>hi</body></html>'
    await withRoosevelt({
      ...config,
      onServerInit: app => app.get('router').get('/compressed', (req, res) => res.type('html').set('Content-Encoding', 'gzip').send(gzipSync(html, { level: 0 }))) // level 0 leaves the </body> readable in the compressed page
    }, async app => {
      const res = await request(app).get('/compressed')
      assert.strictEqual(res.text, html)
    })
  })

  it('should add the script to the error page of the HTML validator, so that it reloads once the page is fixed', async () => {
    await withRoosevelt({
      ...config,
      htmlValidator: { enable: true },
      onServerInit: app => app.get('router').get('/invalid', (req, res) => res.send('<html><body><p>hi</body></html>'))
    }, async app => {
      const res = await request(app).get('/invalid')
      assert.strictEqual(res.status, 500)
      assert.ok(res.text.includes('HTML did not pass validator'))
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
      let { socket, answer } = await connect(origin)
      socket.on('data', chunk => { answer += chunk })
      await setTimeout(100) // for a second answer to arrive in
      socket.destroy()

      assert.strictEqual(answer.match(/101 Switching Protocols/g).length, 1)
      assert.strictEqual(app.expressApp.get('httpServer').listenerCount('close'), listeners)
    } finally {
      await app.stopServer({ persistProcess: true })
    }
  })

  it('should reload the page when the app is stopped and started again', async () => {
    await withRoosevelt(config, async (expressApp, app) => {
      const page = await openPage(`${origin}/included`)
      try {
        await app.stopServer({ persistProcess: true })
        await app.startServer()
        assert.ok(await eventually(() => page.reloads === 1), `expected the page to reload once, but it did ${page.reloads} times`)
      } finally {
        page.close()
      }
    })
  })

  it('should keep running when a browser resets its reload connection, such as when a tab crashes', async () => {
    let crash
    const onCrash = err => { crash = err }
    process.on('uncaughtException', onCrash) // the test runner stops these from ending the process, and cannot tell which test one came from
    try {
      await withRoosevelt(config, async app => {
        const accepted = once(app.get('httpServer'), 'connection')
        const { socket } = await connect(origin)
        const [connection] = await accepted
        const closed = new Promise(resolve => connection.on('close', resolve)) // events.once would handle the connection's error itself
        socket.resetAndDestroy()
        await closed

        assert.ifError(crash)
        const res = await request(origin).get('/included')
        assert.strictEqual(res.status, 200)
      })
    } finally {
      process.off('uncaughtException', onCrash)
    }
  })

  it('should respond normally to a request to upgrade to something other than a websocket, such as one from curl --http2', async () => {
    await withRoosevelt(config, async () => {
      const res = await request(origin).get('/included').set({ Connection: 'Upgrade, HTTP2-Settings', Upgrade: 'h2c', 'HTTP2-Settings': 'AAMAAABkAAQAoAAAAAIAAAAA' }).timeout(5000)
      assert.strictEqual(res.status, 200)
      assert.ok(res.text.includes(reloadScript))
    })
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
