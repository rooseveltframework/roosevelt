// hooks for every test file. the test scripts in package.json preload this file with --import, since --require makes node start a second, empty test run that ends the real one early
//
// test files run at the same time, each in its own process, so every app needs a port that no other test uses, and every test file needs a folder of its own under test/app
const { beforeEach, afterEach, after } = require('node:test')
const { stripVTControlCharacters } = require('util')
const captureLogs = require('./captureLogs')

// tests assert against the logs they capture as plain text, so runs are colorless whatever the shell running them exports: FORCE_COLOR makes the logger colorize even piped output, and Node warns about it when NO_COLOR is set too
delete process.env.FORCE_COLOR
process.env.NO_COLOR = '1'

const realWrite = process.stderr.write.bind(process.stderr)
const violations = [] // everything written to stderr, by what wrote it
let captured = []

// record what is written to stderr as well as printing it
process.stderr.write = (chunk, ...rest) => {
  captured.push(String(chunk))
  return realWrite(chunk, ...rest)
}

// moves what was written since the last check into the violations
function check (source) {
  const lines = captured.join('').split('\n').map(line => stripVTControlCharacters(line).trim()).filter(Boolean)
  captured = []
  if (lines.length) violations.push({ source, lines })
}

// fails the run if a test wrote to stderr, which is where roosevelt logs warnings and errors
function report () {
  if (!violations.length) return
  const list = violations.map(({ source, lines }) => `  ${source}\n${lines.map(line => `    ${line}`).join('\n')}`).join('\n\n')
  realWrite(`\nunexpected stderr output from ${violations.length} test(s):\n\n${list}\n\nif a test means to produce this, use captureLogs in the test and check what was logged\n`)
  process.exitCode = 1 // an error thrown from a hook would not change this
  violations.length = 0
}

// roosevelt sets NODE_ENV, which would decide the mode of the next app started in the process
beforeEach(t => {
  check(`hooks that ran before ${t?.name || 'unknown test'}`)
  delete process.env.NODE_ENV
})

afterEach(t => {
  delete process.env.NODE_ENV
  captureLogs.stop() // in case the test failed before it did this
  check(t?.name || 'unknown test')
})

after(() => {
  check('hooks that ran after the last test')
  report()
})

// catches what the after hooks of a test file write, since they run after the one above
process.on('exit', () => {
  check('hooks that ran after the last test')
  process.stderr.write = realWrite
  report()
})
