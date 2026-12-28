#!/usr/bin/env node
// stands in for mkcert on machines that do not have it. it prints the folder of its authority when given -CAROOT, and makes certificates signed by that authority, but does not change any trust store
//
// tests copy this file into another folder, so it only loads modules that can be found from there
const fs = require('fs')
const path = require('path')
const selfsigned = require('selfsigned')

const caRoot = process.env.MKCERT_STUB_CAROOT
const args = process.argv.slice(2)

if (args[0] === '-CAROOT') {
  console.log(caRoot)
  process.exit(0)
}

;(async () => {
  const caCertFile = path.join(caRoot, 'rootCA.pem')
  const caKeyFile = path.join(caRoot, 'rootCA-key.pem')

  if (!fs.existsSync(caCertFile)) {
    const ca = await selfsigned.generate([{ name: 'commonName', value: 'mkcert development CA' }], {
      keySize: 2048,
      algorithm: 'sha256',
      extensions: [{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true }]
    })
    fs.mkdirSync(caRoot, { recursive: true })
    fs.writeFileSync(caCertFile, ca.cert)
    fs.writeFileSync(caKeyFile, ca.private)
  }

  const certFile = args[args.indexOf('-cert-file') + 1]
  const keyFile = args[args.indexOf('-key-file') + 1]
  const hosts = args.filter(arg => !arg.startsWith('-') && arg !== certFile && arg !== keyFile)

  const leaf = await selfsigned.generate([{ name: 'commonName', value: hosts[0] }], {
    keySize: 2048,
    algorithm: 'sha256',
    ca: { key: fs.readFileSync(caKeyFile, 'utf8'), cert: fs.readFileSync(caCertFile, 'utf8') },
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: hosts.map(host => (/^[\d.:]+$/.test(host) ? { type: 7, ip: host } : { type: 2, value: host })) }
    ]
  })

  fs.writeFileSync(certFile, leaf.cert)
  fs.writeFileSync(keyFile, leaf.private)
})()
