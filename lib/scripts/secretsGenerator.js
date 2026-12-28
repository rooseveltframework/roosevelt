#!/usr/bin/env node
// makes both an https certificate and a session secret
const certsGenerator = require('./certsGenerator')
const sessionSecretGenerator = require('./sessionSecretGenerator')

module.exports = secretsGenerator
module.exports.fromCommandLine = fromCommandLine

if (require.main === module) {
  fromCommandLine().catch(err => {
    console.error('❌', err)
    process.exitCode = 1
  })
}

async function secretsGenerator (secretsPath, httpsOptions, caPath) {
  await certsGenerator(secretsPath, httpsOptions, caPath)
  sessionSecretGenerator(secretsPath)
}

async function fromCommandLine (argv) {
  await certsGenerator.fromCommandLine(argv)
  sessionSecretGenerator.fromCommandLine(argv)
}
