const { describe, it, after, before } = require('node:test')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const { Module } = require('module')
const appModulePath = require('../lib/tools/appModulePath')

describe('app module path', () => {
  const appDir = path.join(__dirname, 'app/appModulePath')

  before(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.outputFileSync(path.join(appDir, 'mvc/models/probeModel.js'), "module.exports = 'the app model'\n")
    fs.outputFileSync(path.join(appDir, 'consumer.js'), "module.exports = require('models/probeModel')\n")

    fs.outputFileSync(path.join(appDir, 'node_modules/somedep/index.js'), "try { module.exports = require('models/probeModel') } catch { module.exports = 'could not reach the app' }\n")

    appModulePath.addPath(path.join(appDir, 'mvc'))
  })

  after(() => fs.rmSync(appDir, { recursive: true, force: true }))

  it('should make a folder requirable by name', () => {
    assert.strictEqual(require(path.join(appDir, 'consumer.js')), 'the app model')
  })

  it('should make a folder requirable by name in files that were loaded before it was added', () => {
    fs.outputFileSync(path.join(appDir, 'late/models/lateModel.js'), "module.exports = 'a model from a folder added late'\n")
    fs.outputFileSync(path.join(appDir, 'early.js'), "module.exports = () => require('models/lateModel')\n")
    fs.outputFileSync(path.join(appDir, 'node_modules/earlydep/index.js'), "module.exports = () => require('models/lateModel')\n")
    const early = require(path.join(appDir, 'early.js'))
    const earlyDependency = require(path.join(appDir, 'node_modules/earlydep/index.js'))
    assert.throws(early, { code: 'MODULE_NOT_FOUND' })

    appModulePath.addPath(path.join(appDir, 'late'))
    assert.strictEqual(early(), 'a model from a folder added late')
    assert.throws(earlyDependency, { code: 'MODULE_NOT_FOUND' })
  })

  it('should not let code inside node_modules reach the app by name', () => {
    assert.strictEqual(require(path.join(appDir, 'node_modules/somedep/index.js')), 'could not reach the app', 'a dependency resolving the app\'s own model names would be able to shadow or steal them')
  })

  it('should add a path when the entry point has no search list of its own, as in Electron\'s main process', () => {
    const main = require.main
    const paths = main?.paths
    if (main) delete main.paths
    try {
      const otherDir = path.join(appDir, 'other')
      fs.outputFileSync(path.join(otherDir, 'helpers/probeHelper.js'), "module.exports = 'the app helper'\n")
      fs.outputFileSync(path.join(appDir, 'otherConsumer.js'), "module.exports = require('helpers/probeHelper')\n")
      assert.doesNotThrow(() => appModulePath.addPath(otherDir))
      assert.strictEqual(require(path.join(appDir, 'otherConsumer.js')), 'the app helper', 'modules loaded afterward should still find the path')
    } finally {
      if (main) main.paths = paths
    }
  })

  it('should still report a module that is not in any of the folders as missing, by the name it was asked for', () => {
    fs.outputFileSync(path.join(appDir, 'missingConsumer.js'), "module.exports = require('models/noSuchModel')\n")
    assert.throws(() => require(path.join(appDir, 'missingConsumer.js')), err => err.code === 'MODULE_NOT_FOUND' && err.message.includes("'models/noSuchModel'"))
  })

  it('should ignore a path it already has', () => {
    appModulePath.addPath(path.join(appDir, 'mvc'))

    const searched = Module._nodeModulePaths(appDir)
    assert.strictEqual(searched.filter(dir => dir === path.join(appDir, 'mvc')).length, 1, 'adding the same path twice should not list it twice')
  })
})
