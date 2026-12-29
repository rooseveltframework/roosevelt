const { describe, it, after, beforeEach } = require('node:test')

const assert = require('assert')
const https = require('https')
const path = require('path')
const { execFileSync } = require('child_process')
const { X509Certificate } = require('crypto')
const { once } = require('events')
const selfsigned = require('selfsigned')
const certsGenerator = require('../lib/scripts/certsGenerator')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')
const secretsGenerator = require('../lib/scripts/secretsGenerator')
const sessionSecretGenerator = require('../lib/scripts/sessionSecretGenerator')

describe('certs generator', () => {
  const noMkcertStub = process.platform === 'win32' && 'windows cannot run the script that stands in for mkcert'
  const noFileModes = process.platform === 'win32' && 'windows has no file modes'

  const appDir = path.join(__dirname, 'app/certsGenerator')
  const secretsPath = path.join(appDir, 'secrets')
  const caPath = path.join(appDir, 'ca')
  const binDir = path.join(appDir, 'bin') // comes first in the PATH
  const realPath = process.env.PATH

  // the last three digits of a file's mode, such as 600
  const modeOf = file => (fs.statSync(file).mode & 0o777).toString(8)

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })

    // hide mkcert if this machine has it
    fs.outputFileSync(path.join(binDir, 'mkcert'), '#!/bin/sh\nexit 1\n')
    fs.chmodSync(path.join(binDir, 'mkcert'), 0o755)
    process.env.PATH = `${binDir}${path.delimiter}${realPath}`
  })

  after(() => {
    process.env.PATH = realPath
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should write a key and a cert to the secrets path', async () => {
    await certsGenerator(secretsPath, { key: 'key.pem', cert: 'cert.pem' })

    assert.ok(fs.existsSync(path.join(secretsPath, 'key.pem')))
    assert.ok(fs.existsSync(path.join(secretsPath, 'cert.pem')))
  })

  it('should keep the development authority inside the app', async () => {
    const result = await certsGenerator(secretsPath, { key: 'key.pem', cert: 'cert.pem' })

    assert.ok(fs.existsSync(path.join(secretsPath, 'rooseveltDevCA.pem')), 'the authority should sit beside the certificate it signed')
    assert.ok(fs.existsSync(path.join(secretsPath, 'rooseveltDevCA-key.pem')))
    assert.strictEqual(result.caCertPath, path.join(secretsPath, 'rooseveltDevCA.pem'))
  })

  it('should not carry the paths one call was given over to the next', async () => {
    await certsGenerator(path.join(appDir, 'first'), { key: 'key.pem', cert: 'cert.pem' }, path.join(appDir, 'sharedCA'))
    const second = await certsGenerator(path.join(appDir, 'second'), { key: 'key.pem', cert: 'cert.pem' })

    assert.strictEqual(second.caCertPath, path.join(appDir, 'second', 'rooseveltDevCA.pem'))
  })

  it('should keep the certificate\'s key readable only by the developer it belongs to', { skip: noFileModes }, async () => {
    await certsGenerator(secretsPath, { key: 'key.pem', cert: 'cert.pem' })
    assert.strictEqual(modeOf(path.join(secretsPath, 'key.pem')), '600')
  })

  it('should narrow the key\'s permissions when it replaces one that was readable by everyone', { skip: noFileModes }, async () => {
    await certsGenerator(secretsPath, { key: 'key.pem', cert: 'cert.pem' })
    for (const cert of ['cert.pem', 'rooseveltDevCA.pem']) fs.rmSync(path.join(secretsPath, cert))
    for (const key of ['key.pem', 'rooseveltDevCA-key.pem']) fs.chmodSync(path.join(secretsPath, key), 0o644)

    await certsGenerator(secretsPath, { key: 'key.pem', cert: 'cert.pem' })

    for (const key of ['key.pem', 'rooseveltDevCA-key.pem']) assert.strictEqual(modeOf(path.join(secretsPath, key)), '600', key)
  })

  it('should keep the session secret readable only by the developer it belongs to', { skip: noFileModes }, async () => {
    fs.outputFileSync(path.join(secretsPath, 'sessionSecret.json'), '{}')
    fs.chmodSync(path.join(secretsPath, 'sessionSecret.json'), 0o644)

    sessionSecretGenerator(secretsPath)

    assert.strictEqual(modeOf(path.join(secretsPath, 'sessionSecret.json')), '600')
    assert.ok(fs.readJsonSync(path.join(secretsPath, 'sessionSecret.json')).secret, 'and it should hold a new secret')
  })

  it('should write certs that look like valid pem', async () => {
    await certsGenerator(secretsPath, { key: 'key.pem', cert: 'cert.pem' })

    const key = fs.readFileSync(path.join(secretsPath, 'key.pem'), 'utf8')
    const cert = fs.readFileSync(path.join(secretsPath, 'cert.pem'), 'utf8')
    assert.ok(key.startsWith('-----BEGIN'), `expected a pem key, got: ${key.slice(0, 40)}`)
    assert.ok(cert.startsWith('-----BEGIN CERTIFICATE-----'), `expected a pem cert, got: ${cert.slice(0, 40)}`)
  })

  it('should not overwrite certs that already exist', async () => {
    fs.outputFileSync(path.join(secretsPath, 'key.pem'), 'existing key')
    fs.outputFileSync(path.join(secretsPath, 'cert.pem'), 'existing cert')

    await certsGenerator(secretsPath, { key: 'key.pem', cert: 'cert.pem' })

    assert.strictEqual(fs.readFileSync(path.join(secretsPath, 'key.pem'), 'utf8'), 'existing key')
    assert.strictEqual(fs.readFileSync(path.join(secretsPath, 'cert.pem'), 'utf8'), 'existing cert')
  })

  it('should write nothing when the https options name no key and cert', async () => {
    await certsGenerator(secretsPath, {})

    assert.strictEqual(fs.existsSync(path.join(secretsPath, 'key.pem')), false)
  })

  it('should generate certs and a session secret together', async () => {
    await secretsGenerator(secretsPath, { key: 'key.pem', cert: 'cert.pem' })

    assert.ok(fs.existsSync(path.join(secretsPath, 'key.pem')))
    assert.ok(fs.existsSync(path.join(secretsPath, 'cert.pem')))
    assert.ok(fs.existsSync(path.join(secretsPath, 'sessionSecret.json')))
  })

  it('should be triggered by an app running in development mode with autoCert enabled', async () => {
    const app = roosevelt({
      appDir,
      mode: 'development',
      makeBuildArtifacts: true,
      csrfProtection: false,
      expressSession: false,
      htmlValidator: { enable: false },
      frontendReload: { enable: false },
      logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
      secretsPath: 'secrets',
      http: { enable: false },
      https: {
        enable: true,
        autoCert: true,
        port: 30008,
        options: { key: 'key.pem', cert: 'cert.pem' }
      }
    })

    await app.initServer()

    assert.ok(fs.existsSync(path.join(secretsPath, 'key.pem')), 'autoCert should have generated a key')
    assert.ok(fs.existsSync(path.join(secretsPath, 'cert.pem')), 'autoCert should have generated a cert')
  })

  describe('from the command line', () => {
    const bin = name => path.join(__dirname, '../lib/scripts', name)

    // runs one of the commands from a folder, and returns what it printed
    function run (script, args, cwd = appDir) {
      return execFileSync(process.execPath, [bin(script), ...args], { cwd, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NODE_ENV: '' } })
    }

    function writeConfig (dir, config) {
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), `module.exports = ${JSON.stringify(config)}\n`)
    }

    it('should write the certificate https.options names when --secretsPath is given', () => {
      writeConfig(appDir, { https: { options: { cert: 'cert.pem', key: 'key.pem' } } })

      const output = run('certsGenerator.js', ['--secretsPath', 'elsewhere'])

      assert.ok(fs.existsSync(path.join(appDir, 'elsewhere/cert.pem')), 'the cert should have been written where the flag said')
      assert.ok(fs.existsSync(path.join(appDir, 'elsewhere/key.pem')), 'and the key beside it')
      assert.match(output, /Wrote an HTTPS certificate to .*elsewhere/, `it should say what it did, got: ${output}`)
    })

    it('should resolve a relative --secretsPath against --appDir rather than where it was run', () => {
      writeConfig(appDir, { https: { options: { cert: 'cert.pem', key: 'key.pem' } } })
      const elsewhere = path.join(appDir, 'runFromHere')
      fs.ensureDirSync(elsewhere)

      run('certsGenerator.js', ['--appDir', '..', '--secretsPath', 'relativeSecrets'], elsewhere)

      assert.ok(fs.existsSync(path.join(appDir, 'relativeSecrets/cert.pem')))
      assert.strictEqual(fs.existsSync(path.join(elsewhere, 'relativeSecrets')), false, 'nothing should have been written where the command happened to be run')
    })

    it('should write cert.pem and key.pem when nothing is configured, and read the .env file first', () => {
      assert.match(run('certsGenerator.js', []), /Wrote an HTTPS certificate to .*secrets.cert\.pem/)
      assert.ok(fs.existsSync(path.join(appDir, 'secrets/key.pem')))

      fs.outputFileSync(path.join(appDir, '.env'), 'WHERE_SECRETS_GO=elsewhere')
      fs.outputFileSync(path.join(appDir, 'roosevelt.config.js'), 'module.exports = { secretsPath: process.env.WHERE_SECRETS_GO }')
      assert.match(run('certsGenerator.js', []), /Wrote an HTTPS certificate to .*elsewhere.cert\.pem/)
    })

    it('should say so when the app gets its certificate some other way', () => {
      writeConfig(appDir, { https: { options: { pfx: 'cert.p12' } } })
      const output = run('certsGenerator.js', [])

      assert.match(output, /No certificate was written/)
      assert.strictEqual(fs.existsSync(path.join(secretsPath, 'cert.pem')), false)
    })

    it('should refuse a flag that does not exist, and suggest one that does', () => {
      run('sessionSecretGenerator.js', [])
      const secret = fs.readFileSync(path.join(secretsPath, 'sessionSecret.json'), 'utf8')

      for (const script of ['certsGenerator.js', 'sessionSecretGenerator.js', 'secretsGenerator.js']) {
        assert.throws(() => run(script, ['--secretPath', 'elsewhere']), /There is no --secretPath flag\. The flags are: --appDir, --secretsPath, --caPath\. Did you mean: secretsPath\?/, script)
      }

      assert.strictEqual(fs.readFileSync(path.join(secretsPath, 'sessionSecret.json'), 'utf8'), secret, 'the secret in the default folder should not have been replaced')
    })

    it('should write the session secret where --secretsPath says', () => {
      const output = run('sessionSecretGenerator.js', ['--secretsPath', 'elsewhere'])

      assert.ok(fs.readJsonSync(path.join(appDir, 'elsewhere/sessionSecret.json')).secret)
      assert.match(output, /Wrote a new session secret/)
    })

    it('should write both with the secrets command', () => {
      writeConfig(appDir, { https: { options: { cert: 'cert.pem', key: 'key.pem' } } })

      run('secretsGenerator.js', ['--secretsPath', 'both'])

      for (const file of ['cert.pem', 'key.pem', 'sessionSecret.json']) assert.ok(fs.existsSync(path.join(appDir, 'both', file)), `expected ${file}`)
    })

    it('should not run the config of the directory roosevelt is loaded from when it is only being required', () => {
      const otherProject = path.join(appDir, 'otherProject')
      writeConfig(otherProject, {})
      fs.appendFileSync(path.join(otherProject, 'roosevelt.config.js'), `require('fs').writeFileSync(${JSON.stringify(path.join(otherProject, 'ran'))}, '')\n`)

      for (const script of ['certsGenerator.js', 'sessionSecretGenerator.js', 'secretsGenerator.js']) {
        execFileSync(process.execPath, ['-e', `require(${JSON.stringify(bin(script))})`], { cwd: otherProject, stdio: 'pipe' })
      }

      assert.strictEqual(fs.existsSync(path.join(otherProject, 'ran')), false, 'requiring the scripts should not have run that config')
    })

    describe('with a shared authority', () => {
      const appParams = {
        appDir,
        mode: 'development',
        makeBuildArtifacts: false,
        csrfProtection: false,
        expressSession: false,
        htmlValidator: { enable: false },
        frontendReload: { enable: false },
        logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
        http: { enable: false }
      }

      const certOnDisk = () => fs.readFileSync(path.join(secretsPath, 'cert.pem'), 'utf8')

      it('should keep a certificate signed with https.caPath when the app next starts', async () => {
        const https = { enable: true, port: 30020, caPath: 'sharedCA', options: { cert: 'cert.pem', key: 'key.pem' } }
        writeConfig(appDir, { https })

        run('certsGenerator.js', [])
        const written = certOnDisk()
        assert.ok(fs.existsSync(path.join(appDir, 'sharedCA/rooseveltDevCA.pem')), 'the command should have used https.caPath')

        await roosevelt({ ...appParams, https }).initServer()

        assert.strictEqual(certOnDisk(), written, 'starting the app should not have replaced it')
      })

      it('should keep a certificate signed with --caPath when the app names the same authority', async () => {
        const https = { enable: true, port: 30020, caPath: 'flagCA', options: { cert: 'cert.pem', key: 'key.pem' } }
        writeConfig(appDir, { https: { options: https.options } })

        run('certsGenerator.js', ['--caPath', 'flagCA'])
        const written = certOnDisk()
        assert.ok(fs.existsSync(path.join(appDir, 'flagCA/rooseveltDevCA.pem')), 'the command should have used --caPath')

        await roosevelt({ ...appParams, https }).initServer()

        assert.strictEqual(certOnDisk(), written, 'starting the app should not have replaced it')
      })
    })
  })

  describe('what the certificate says', () => {
    async function generate (into = secretsPath) {
      await certsGenerator(into, { cert: 'cert.pem', key: 'key.pem' }, caPath)
      return {
        cert: fs.readFileSync(path.join(into, 'cert.pem')),
        key: fs.readFileSync(path.join(into, 'key.pem'))
      }
    }

    // makes a request to a server that uses the certificate from a client that trusts the authority, and returns the status
    async function serve (key, cert, ca) {
      const server = https.createServer({ key, cert }, (req, res) => res.end('ok'))
      await new Promise(resolve => server.listen(21445, resolve))
      try {
        const [response] = await once(https.get({ host: 'localhost', port: 21445, ca, agent: false }), 'response')
        response.resume()
        return response.statusCode
      } finally {
        await new Promise(resolve => server.close(resolve))
      }
    }

    it('should issue it for localhost rather than for the library\'s placeholder', async () => {
      const { cert } = await generate()

      assert.match(new X509Certificate(cert).subject, /CN=localhost/)
    })

    it('should give it the subject alternative names browsers match hosts against', async () => {
      const { cert } = await generate()
      const { subjectAltName } = new X509Certificate(cert)

      assert.ok(subjectAltName, 'there should be a subjectAltName at all')
      for (const expected of ['DNS:localhost', 'IP Address:127.0.0.1']) {
        assert.ok(subjectAltName.includes(expected), `expected ${expected}, got: ${subjectAltName}`)
      }
    })

    it('should keep the extensions that naming any of them would otherwise replace', async () => {
      const { cert } = await generate()
      const text = execFileSync('openssl', ['x509', '-noout', '-text'], { input: cert, encoding: 'utf8' })

      assert.match(text, /TLS Web Server Authentication/)
      assert.match(text, /Digital Signature/)
    })

    it('should sign it with a development authority rather than with itself', async () => {
      const { cert } = await generate()
      const parsed = new X509Certificate(cert)

      assert.match(parsed.issuer, /CN=Roosevelt Development CA/, `expected the authority to have signed it, got: ${parsed.issuer}`)
      assert.notStrictEqual(parsed.subject, parsed.issuer)
      assert.strictEqual(parsed.ca, false, 'the certificate an app serves should not itself be an authority')
    })

    it('should reuse one authority across apps, which is the point of having one', async () => {
      const first = await generate()
      const second = await generate(path.join(appDir, 'anotherApp'))

      assert.strictEqual(new X509Certificate(first.cert).issuer, new X509Certificate(second.cert).issuer)
      assert.notStrictEqual(first.cert.toString(), second.cert.toString(), 'each app still gets its own certificate')
    })

    it('should let a client that trusts only the authority accept an app\'s certificate', async () => {
      const { cert, key } = await generate()
      const ca = [fs.readFileSync(path.join(caPath, 'rooseveltDevCA.pem'))]

      assert.strictEqual(await serve(key, cert, ca), 200)
    })

    it('should still refuse a certificate signed by some other authority', async () => {
      const { cert, key } = await generate(path.join(appDir, 'elsewhere'))
      const otherCa = [fs.readFileSync(path.join(caPath, 'rooseveltDevCA.pem'))]
      await certsGenerator(path.join(appDir, 'rogue'), { cert: 'cert.pem', key: 'key.pem' }, path.join(appDir, 'otherCa'))
      const rogueCert = fs.readFileSync(path.join(appDir, 'rogue/cert.pem'))
      const rogueKey = fs.readFileSync(path.join(appDir, 'rogue/key.pem'))

      assert.strictEqual(await serve(key, cert, otherCa), 200, 'the real one should still work')

      await assert.rejects(serve(rogueKey, rogueCert, otherCa), err => {
        assert.ok(['CERT_SIGNATURE_FAILURE', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(err.code), `expected the certificate to be refused for who signed it, got: ${err.code} ${err.message}`)
        return true
      }, 'one from another authority should not')
    })

    it('should keep the authority\'s key readable only by the developer it belongs to', { skip: noFileModes }, async () => {
      await generate()
      assert.strictEqual(modeOf(path.join(caPath, 'rooseveltDevCA-key.pem')), '600')
    })
  })

  describe('renewing what it signed', () => {
    const generate = async () => certsGenerator(secretsPath, { cert: 'cert.pem', key: 'key.pem' }, caPath)
    const certOnDisk = () => fs.readFileSync(path.join(secretsPath, 'cert.pem'), 'utf8')

    // writes a certificate signed by the authority that expires in a number of days
    async function writeExpiringCert (daysLeft) {
      const ca = {
        cert: fs.readFileSync(path.join(caPath, 'rooseveltDevCA.pem'), 'utf8'),
        key: fs.readFileSync(path.join(caPath, 'rooseveltDevCA-key.pem'), 'utf8')
      }
      const notAfter = new Date()
      notAfter.setDate(notAfter.getDate() + daysLeft)
      const pem = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
        keySize: 2048, algorithm: 'sha256', ca, notAfterDate: notAfter
      })
      fs.outputFileSync(path.join(secretsPath, 'cert.pem'), pem.cert)
      fs.outputFileSync(path.join(secretsPath, 'key.pem'), pem.private)
      return pem.cert
    }

    it('should leave a certificate of its own alone while it still has plenty of time', async () => {
      await generate()
      const first = certOnDisk()

      await generate()

      assert.strictEqual(certOnDisk(), first, 'nothing was near expiring, so nothing should have been rewritten')
    })

    it('should replace one of its own that is nearly out of time', async () => {
      await generate()
      const nearlyExpired = await writeExpiringCert(5)

      await generate()

      assert.notStrictEqual(certOnDisk(), nearlyExpired, 'it should have been replaced')
      assert.ok(new Date(new X509Certificate(certOnDisk()).validTo) > new Date(new X509Certificate(nearlyExpired).validTo), 'and the replacement should last longer')
    })

    it('should replace one of its own that has already expired', async () => {
      await generate()
      const expired = await writeExpiringCert(-1)

      await generate()

      assert.notStrictEqual(certOnDisk(), expired)
      assert.ok(new Date(new X509Certificate(certOnDisk()).validTo) > new Date(), 'the replacement should be valid now')
    })

    it('should replace one of its own whose authority is gone, since nothing would trust it anymore', async () => {
      await generate()
      const orphaned = certOnDisk()
      fs.rmSync(caPath, { recursive: true, force: true })

      await generate()

      assert.notStrictEqual(certOnDisk(), orphaned, 'a certificate signed by an authority that no longer exists is unusable')
      assert.ok(new X509Certificate(certOnDisk()).checkIssued(new X509Certificate(fs.readFileSync(path.join(caPath, 'rooseveltDevCA.pem')))), 'and the replacement should be signed by the new one')
    })

    it('should leave one of its own alone when the authority cannot be read', async () => {
      await generate()
      const first = certOnDisk()
      fs.writeFileSync(path.join(caPath, 'rooseveltDevCA.pem'), 'not a certificate')

      await generate()

      assert.strictEqual(certOnDisk(), first)
    })

    it('should never replace a certificate it did not sign, however old it is', async () => {
      await generate()
      const notOurs = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
        keySize: 2048, algorithm: 'sha256', notAfterDate: new Date(Date.now() - 86400000)
      })
      fs.outputFileSync(path.join(secretsPath, 'cert.pem'), notOurs.cert)
      fs.outputFileSync(path.join(secretsPath, 'key.pem'), notOurs.private)

      await generate()

      assert.strictEqual(certOnDisk(), notOurs.cert, 'expired or not, it belongs to the app rather than to roosevelt')
    })
  })

  describe('handing off to mkcert when it is installed', { skip: noMkcertStub }, () => {
    const caRoot = path.join(appDir, 'mkcertCA')

    // adds a script that stands in for mkcert
    function installStub () {
      fs.copySync(path.join(__dirname, 'util/mkcertStub.js'), path.join(binDir, 'mkcert'))
      fs.chmodSync(path.join(binDir, 'mkcert'), 0o755)
      process.env.MKCERT_STUB_CAROOT = caRoot
    }

    beforeEach(() => {
      delete process.env.MKCERT_STUB_CAROOT
    })

    after(() => {
      delete process.env.MKCERT_STUB_CAROOT
    })

    const generate = async () => certsGenerator(secretsPath, { cert: 'cert.pem', key: 'key.pem' }, caPath)
    const certOnDisk = () => fs.readFileSync(path.join(secretsPath, 'cert.pem'))

    it('should sign with its own authority when mkcert is not on the path', async () => {
      const result = await generate()

      assert.strictEqual(result.signer, 'roosevelt')
      assert.match(new X509Certificate(certOnDisk()).issuer, /Roosevelt Development CA/)
    })

    it('should sign with mkcert when it is on the path', async () => {
      installStub()

      const result = await generate()

      assert.strictEqual(result.signer, 'mkcert')
      assert.match(new X509Certificate(certOnDisk()).issuer, /mkcert/, 'mkcert should have been the one to sign it')
      assert.ok(new X509Certificate(certOnDisk()).verify(new X509Certificate(fs.readFileSync(path.join(caRoot, 'rootCA.pem'))).publicKey), 'and it should verify against mkcert\'s authority')
    })

    it('should still cover localhost and 127.0.0.1', async () => {
      installStub()

      await generate()

      const { subjectAltName } = new X509Certificate(certOnDisk())
      assert.ok(subjectAltName.includes('DNS:localhost'), `got: ${subjectAltName}`)
      assert.ok(subjectAltName.includes('IP Address:127.0.0.1'), `got: ${subjectAltName}`)
    })

    it('should move an app onto mkcert once it is installed', async () => {
      await generate()
      const beforeMkcert = certOnDisk().toString()
      assert.match(new X509Certificate(beforeMkcert).issuer, /Roosevelt Development CA/)

      installStub()
      await generate()

      assert.notStrictEqual(certOnDisk().toString(), beforeMkcert)
      assert.match(new X509Certificate(certOnDisk()).issuer, /mkcert/)
    })

    it('should leave an mkcert certificate alone while it is still current', async () => {
      installStub()
      await generate()
      const first = certOnDisk().toString()

      await generate()

      assert.strictEqual(certOnDisk().toString(), first, 'there was nothing wrong with it, so it should not have been rewritten')
    })

    it('should report where mkcert keeps its authority, so the docs can point at it', async () => {
      installStub()

      const result = await generate()

      assert.strictEqual(result.caCertPath, path.join(caRoot, 'rootCA.pem'))
    })
  })
})
