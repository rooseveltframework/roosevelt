const { describe, it, before, after } = require('node:test')

const assert = require('assert')
const fs = require('./util/fs')
const os = require('os')
const path = require('path')
const selfsigned = require('selfsigned')
const { execFileSync } = require('child_process')

// these install a certificate authority into the trust store of the machine, so they only run when asked to, which ci does. macos asks for permission to install one, which nothing can give it in ci
const skip = process.env.ROOSEVELT_TEST_OS_TRUST_STORE !== '1'
  ? 'set ROOSEVELT_TEST_OS_TRUST_STORE=1 to run this; it installs a certificate authority into this machine\'s trust store'
  : process.platform === 'darwin' && 'macos asks for permission before it installs a certificate authority'

describe('operating system trust store', { skip }, () => {
  const commonName = 'Roosevelt CI Trust Store Probe'
  const workDir = path.join(os.tmpdir(), 'roosevelt-trust-store-probe')
  const caFile = path.join(workDir, 'probeCA.pem')
  const linuxStorePath = '/usr/local/share/ca-certificates/roosevelt-ci-probe.crt'
  let installed = false

  // runs a command, which fails if it asks for input
  function run (command, args) {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 })
  }

  // checks in a new process, since node only reads the trust store once
  function trustedInAFreshProcess () {
    const tool = path.join(__dirname, '../lib/tools/certTrust.js')
    const script = `process.stdout.write(String(require(${JSON.stringify(tool)}).isTrustedByOS(${JSON.stringify(caFile)})))`
    return run(process.execPath, ['-e', script]).trim()
  }

  before(async () => {
    fs.ensureDirSync(workDir)
    const ca = await selfsigned.generate([{ name: 'commonName', value: commonName }], {
      keySize: 2048,
      algorithm: 'sha256',
      extensions: [
        { name: 'basicConstraints', cA: true },
        { name: 'keyUsage', keyCertSign: true, cRLSign: true }
      ]
    })
    fs.outputFileSync(caFile, ca.cert)
  })

  after(() => {
    if (installed) {
      try {
        if (process.platform === 'win32') run('certutil', ['-delstore', 'Root', commonName])
        else {
          run('sudo', ['rm', '-f', linuxStorePath])
          run('sudo', ['update-ca-certificates', '--fresh'])
        }
      } catch (error) {
        process.emitWarning(`could not remove the probe authority from the trust store: ${error.message}`)
      }
    }
    fs.rmSync(workDir, { recursive: true, force: true })
  })

  it('should not see an authority nobody installed', () => {
    assert.strictEqual(trustedInAFreshProcess(), 'false', 'a freshly generated authority should not already be trusted')
  })

  it('should see an authority this machine has been told to trust', () => {
    try {
      if (process.platform === 'win32') run('certutil', ['-addstore', '-f', 'Root', caFile])
      else {
        run('sudo', ['cp', caFile, linuxStorePath])
        run('sudo', ['update-ca-certificates'])
      }
      installed = true
    } catch (error) {
      assert.fail(`could not install a certificate authority into the ${process.platform} trust store, which this test needs administrator rights to do: ${error.message}`)
    }

    assert.strictEqual(trustedInAFreshProcess(), 'true', `roosevelt did not see an authority that was just installed into the ${process.platform} trust store, so the warning about untrusted certificates would fire for everyone on this platform no matter what they did`)
  })
})
