const { describe, it, after, before, beforeEach } = require('node:test')
const captureLogs = require('./util/captureLogs')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const roosevelt = require('../roosevelt')

describe('quieter startup', () => {
  const appDir = path.join(__dirname, 'app/quieterStartup')
  const tmpDir = path.join(appDir, 'tmp')
  const { TEMP, TMPDIR } = process.env

  // the notices an app has shown are recorded in the system's temp folder, which these change
  before(() => Object.assign(process.env, { TEMP: tmpDir, TMPDIR: tmpDir }))

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.ensureDirSync(tmpDir)
  })

  after(() => {
    for (const [name, value] of Object.entries({ TEMP, TMPDIR })) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  const records = () => fs.readdirSync(tmpDir).map(name => path.join(tmpDir, name))

  // starts an app and returns the warnings it logged
  async function startApp (quieterStartup, params) {
    captureLogs.start()
    await roosevelt({
      appDir,
      makeBuildArtifacts: false,
      csrfProtection: false,
      expressSession: false,
      htmlValidator: { enable: false },
      http: { enable: false },
      https: { enable: false },
      logging: { quieterStartup, methods: { http: false, info: false, warn: true, error: false, verbose: false } },
      ...params
    }).initServer()
    return captureLogs.stop().split('\n').filter(line => line.trim())
  }

  it('should repeat notices on every start by default', async () => {
    const notices = await startApp(false)
    assert.ok(notices.length > 0)
    assert.deepStrictEqual(await startApp(false), notices)
  })

  it('should show notices once and then hold them back when quieterStartup is on', async () => {
    assert.ok((await startApp(true)).length > 0, 'the first start should still print them')
    assert.deepStrictEqual(await startApp(true), [], 'a restart should not repeat them')
    assert.deepStrictEqual(await startApp(true), [], 'nor should the one after that')
  })

  it('should show notices again once a day has passed', async () => {
    const notices = await startApp(true)
    const [record] = records()
    const shown = Object.keys(fs.readJsonSync(record))
    assert.strictEqual(shown.length, notices.length, 'the record should name each notice')

    fs.outputJsonSync(record, Object.fromEntries(shown.map(key => [key, Date.now() - 86400001])))
    assert.deepStrictEqual(await startApp(true), notices)
  })

  it('should show notices again when the record is deleted or cannot be read', async () => {
    const notices = await startApp(true)
    const [record] = records()

    fs.removeSync(record)
    assert.deepStrictEqual(await startApp(true), notices)

    fs.writeFileSync(record, 'not json')
    assert.deepStrictEqual(await startApp(true), notices)
  })

  it('should not hold back warnings about mistakes', async () => {
    for (let i = 0; i < 2; i++) assert.match((await startApp(true, { favicon: 'nonexistent.ico' })).join('\n'), /Favicon/)
  })
})
