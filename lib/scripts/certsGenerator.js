#!/usr/bin/env node
// makes an https certificate for development. it is signed by mkcert if that is installed, or by an authority roosevelt makes for the app if not
const { execFile } = require('child_process')
const { X509Certificate } = require('crypto')
const fs = require('fs')
const path = require('path')
const { parseArgs, promisify } = require('util')
const didYouMean = require('../tools/didYouMean')
const { writeFile } = require('../tools/files')
const loadEnvFile = require('../tools/loadEnvFile')

const mkcert = promisify(execFile).bind(null, 'mkcert')
const authorityName = 'Roosevelt Development CA'

module.exports = certsGenerator
module.exports.fromCommandLine = fromCommandLine
module.exports.commandLineParams = commandLineParams

if (require.main === module) {
  fromCommandLine().catch(err => {
    console.error('❌', err)
    process.exitCode = 1
  })
}

// gets the params that the commands use, which are the app's own unless they are overridden with flags. the app is in the folder the command was run from unless --appDir or the config file says otherwise
function commandLineParams (argv = process.argv.slice(2)) {
  const names = ['appDir', 'secretsPath', 'caPath']
  const options = Object.fromEntries(names.map(name => [name, { type: 'string' }]))
  const unknown = Object.keys(parseArgs({ args: argv, options, strict: false }).values).find(name => !names.includes(name))
  if (unknown) throw new Error(`There is no ${unknown.length > 1 ? '--' : '-'}${unknown} flag. The flags are: ${names.map(name => `--${name}`).join(', ')}.${didYouMean(unknown, names)}`)
  const flags = parseArgs({ args: argv, options, allowPositionals: true }).values

  let { appDir } = flags
  for (const name of ['roosevelt.config.js', 'rooseveltConfig.js']) {
    if (appDir) break
    try {
      loadEnvFile('')
      appDir = require(path.resolve(name)).appDir
    } catch {} // the app does not need a config file
  }
  appDir = path.resolve(appDir || '')

  const { params } = require('../sourceParams')({ appDir })
  return {
    appDir,
    secretsPath: flags.secretsPath ? path.resolve(appDir, flags.secretsPath) : params.secretsPath,
    caPath: flags.caPath ? path.resolve(appDir, flags.caPath) : params.https.caPath,
    httpsOptions: params.https.options
  }
}

// runs the generator from the command line, and says what it did
async function fromCommandLine (argv) {
  const { secretsPath, caPath, httpsOptions } = commandLineParams(argv)
  const namesFiles = [httpsOptions?.cert, httpsOptions?.key].every(name => typeof name === 'string') // an app can also supply the certificate itself
  const result = await certsGenerator(secretsPath, namesFiles ? httpsOptions : {}, caPath)

  if (result.caWasGenerated) console.log(`Created a development authority at ${result.caCertPath}.`)
  if (!result.certPath) console.log('No certificate was written, because `https.options` says your app gets one some other way.')
  else if (!result.certIsOurs) console.log(`Left ${result.certPath} alone, since it is a certificate Roosevelt did not make.`)
  else if (result.certWasWritten) console.log(`Wrote an HTTPS certificate to ${result.certPath}, signed by ${result.signer === 'mkcert' ? 'mkcert' : `the development authority at ${result.caCertPath}`}.`)
  else console.log(`${result.certPath} is still current, so it was left as it is.`)
  return result
}

// makes the certificate and key that httpsOptions names in the secrets folder, unless there is one that is still good or that something else made
//
// caPath is the folder that roosevelt's authority is kept in, if it is not the secrets folder. anyone with the authority's key can sign a certificate for any website, so only the owner of the file can read it
async function certsGenerator (secretsPath, httpsOptions, caPath) {
  if (!secretsPath) {
    const params = commandLineParams([])
    secretsPath = params.secretsPath
    httpsOptions = params.httpsOptions
    caPath ||= params.caPath
  }

  const result = { signer: 'roosevelt', certWasWritten: false }
  try {
    const { stdout } = await mkcert(['-CAROOT'])
    result.signer = 'mkcert'
    result.caCertPath = path.join(stdout.trim(), 'rootCA.pem') // mkcert makes this file the first time it signs a certificate, even if the authority was never installed
  } catch {} // it is not installed

  // look for a certificate made earlier. one that cannot be read counts as made by something else
  const [certPath, keyPath] = httpsOptions?.cert && httpsOptions?.key ? [httpsOptions.cert, httpsOptions.key].map(name => path.join(secretsPath, name)) : []
  let existing
  if (certPath) {
    result.certPath = certPath
    result.certIsOurs = true
    if (fs.existsSync(certPath)) {
      try {
        existing = new X509Certificate(fs.readFileSync(certPath))
      } catch {}
      result.certIsOurs = [authorityName, 'mkcert'].some(name => existing?.issuer.includes(name))
      if (!result.certIsOurs) return result
    }
  }

  // make roosevelt's authority if there is none. it lasts ten years, because every certificate it signed stops working when it is replaced
  let caKeyPath
  if (result.signer === 'roosevelt') {
    result.caCertPath = path.join(caPath || secretsPath, 'rooseveltDevCA.pem')
    caKeyPath = path.join(caPath || secretsPath, 'rooseveltDevCA-key.pem')
    result.caWasGenerated = ![result.caCertPath, caKeyPath].every(fs.existsSync)
    if (result.caWasGenerated) {
      const notAfterDate = new Date()
      notAfterDate.setFullYear(notAfterDate.getFullYear() + 10)
      const authority = await require('selfsigned').generate([{ name: 'commonName', value: authorityName }], {
        keySize: 2048,
        algorithm: 'sha256',
        notAfterDate,
        extensions: [
          { name: 'basicConstraints', cA: true },
          { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true }
        ]
      })
      writeFile(result.caCertPath, authority.cert)
      writeFile(caKeyPath, authority.private, { mode: 0o600 })
      fs.chmodSync(caKeyPath, 0o600) // the mode above only applies to a new file
    }
  }
  if (!certPath) return result

  // keep a certificate that the authority signed and that lasts for at least another 30 days, or whose authority cannot be read
  if (existing && fs.existsSync(result.caCertPath)) {
    try {
      const authority = new X509Certificate(fs.readFileSync(result.caCertPath))
      if (existing.verify(authority.publicKey) && new Date(existing.validTo) - Date.now() > 30 * 24 * 60 * 60 * 1000) return result
    } catch {
      return result
    }
  }

  if (result.signer === 'mkcert') {
    for (const file of [certPath, keyPath]) fs.mkdirSync(path.dirname(file), { recursive: true })
    await mkcert(['-cert-file', certPath, '-key-file', keyPath, 'localhost', '127.0.0.1', '::1'])
  } else {
    const certificate = await require('selfsigned').generate([{ name: 'commonName', value: 'localhost' }], {
      keySize: 2048,
      algorithm: 'sha256',
      ca: { key: fs.readFileSync(caKeyPath, 'utf8'), cert: fs.readFileSync(result.caCertPath, 'utf8') },
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
        { name: 'extKeyUsage', serverAuth: true, clientAuth: true },
        {
          name: 'subjectAltName', // the addresses the certificate is for. browsers ignore the common name
          altNames: [
            { type: 2, value: 'localhost' }, // 2 is a domain name
            { type: 2, value: '*.localhost' },
            { type: 7, ip: '127.0.0.1' }, // 7 is an ip address
            { type: 7, ip: '::1' }
          ]
        }
      ]
    })
    writeFile(keyPath, certificate.private, { mode: 0o600 })
    writeFile(certPath, certificate.cert)
  }
  fs.chmodSync(keyPath, 0o600)
  result.certWasWritten = true
  return result
}
