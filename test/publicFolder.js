const { describe, it, beforeEach, afterEach, after } = require('node:test')

const assert = require('assert')
const path = require('path')
const captureLogs = require('./util/captureLogs')
const closeServers = require('./util/closeServers')
const fs = require('./util/fs')
const httpRequest = require('./util/httpRequest')
const roosevelt = require('../roosevelt')

describe('public folder', () => {
  const testDir = path.join(__dirname, 'app/publicFolder')
  const url = 'http://localhost:30116'
  let appDir
  let app

  async function start (options) {
    app = roosevelt({
      appDir,
      logging: { methods: { http: false } },
      http: { port: 30116 },
      csrfProtection: false,
      expressSession: false,
      ...options
    })
    await app.startServer()
  }

  // give each test a folder of its own, since node keeps the package.json files that it reads
  beforeEach(() => {
    captureLogs.start()
    fs.ensureDirSync(testDir)
    appDir = fs.mkdtempSync(path.join(testDir, 'app-'))
  })

  afterEach(async () => {
    await closeServers(app?.expressApp)
    app = undefined
  })

  after(() => {
    fs.rmSync(testDir, { recursive: true, force: true })
  })

  it('should serve a static site', async () => {
    fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<p>a static site</p>')
    await start({ makeBuildArtifacts: 'staticsOnly', viewEngine: 'html: teddy' })

    const res = await httpRequest(url)
    assert.strictEqual(res.status, 200)
    assert.ok(res.data.includes('a static site'), res.data)
  })

  it('should serve the favicon that the favicon param names', async () => {
    fs.copySync(path.join(__dirname, './util/faviconTest.ico'), path.join(appDir, 'statics/images/faviconTest.ico'))
    await start({ favicon: 'images/faviconTest.ico' })

    const { status, headers } = await httpRequest(`${url}/favicon.ico`)
    assert.strictEqual(status, 200)
    assert.match(headers['content-type'], /^image\//)
    assert.strictEqual(Number(headers['content-length']), fs.statSync(path.join(__dirname, './util/faviconTest.ico')).size)
    assert.strictEqual(headers['cache-control'], 'public, max-age=31536000')
  })

  it('should serve a png favicon as a png', async () => {
    fs.outputFileSync(path.join(appDir, 'statics/images/favicon.png'), 'not really a png')
    await start({ favicon: 'images/favicon.png' })

    assert.strictEqual((await httpRequest(`${url}/favicon.ico`)).headers['content-type'], 'image/png')
  })

  for (const favicon of [null, 'images/nothingHere.ico']) {
    it(`should have no favicon when the favicon param is ${favicon}`, async () => {
      await start({ favicon })

      const res = await httpRequest(`${url}/favicon.ico`)
      assert.strictEqual(res.status, 404)
      assert.ok(res.data.includes('404 Not Found'))
      assert.strictEqual(captureLogs.peek().includes('Favicon images/nothingHere.ico does not exist'), !!favicon)
    })
  }

  it('should warn that the public folder is not served when hostPublic is off', async () => {
    fs.outputFileSync(path.join(appDir, 'public/file.txt'), 'a file')
    await start({ hostPublic: false })

    assert.strictEqual((await httpRequest(`${url}/file.txt`)).status, 404)
    assert.ok(captureLogs.peek().includes('Hosting of public folder is disabled'))
  })

  describe('with versionedPublic on', () => {
    const immutable = 'public, max-age=31536000, immutable'

    for (const [description, version, mode, folder, cacheControl] of [
      ['name the folder after the version of the app and tell browsers to keep the files in it', '0.5.1', 'production', '0.5.1', immutable],
      ['have browsers check for changes in development mode', '0.5.1', 'development', '0.5.1', 'public, max-age=0'],
      ['have browsers check for changes when the app has no version', undefined, 'production', '', 'public, max-age=0']
    ]) {
      it(`should ${description}`, async () => {
        fs.outputJsonSync(path.join(appDir, 'package.json'), { version })
        fs.outputFileSync(path.join(appDir, 'public', folder, 'versioned.txt'), 'a file')
        fs.outputFileSync(path.join(appDir, 'public/unversioned.txt'), 'a file')
        await start({ mode, versionedPublic: true, frontendReload: { enable: false } })

        assert.strictEqual(app.expressApp.get('params').publicFolder, path.join(appDir, 'public', folder))
        assert.strictEqual((await httpRequest(`${url}/${path.posix.join(folder, 'versioned.txt')}`)).headers['cache-control'], cacheControl)
        assert.strictEqual((await httpRequest(`${url}/unversioned.txt`)).headers['cache-control'], 'public, max-age=0')
      })
    }

    it('should make the folder when building', async () => {
      fs.outputJsonSync(path.join(appDir, 'package.json'), { version: '0.5.1' })
      await roosevelt({ appDir, logging: { methods: { http: false } }, expressSession: false, makeBuildArtifacts: true, versionedPublic: true }).initServer()

      assert.ok(fs.existsSync(path.join(appDir, 'public/0.5.1')))
    })
  })
})
