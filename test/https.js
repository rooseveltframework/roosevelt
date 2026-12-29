const { describe, it, before, after, afterEach } = require('node:test')

const assert = require('assert')
const fs = require('./util/fs')
const https = require('https')
const path = require('path')
const tls = require('tls')
const { X509Certificate } = require('crypto')
const roosevelt = require('../roosevelt')
const generateTestCerts = require('./util/generateTestCerts')

describe('HTTPS', () => {
  const appDir = path.join(__dirname, 'app/httpsTests')
  const httpPort = 30500
  const httpsPort = 30501
  const secret = name => path.join(appDir, 'secrets', name)
  const read = (name, encoding) => fs.readFileSync(secret(name), encoding)
  let app

  before(async () => {
    await generateTestCerts(secret(''))
    for (const name of ['clientA', 'clientB', 'clientC', 'stranger']) {
      const { cert, key } = await generateTestCerts.generateCert(name)
      fs.writeFileSync(secret(`${name}.pem`), cert)
      fs.writeFileSync(secret(`${name}Key.pem`), key)
    }
  })

  afterEach(async () => {
    if (app) await app.stopServer({ persistProcess: true })
    app = undefined
  })

  after(() => fs.rmSync(appDir, { recursive: true, force: true }))

  async function start (params) {
    app = roosevelt({
      appDir,
      makeBuildArtifacts: false,
      logging: {
        methods: {
          http: false,
          info: false,
          warn: false
        }
      },
      expressSession: false,
      secretsPath: 'secrets',
      csrfProtection: false,
      onServerInit: app => app.get('router').route('/hello').get((req, res) => res.send(req.secure ? 'hello over https' : 'hello over http')),
      http: { enable: false, port: httpPort },
      ...params
    })
    await app.startServer()
    return app.expressApp
  }

  const startHttps = options => start({ https: { enable: true, port: httpsPort, options } })

  // requests the page over https, and returns what it says and the fingerprint of the server's certificate, which is self signed
  function get (options) {
    return new Promise((resolve, reject) => {
      https.get({ host: '127.0.0.1', port: httpsPort, path: '/hello', rejectUnauthorized: false, agent: false, ...options }, res => {
        const { raw } = res.socket.getPeerCertificate()
        let body = ''
        res.on('data', chunk => { body += chunk })
        res.on('end', () => resolve({ body, cert: raw && new X509Certificate(raw).fingerprint256 }))
        res.on('error', reject)
      }).on('error', reject)
    })
  }

  async function assertServesTestCert () {
    const { body, cert } = await get()
    assert.strictEqual(body, 'hello over https')
    assert.strictEqual(cert, new X509Certificate(read('cert.pem')).fingerprint256, 'the server should show the certificate it was given')
  }

  describe('which servers are created', () => {
    const getHttp = async () => (await fetch(`http://127.0.0.1:${httpPort}/hello`)).text()

    it('should create an http server when http.enable is true', async () => {
      const expressApp = await start({ http: { enable: true, port: httpPort }, https: { enable: false, port: httpsPort } })
      assert.strictEqual(await getHttp(), 'hello over http')
      assert.strictEqual(expressApp.get('httpsServer'), undefined)
      await assert.rejects(get(), { code: 'ECONNREFUSED' })
    })

    it('should create a https server when https.enable is true', async () => {
      const expressApp = await startHttps({ cert: 'cert.pem', key: 'key.pem' })
      await assertServesTestCert()
      assert.strictEqual(expressApp.get('httpServer'), undefined)
      await assert.rejects(getHttp())
    })

    it('should create both http and https servers when both are enabled', async () => {
      await start({
        http: { enable: true, port: httpPort },
        https: { enable: true, port: httpsPort, options: { cert: 'cert.pem', key: 'key.pem' } }
      })
      assert.strictEqual(await getHttp(), 'hello over http')
      await assertServesTestCert()
    })
  })

  describe('cert and key params', () => {
    it('should start a https server using the given cert and key params if they are set with file path strings', async () => {
      await startHttps({ cert: 'cert.pem', key: 'key.pem' })
      await assertServesTestCert()
    })

    it('should start a https server using the given cert and key params when one is a string and the other is a path', async () => {
      await startHttps({ cert: 'cert.pem', key: read('key.pem', 'utf8') })
      await assertServesTestCert()
    })

    // certbot makes a symlink to the current certificate
    it('should start a https server using a cert and key that are symlinks to the real files', { skip: process.platform === 'win32' && 'windows only lets some users make symlinks to files' }, async () => {
      for (const name of ['cert', 'key']) fs.symlinkSync(secret(`${name}.pem`), secret(`${name}Link.pem`))
      await startHttps({ cert: 'certLink.pem', key: 'keyLink.pem' })
      await assertServesTestCert()
    })

    it('should start a https server using the given cert and key params when set as arrays containing paths and strings', async () => {
      await startHttps({ cert: [read('cert.pem', 'utf8')], key: ['key.pem'] })
      await assertServesTestCert()
    })
  })

  describe('with no certificate configured', () => {
    it('should start a https server using cert.pem and key.pem', async () => {
      await startHttps()
      await assertServesTestCert()
      await app.stopServer({ persistProcess: true })

      await startHttps({ minVersion: 'TLSv1.3' }) // options that say nothing about a certificate
      await assertServesTestCert()
    })

    it('should not use them for an app that gets its certificate some other way', async () => {
      const [cert, key] = ['clientA.pem', 'clientAKey.pem'].map(name => read(name))
      const expressApp = await startHttps({ SNICallback: (name, callback) => callback(null, tls.createSecureContext({ cert, key })) })
      assert.strictEqual((await get({ servername: 'localhost' })).cert, new X509Certificate(cert).fingerprint256)
      assert.deepStrictEqual(Object.keys(expressApp.get('params').https.options), ['SNICallback'])
      await app.stopServer({ persistProcess: true })

      await startHttps({ cert: null })
      app.expressApp.get('httpsServer').setSecureContext({ cert, key })
      assert.strictEqual((await get()).cert, new X509Certificate(cert).fingerprint256)
    })
  })

  describe('pfx param', () => {
    it('should start a https server using the given pfx param set as a path', async () => {
      await startHttps({ pfx: 'cert.p12', passphrase: 'testpass' })
      await assertServesTestCert()
    })

    it('should start a https server using the given pfx param set as a buffer', async () => {
      await startHttps({ pfx: read('cert.p12'), passphrase: 'testpass' })
      await assertServesTestCert()
    })

    it('should start a https server using the given pfx param set as an array containing a path', async () => {
      await startHttps({ pfx: ['cert.p12'], passphrase: 'testpass' })
      await assertServesTestCert()
    })

    it('should reject with a clear error when the passphrase is wrong', async () => {
      await assert.rejects(startHttps({ pfx: 'cert.p12', passphrase: 'wrong' }), /Cannot start HTTPS server because the HTTPS options could not be used/)
      app = undefined
    })
  })

  // the ca param lists the authorities that can sign a client's certificate
  describe('ca param', () => {
    const startWithCa = ca => startHttps({ cert: 'cert.pem', key: 'key.pem', requestCert: true, rejectUnauthorized: true, ca })
    const getAs = client => get({ cert: read(`${client}.pem`), key: read(`${client}Key.pem`) })

    async function assertLetsInOnly (...clients) {
      for (const client of clients) assert.strictEqual((await getAs(client)).body, 'hello over https', `${client} should be let in`)
      await assert.rejects(getAs('stranger'), 'a client whose certificate is not in the ca param should be refused')
    }

    it('should start a https server using the given ca param set as a path', async () => {
      await startWithCa('clientA.pem')
      await assertLetsInOnly('clientA')
    })

    it('should start a https server using the given ca param set as a cert buffer', async () => {
      await startWithCa(read('clientA.pem'))
      await assertLetsInOnly('clientA')
    })

    it('should start a https server using the given ca param set as an array of paths, cert strings, and cert buffers', async () => {
      await startWithCa(['clientA.pem', read('clientB.pem', 'utf8'), read('clientC.pem')])
      await assertLetsInOnly('clientA', 'clientB', 'clientC')
    })
  })
})
