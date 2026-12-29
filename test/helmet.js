const { describe, it, beforeEach, after } = require('node:test')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const helmet = require('helmet')
const { cspNonce } = require('../config')
const request = require('supertest')
const captureLogs = require('./util/captureLogs')
const roosevelt = require('../roosevelt')

describe('helmet', () => {
  const appDir = path.join(__dirname, 'app/helmet')

  // makes an app and returns the headers of a page of it
  async function headersWith (params, protocol = 'http', host = 'example.com') {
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
    return (await request(app.expressApp).get('/').set({ Host: host, 'X-Forwarded-Proto': protocol }).expect(200)).headers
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
    it('should be helmet\'s own, other than allowing inline scripts and forms that lead to other domains', async () => {
      const expected = helmetDefaults()
      expected['script-src'].push("'unsafe-inline'")
      delete expected['form-action']

      assert.deepStrictEqual(directivesOf(await headersWith({}, 'https')), expected)
    })

    // see https://github.com/rooseveltframework/roosevelt/issues/964
    it('should have browsers load everything over https only on a page that was itself requested over https', async () => {
      assert.ok('upgrade-insecure-requests' in directivesOf(await headersWith({}, 'https')))
      assert.strictEqual('upgrade-insecure-requests' in directivesOf(await headersWith({}, 'http')), false)
    })

    it('should be there when the app configures some other part of helmet', async () => {
      const headers = await headersWith({ helmet: { xFrameOptions: { action: 'deny' } } })

      assert.strictEqual(headers['x-frame-options'], 'DENY')
      assert.ok(directivesOf(headers)['script-src'].includes("'unsafe-inline'"))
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
