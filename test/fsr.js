const { describe, it, beforeEach, after } = require('node:test')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const fsr = require('../lib/tools/fsr')

describe('file system module', () => {
  const appDir = path.join(__dirname, 'app/fsr')

  // returns the module's functions, and a list of what they log
  function fsrFor (makeBuildArtifacts) {
    const logged = []
    const logger = { info: (...args) => logged.push(args.join(' ')), style: (styles, text) => text }
    const app = new Map(Object.entries({ params: { makeBuildArtifacts }, logger, appName: 'My App' }))
    return { ...fsr(app), logged }
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should make folders, and log under the name of the app when it does', () => {
    const { ensureDirSync, logged } = fsrFor(true)
    const dir = path.join(appDir, 'made/by/fsr')

    ensureDirSync(dir)
    assert.ok(fs.statSync(dir).isDirectory())
    assert.deepStrictEqual(logged, [`📁 My App making new directory ${dir}`])

    ensureDirSync(dir)
    assert.strictEqual(logged.length, 1, 'a folder that is already there should not be logged')
  })

  it('should write a file and log the given message when the contents are new', () => {
    const { writeFileSync, logged } = fsrFor(true)
    const file = path.join(appDir, 'made/by/fsr.txt')

    assert.strictEqual(writeFileSync(file, 'contents', 'a message'), true)
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'contents')

    assert.strictEqual(writeFileSync(file, 'contents', 'the same contents'), false)
    assert.strictEqual(writeFileSync(file, 'other contents', 'other contents'), true)
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'other contents')
    assert.deepStrictEqual(logged, ['📝 a message', '📝 other contents'])
  })

  it('should write nothing when makeBuildArtifacts is off', () => {
    const { ensureDirSync, writeFileSync, logged } = fsrFor(false)

    ensureDirSync(path.join(appDir, 'folder'))
    assert.strictEqual(writeFileSync(path.join(appDir, 'file.txt'), 'contents', 'a message'), false)

    assert.strictEqual(fs.existsSync(appDir), false)
    assert.deepStrictEqual(logged, [])
  })
})
