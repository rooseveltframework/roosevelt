const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const http = require('http')
const path = require('path')
const { pipeline } = require('stream')
const captureLogs = require('./util/captureLogs')
const closeServers = require('./util/closeServers')
const closeSessionStores = require('./util/closeSessionStores')
const fs = require('./util/fs')
const httpRequest = require('./util/httpRequest')
const roosevelt = require('../roosevelt')

describe('trusting a proxy', () => {
  const appDir = path.join(__dirname, 'app/trustProxy')
  const context = {}

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.ensureDirSync(appDir)
  })

  afterEach(async () => {
    if (context.proxy) await new Promise(resolve => context.proxy.close(resolve))
    await closeServers(context.app)
    closeSessionStores(context.app)
    context.proxy = null
    context.app = null
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  function params (options = {}) {
    return roosevelt({
      appDir,
      makeBuildArtifacts: false,
      csrfProtection: false,
      logging: { methods: { http: false, info: false, warn: false } },
      ...options
    }).expressApp.get('params')
  }

  // starts an app and a proxy in front of it that sets the headers nginx and apache usually do. returns a function that requests /whoami through the proxy
  async function startAppBehindProxy (options, forwardedProto = 'https') {
    const appPort = 30330
    const proxyPort = 30331

    const rooseveltApp = roosevelt({
      appDir,
      mode: 'production-proxy',
      makeBuildArtifacts: false,
      csrfProtection: false,
      expressSession: false,
      https: { enable: false },
      http: { port: appPort },
      localhostOnly: false,
      logging: { methods: { http: false, info: false, warn: false } },
      ...options,
      onServerInit: app => {
        app.get('router').route('/whoami').get((req, res) => res.json({ ip: req.ip, protocol: req.protocol, secure: req.secure }))
        app.get('router').route('/signin').get((req, res) => { req.session.signedIn = true; res.send('ok') })
      }
    })
    context.app = rooseveltApp.expressApp
    await rooseveltApp.startServer()

    context.proxy = http.createServer((clientReq, clientRes) => {
      const forwarded = clientReq.headers['x-forwarded-for']
      http.request({
        agent: false,
        host: 'localhost',
        port: appPort,
        path: clientReq.url,
        headers: {
          ...clientReq.headers,
          'x-forwarded-for': forwarded ? `${forwarded}, 198.51.100.7` : '198.51.100.7',
          'x-forwarded-proto': forwardedProto
        }
      }, response => {
        clientRes.writeHead(response.statusCode, response.headers)
        pipeline(response, clientRes, () => {})
      }).on('error', err => clientRes.writeHead(502).end(err.message)).end()
    })
    await new Promise(resolve => context.proxy.listen(proxyPort, resolve))

    return async headers => JSON.parse((await httpRequest(`http://localhost:${proxyPort}/whoami`, { headers })).data)
  }

  // does the same with an app that has sessions, and returns a function that gets the session cookie it sets
  async function startAppBehindProxyWithSessions (options = {}, forwardedProto = 'https') {
    await startAppBehindProxy({ expressSession: true, ...options }, forwardedProto)
    return async () => (await httpRequest('http://localhost:30331/signin')).headers['set-cookie']?.[0]
  }

  describe('choosing a default', () => {
    it('should believe a proxy in production-proxy mode, since that mode says one is there', () => {
      assert.strictEqual(params({ mode: 'production-proxy' }).trustProxy, 1)
    })

    it('should not believe a proxy in production mode, where nothing promises one is there', () => {
      assert.strictEqual(params({ mode: 'production' }).trustProxy, false)
    })

    it('should not believe a proxy in development mode', () => {
      assert.strictEqual(params({ mode: 'development', htmlValidator: { enable: false } }).trustProxy, false)
    })

    it('should let the app say how many proxies are in front of it', () => {
      assert.strictEqual(params({ mode: 'production-proxy', trustProxy: 2 }).trustProxy, 2)
    })

    it('should let the app switch it off even in production-proxy mode', () => {
      assert.strictEqual(params({ mode: 'production-proxy', trustProxy: false }).trustProxy, false)
    })

    it('should let the app switch it on in a mode that does not do so by default', () => {
      assert.strictEqual(params({ mode: 'production', trustProxy: 1 }).trustProxy, 1)
    })

    it('should take TRUST_PROXY from the environment, ahead of the config file', () => {
      const was = process.env.TRUST_PROXY
      try {
        process.env.TRUST_PROXY = 'loopback'
        assert.strictEqual(params({ mode: 'production' }).trustProxy, 'loopback')
        process.env.TRUST_PROXY = '2'
        assert.strictEqual(params({ mode: 'production' }).trustProxy, 2)
        process.env.TRUST_PROXY = 'true'
        assert.strictEqual(params({ mode: 'production' }).trustProxy, true)
        process.env.TRUST_PROXY = 'false'
        assert.strictEqual(params({ mode: 'production-proxy' }).trustProxy, false)
      } finally {
        if (was === undefined) delete process.env.TRUST_PROXY
        else process.env.TRUST_PROXY = was
      }
    })
  })

  describe('behind a proxy', () => {
    it('should report the visitor rather than the proxy, and see the request as secure', async () => {
      const ask = await startAppBehindProxy({})

      assert.deepStrictEqual(await ask({}), { ip: '198.51.100.7', protocol: 'https', secure: true })
    })

    it('should ignore an address the visitor made up', async () => {
      const ask = await startAppBehindProxy({})

      const seen = await ask({ 'x-forwarded-for': '1.2.3.4' })

      assert.strictEqual(seen.ip, '198.51.100.7', 'counting back from the connection lands on what the proxy said, not what the visitor claimed')
    })

    it('should report the proxy itself when told not to believe it', async () => {
      const ask = await startAppBehindProxy({ trustProxy: false })

      const seen = await ask({})

      assert.notStrictEqual(seen.ip, '198.51.100.7', 'the app should not be reporting the address the proxy forwarded')
      assert.ok(/^(::1|(::ffff:)?127(\.\d+){3})$/.test(seen.ip), `without trusting the proxy the app only sees the connection it received, got: ${seen.ip}`)
      assert.strictEqual(seen.secure, false, 'and it cannot tell that the visitor used https')
    })
  })

  describe('session cookies', () => {
    it('should mark the session cookie https only, even though the app itself speaks plain http', async () => {
      const ask = await startAppBehindProxyWithSessions()

      const cookie = await ask()

      assert.ok(cookie, 'a session cookie should have been set')
      assert.ok(/;\s*Secure/i.test(cookie), `the cookie should be marked Secure, got: ${cookie}`)
      assert.ok(/;\s*HttpOnly/i.test(cookie), 'and it should stay out of reach of page scripts')
    })

    it('should still sign people in behind a web server that speaks plain http', async () => {
      const ask = await startAppBehindProxyWithSessions({}, 'http')

      const cookie = await ask()

      assert.ok(cookie, 'a session cookie should still be set')
      assert.ok(!/;\s*Secure/i.test(cookie), `and it should not claim to be https only, got: ${cookie}`)
    })

    it('should say so when it hands out a cookie that is not https only', async () => {
      captureLogs.start()
      const ask = await startAppBehindProxyWithSessions({ logging: { methods: { http: false, info: false } } }, 'http')
      await ask()
      const captured = captureLogs.stop()

      assert.ok(captured.includes('not marked HTTPS only'), `roosevelt should warn, got: ${captured.slice(0, 300)}`)
      assert.ok(captured.includes('X-Forwarded-Proto'), 'and should name the header a misconfigured web server is usually missing')
    })

    it('should say so for a session config of the app\'s own, unless it decides for itself whether the cookie is https only', async () => {
      const logging = { methods: { http: false, info: false } }
      captureLogs.start()
      await (await startAppBehindProxyWithSessions({ logging, expressSession: { cookie: { sameSite: 'lax' } } }, 'http'))()
      assert.match(captureLogs.stop(), /not marked HTTPS only/)
    })

    it('should stay quiet when the app says the cookie does not have to be https only', async () => {
      captureLogs.start()
      const ask = await startAppBehindProxyWithSessions({ logging: { methods: { http: false, info: false } }, expressSession: { cookie: { secure: false } } }, 'http')
      const cookie = await ask()
      const captured = captureLogs.stop()

      assert.ok(cookie)
      assert.doesNotMatch(captured, /not marked HTTPS only/)
    })

    it('should stay quiet when the cookie is https only', async () => {
      captureLogs.start()
      const ask = await startAppBehindProxyWithSessions({ logging: { methods: { http: false, info: false } } })
      await ask()
      const captured = captureLogs.stop()

      assert.ok(!captured.includes('not marked HTTPS only'), `nothing is wrong here, got: ${captured.slice(0, 300)}`)
    })

    it('should not mark the cookie https only when the proxy is not trusted, since it cannot tell the visitor used https', async () => {
      const ask = await startAppBehindProxyWithSessions({ trustProxy: false })

      const cookie = await ask()

      assert.ok(cookie, 'a session cookie should still be set rather than silently withheld')
      assert.ok(!/;\s*Secure/i.test(cookie), `express cannot tell the visitor used https, got: ${cookie}`)
    })
  })
})
