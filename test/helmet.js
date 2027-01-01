const { describe, it, beforeEach, afterEach, after } = require('node:test')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const helmet = require('helmet')
const { cspNonce } = require('../config')
const request = require('supertest')
const captureLogs = require('./util/captureLogs')
const closeSessionStores = require('./util/closeSessionStores')
const roosevelt = require('../roosevelt')

describe('helmet', () => {
  const appDir = path.join(__dirname, 'app/helmet')

  async function makeApp (params) {
    const app = roosevelt({
      appDir,
      mode: 'production',
      makeBuildArtifacts: false,
      csrfProtection: false,
      expressSession: false,
      http: { enable: false },
      https: { enable: false },
      trustProxy: true, // so that the X-Forwarded-Proto header sets the protocol
      logging: { methods: { http: false, info: false, warn: false, error: false } },
      onServerInit: app => app.get('router').get('/', (req, res) => res.send('a page')),
      ...params
    })
    await app.initServer()
    return app.expressApp
  }

  // makes an app and returns the headers of a page of it
  async function headersWith (params, protocol = 'http', host = 'example.com') {
    return (await request(await makeApp(params)).get('/').set({ Host: host, 'X-Forwarded-Proto': protocol }).expect(200)).headers
  }

  // gets each directive of a content security policy with a list of its values
  function directivesOf (headers) {
    const directives = headers['content-security-policy'].split(';').map(directive => directive.trim().split(/\s+/))
    return Object.fromEntries(directives.map(([name, ...values]) => [name, values]))
  }

  // gets the same for helmet's default policy
  function helmetDefaults () {
    return Object.fromEntries(Object.entries(helmet.contentSecurityPolicy.getDefaultDirectives()).map(([name, values]) => [name, [...values]]))
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.ensureDirSync(appDir)
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  describe('the default content security policy', () => {
    it('should be helmet\'s own, other than allowing inline scripts that carry the nonce and forms that lead to other domains', async () => {
      const expected = helmetDefaults()
      delete expected['form-action']

      const directives = directivesOf(await headersWith({}, 'https'))
      const nonce = directives['script-src'].find(value => value.startsWith("'nonce-"))
      assert.ok(nonce, `script-src should allow a nonce, got ${JSON.stringify(directives['script-src'])}`)
      assert.ok(!directives['script-src'].includes("'unsafe-inline'"))
      directives['script-src'] = directives['script-src'].filter(value => value !== nonce)
      assert.deepStrictEqual(directives, expected)
    })

    // see https://github.com/rooseveltframework/roosevelt/issues/964
    it('should have browsers load everything over https only on a page that was itself requested over https', async () => {
      assert.ok('upgrade-insecure-requests' in directivesOf(await headersWith({}, 'https')))
      assert.strictEqual('upgrade-insecure-requests' in directivesOf(await headersWith({}, 'http')), false)
    })

    it('should be there when the app configures some other part of helmet', async () => {
      const headers = await headersWith({ helmet: { xFrameOptions: { action: 'deny' } } })

      assert.strictEqual(headers['x-frame-options'], 'DENY')
      assert.ok(directivesOf(headers)['script-src'].some(value => value.startsWith("'nonce-")), 'script-src should allow a nonce')
      assert.ok(!directivesOf(headers)['script-src'].includes("'unsafe-inline'"))
      assert.strictEqual('upgrade-insecure-requests' in directivesOf(headers), false)
    })
  })

  describe('a content security policy of the app\'s own', () => {
    it('should be sent the way helmet would send it, without the scripts and forms roosevelt allows in the default one', async () => {
      const headers = await headersWith({ helmet: { contentSecurityPolicy: { directives: { 'img-src': ['*'] } } } }, 'https')

      assert.deepStrictEqual(directivesOf(headers), { ...helmetDefaults(), 'img-src': ['*'] })
    })

    // helmet adds the directive to any policy that uses its defaults
    it('should have browsers load everything over https only on a page that was itself requested over https', async () => {
      for (const contentSecurityPolicy of [{ directives: { 'img-src': ['*'] } }, { directives: {} }, {}]) {
        const withIt = directivesOf(await headersWith({ helmet: { contentSecurityPolicy } }, 'https'))
        const withoutIt = directivesOf(await headersWith({ helmet: { contentSecurityPolicy } }, 'http'))

        assert.deepStrictEqual(withIt, { ...withoutIt, 'upgrade-insecure-requests': [] }, JSON.stringify(contentSecurityPolicy))
        assert.strictEqual('upgrade-insecure-requests' in withoutIt, false, JSON.stringify(contentSecurityPolicy))
      }
    })

    it('should have the last word on upgrade-insecure-requests when it mentions it, by either of the names helmet takes', async () => {
      for (const name of ['upgrade-insecure-requests', 'upgradeInsecureRequests']) {
        for (const protocol of ['http', 'https']) {
          const on = await headersWith({ helmet: { contentSecurityPolicy: { directives: { [name]: [] } } } }, protocol)
          const off = await headersWith({ helmet: { contentSecurityPolicy: { directives: { [name]: null } } } }, protocol)

          assert.ok('upgrade-insecure-requests' in directivesOf(on), `${name} over ${protocol}`)
          assert.strictEqual('upgrade-insecure-requests' in directivesOf(off), false, `${name} over ${protocol}`)
        }
      }
    })

    it('should be sent as it is when it does without helmet\'s defaults', async () => {
      for (const protocol of ['http', 'https']) {
        const headers = await headersWith({ helmet: { contentSecurityPolicy: { useDefaults: false, directives: { 'default-src': ["'self'"] } } } }, protocol)

        assert.deepStrictEqual(directivesOf(headers), { 'default-src': ["'self'"] }, protocol)
      }
    })

    it('should be helmet\'s own default one when it is set to true', async () => {
      assert.deepStrictEqual(directivesOf(await headersWith({ helmet: { contentSecurityPolicy: true } })), helmetDefaults())
    })

    it('should not be sent at all when it is set to false', async () => {
      const headers = await headersWith({ helmet: { contentSecurityPolicy: false } })

      assert.strictEqual(headers['content-security-policy'], undefined)
      assert.strictEqual(headers['x-content-type-options'], 'nosniff', 'the other headers should still be sent')
    })
  })

  it('should have browsers only use https for the site, but not for localhost, where other apps can run', async () => {
    const isSent = async (host, helmet) => 'strict-transport-security' in await headersWith({ helmet }, 'https', host)

    for (const host of ['example.com', 'example.com:8443', 'localhost.example.com', 'notlocalhost']) assert.strictEqual(await isSent(host), true, host)
    for (const host of ['localhost', 'localhost:8443', 'Localhost', 'my-app.localhost:8443']) assert.strictEqual(await isSent(host, { strictTransportSecurity: { maxAge: 100 } }), false, host)
  })

  it('should not be used in development mode, or when it is turned off', async () => {
    for (const params of [{ mode: 'development', frontendReload: { enable: false } }, { helmet: false }]) {
      const headers = await headersWith(params)

      assert.strictEqual(headers['content-security-policy'], undefined, JSON.stringify(params))
      assert.strictEqual(headers['x-content-type-options'], undefined, JSON.stringify(params))
    }
  })

  it('should be able to allow only the inline scripts that have the nonce of the response they are in', async () => {
    fs.outputFileSync(path.join(appDir, 'mvc/views/page.html'), '<script nonce="{cspNonce}">start()</script><inline js="inlineScript" nonce="{cspNonce}"></inline><p>{typed}</p>')

    for (const mode of ['production', 'development']) {
      const app = roosevelt({
        appDir,
        mode,
        makeBuildArtifacts: false,
        csrfProtection: false,
        expressSession: false,
        http: { enable: false },
        frontendReload: { enable: false },
        htmlValidator: { enable: false },
        viewEngine: 'html: teddy',
        helmet: { contentSecurityPolicy: { directives: { 'script-src': ["'self'", cspNonce] } } },
        logging: { methods: { http: false, info: false, warn: false } },
        onServerInit: app => app.get('router').get('/', (req, res) => res.render('page', { inlineScript: 'go()', typed: '<script nonce="{cspNonce}">steal()</script>' }))
      })
      await app.initServer()

      const nonces = []
      for (let i = 0; i < 2; i++) {
        const { headers, text } = await request(app.expressApp).get('/').expect(200)
        const [, nonce] = text.match(/^<script nonce="?([\w-]{22})"?>start\(\)<\/script><script nonce="?\1"?>go\(\)<\/script>/) || assert.fail(text)
        if (mode === 'production') assert.deepStrictEqual(directivesOf(headers)['script-src'], ["'self'", `'nonce-${nonce}'`])
        assert.strictEqual(text.split(nonce).length, 3, 'only the two scripts in the template should have it, not what a visitor typed')
        nonces.push(nonce)
      }
      assert.notStrictEqual(nonces[0], nonces[1])
    }
  })

  it('should have browsers keep using a page they already have when only its nonce would be different', async () => {
    fs.outputFileSync(path.join(appDir, 'mvc/views/article.html'), '<script nonce="{cspNonce}">start()</script><p>{text}</p>')
    let text = 'before'
    let imageSite = 'https://a.example.com'
    const app = await makeApp({
      viewEngine: 'html: teddy',
      helmet: { contentSecurityPolicy: { directives: { 'script-src': ["'self'", cspNonce], 'img-src': [() => imageSite] } } },
      onServerInit: app => {
        const router = app.get('router')
        router.get('/', (req, res) => res.render('article', { text }))
        router.get('/own-etag', (req, res) => res.set('ETag', '"version-1"').render('article', { text }))
        router.get('/no-nonce', (req, res) => res.send('a page'))
        router.get('/with-status', (req, res) => res.send(`<script nonce="${res.locals.cspNonce}">start()</script>`, 404)) // only express 4 uses the status
      }
    })
    const get = (url, etag) => request(app).get(url).set(etag ? { 'If-None-Match': etag } : {})
    const hasItsOwnNonce = ({ headers, text }) => assert.deepStrictEqual(directivesOf(headers)['script-src'], ["'self'", `'nonce-${text.match(/^<script nonce="?([\w-]{22})"?>start\(\)/)?.[1]}'`])

    const first = await get('/').expect(200)
    const { headers } = await get('/', first.headers.etag).expect(304)
    assert.strictEqual(headers['content-security-policy'], undefined, 'the page the browser has only works with the policy it came with')
    assert.strictEqual(headers['x-content-type-options'], 'nosniff', 'the other headers should still be sent')

    // it is sent again when anything else in the page or its policy has changed
    text = 'after'
    const changed = await get('/', first.headers.etag).expect(200, /after/)
    hasItsOwnNonce(changed)
    imageSite = 'https://b.example.com'
    hasItsOwnNonce(await get('/', changed.headers.etag).expect(200))

    // the app can give a page an etag of its own
    await get('/own-etag').expect(200).expect('ETag', '"version-1"')
    assert.strictEqual((await get('/own-etag', '"version-1"').expect(304)).headers['content-security-policy'], undefined)

    // a page without a nonce works with any policy, so it gets the current one
    const { etag } = (await get('/no-nonce').expect(200)).headers
    assert.ok('script-src' in directivesOf((await get('/no-nonce', etag).expect(304)).headers))

    process.once('deprecation', () => {}) // keeps express 4 from printing that the status should not be there
    hasItsOwnNonce(await get('/with-status', (await get('/with-status')).headers.etag))

    app.disable('etag')
    assert.strictEqual((await get('/', changed.headers.etag).expect(200)).headers.etag, undefined)
  })

  describe('in an app with sessions', () => {
    const sessions = {
      expressSession: { secret: 'a secret' },
      expressSessionStore: { filename: path.join(appDir, 'sessions.sqlite') }
    }
    let app

    afterEach(() => closeSessionStores(app))

    it('should send its headers with a page that refuses a request too', async () => {
      app = await makeApp({ ...sessions, csrfProtection: { requireTokens: 'whenHeaderMissing' } })
      const refused = [
        await request(app).post('/').set('Sec-Fetch-Site', 'cross-site').expect(403), // from another site
        await request(app).post('/').expect(403), // has no token
        await request(app).post('/').type('json').send('{').expect(400) // cannot be read
      ]

      for (const { headers, text } of refused) {
        assert.ok(directivesOf(headers)['script-src'].includes("'self'"), text)
        assert.strictEqual(headers['x-content-type-options'], 'nosniff', text)
        assert.strictEqual(headers['x-powered-by'], undefined, text)
      }
    })

    it('should let the functions in a policy use the session', async () => {
      app = await makeApp({
        ...sessions,
        helmet: { contentSecurityPolicy: { directives: { 'img-src': [req => req.session.imageSite || "'self'"] } } },
        onServerInit: app => app.get('router').get('/', (req, res) => {
          req.session.imageSite = 'https://images.example.com'
          res.send('a page')
        })
      })
      const visitor = request.agent(app)

      assert.deepStrictEqual(directivesOf((await visitor.get('/').expect(200)).headers)['img-src'], ["'self'"])
      assert.deepStrictEqual(directivesOf((await visitor.get('/').expect(200)).headers)['img-src'], ['https://images.example.com'])
    })
  })

  // helmet 9 refuses some values that helmet 8 accepted
  describe('a config written for helmet 8', () => {
    const configs = [
      {
        name: 'an empty referrer policy',
        config: () => ({ referrerPolicy: { policy: '' } }),
        change: 'Set `helmet.referrerPolicy` to `false`'
      },
      {
        name: 'a list of referrer policies with nothing but an empty one in it',
        config: () => ({ referrerPolicy: { policy: [''] } }),
        change: 'Set `helmet.referrerPolicy` to `false`'
      },
      {
        name: 'a list of referrer policies with an empty one in it',
        config: () => ({ referrerPolicy: { policy: ['', 'no-referrer'] } }),
        change: '`helmet.referrerPolicy.policy` has an empty string in it'
      },
      {
        name: 'a strict transport security of more than 100 years',
        config: () => ({ strictTransportSecurity: { maxAge: 6307200000 } }),
        change: '`helmet.strictTransportSecurity.maxAge` is longer than 100 years. Set it to 3153600000 or less.'
      },
      {
        name: 'the same by its older name',
        config: () => ({ hsts: { maxAge: 3153600001 } }),
        change: '`helmet.hsts.maxAge` is longer than 100 years. Set it to 3153600000 or less.'
      },
      {
        name: 'options for a header that takes none',
        config: () => ({ xContentTypeOptions: {} }),
        change: '`helmet.xContentTypeOptions` takes no options'
      },
      {
        name: 'options for one that removes a header express would otherwise send',
        config: () => ({ hidePoweredBy: { setTo: 'something else' } }),
        change: '`helmet.hidePoweredBy` takes no options'
      },
      {
        name: 'a directive whose values come in something that can be looped over, other than an array or a set',
        config: () => ({ contentSecurityPolicy: { directives: { 'img-src': new Map([[1, "'self'"], [2, 'data:']]).values() } } }),
        change: '`helmet.contentSecurityPolicy.directives` has a value for `img-src` that is not a string, an array, or a `Set`'
      }
    ]

    for (const { name, config, change } of configs) {
      it(`should stop the app from starting when it has ${name}, and be told what to change`, async () => {
        captureLogs.start()
        let captured
        try {
          await assert.rejects(headersWith({ helmet: config(), deprecationChecks: true }))
        } finally {
          captured = captureLogs.stop()
        }

        assert.ok(captured.includes('Your `helmet` config has settings that helmet 9 no longer accepts'), `expected a helmet warning, got: ${JSON.stringify(captured)}`)
        assert.ok(captured.includes(change), `expected to be told what to change, got: ${JSON.stringify(captured)}`)
      })
    }
  })
})
