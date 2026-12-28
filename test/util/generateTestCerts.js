const forge = require('node-forge')
const path = require('path')
const selfsigned = require('selfsigned')
const fs = require('./fs')

// makes a self signed certificate, which is also its own authority
async function generateCert (commonName) {
  const { cert, private: key } = await selfsigned.generate([{ name: 'commonName', value: commonName }], {
    keySize: 2048,
    days: 365000,
    algorithm: 'sha256',
    extensions: [{ name: 'basicConstraints', cA: true }]
  })
  return { cert, key }
}

// writes a certificate for localhost to a folder as cert.pem and key.pem, and as cert.p12 with the passphrase "testpass"
module.exports = async folder => {
  const { cert, key } = await generateCert('localhost')
  const p12 = forge.pkcs12.toPkcs12Asn1(forge.pki.privateKeyFromPem(key), forge.pki.certificateFromPem(cert), 'testpass', { generateLocalKeyId: true, algorithm: '3des' })
  fs.outputFileSync(path.join(folder, 'key.pem'), key)
  fs.outputFileSync(path.join(folder, 'cert.pem'), cert)
  fs.outputFileSync(path.join(folder, 'cert.p12'), forge.asn1.toDer(p12).getBytes(), 'binary')
}

module.exports.generateCert = generateCert
