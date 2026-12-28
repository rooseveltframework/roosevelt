#!/usr/bin/env node
// makes a new secret for express-session, which signs session cookies with it
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { commandLineParams } = require('./certsGenerator')
const { writeFile } = require('../tools/files')

module.exports = sessionSecretGenerator
module.exports.fromCommandLine = fromCommandLine

if (require.main === module) {
  try {
    fromCommandLine()
  } catch (err) {
    console.error('❌', err)
    process.exitCode = 1
  }
}

function sessionSecretGenerator (secretsPath = commandLineParams([]).secretsPath) {
  const file = path.join(secretsPath, 'sessionSecret.json')
  writeFile(file, `${JSON.stringify({ secret: crypto.randomUUID() })}\n`, { mode: 0o600 }) // anyone who can read this can sign in as any user
  fs.chmodSync(file, 0o600) // the mode above only applies to a new file
  return file
}

function fromCommandLine (argv) {
  const file = sessionSecretGenerator(commandLineParams(argv).secretsPath)
  console.log(`Wrote a new session secret to ${file}.`)
  return file
}
