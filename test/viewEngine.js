const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const path = require('path')
const request = require('supertest')
const captureLogs = require('./util/captureLogs')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')

describe('view engines', () => {
  const appDir = path.join(__dirname, 'app/viewEngine')

  async function makeApp (params) {
    const app = roosevelt({
      appDir,
      logging: { methods: { http: false } },
      expressSession: false,
      csrfProtection: false,
      makeBuildArtifacts: true,
      http: { enable: false },
      ...params
    })
    await app.initServer()
    return app.expressApp
  }

  beforeEach(() => {
    captureLogs.start()
  })

  afterEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  describe('the viewEngine param', () => {
    beforeEach(() => {
      fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    })

    for (const viewEngine of ['html: teddy', ['html: teddy']]) {
      it(`should render a view when it is ${JSON.stringify(viewEngine)}`, async () => {
        const res = await request(await makeApp({ viewEngine })).get('/teddyTest').expect(200)

        assert.ok(res.text.includes('Teddy Test'))
      })
    }

    it('should make the first of several view engines the default one', async () => {
      const app = await makeApp({ viewEngine: ['html: teddy', 'jcs: ../test/util/jcsTemplate'] })

      assert.strictEqual(app.get('view engine'), 'html')
    })

    it('should render a view with a view engine from a file path', async () => {
      const res = await request(await makeApp({ viewEngine: ['jcs: ../test/util/jcsTemplate'] })).get('/jcsTest').expect(200)

      assert.ok(res.text.includes('jcs Test'))
    })

    it('should log an error when it is formatted incorrectly', async () => {
      await makeApp({ viewEngine: ['html: teddy: blah'] })

      assert.ok(captureLogs.peek().includes('Roosevelt Express fatal error: viewEngine param must be formatted as "fileExtension: nodeModule"'))
    })

    it('should log an error with the reason when it names a module that cannot be loaded', async () => {
      fs.outputFileSync(path.join(appDir, 'node_modules/broken-engine/index.js'), "throw new Error('this engine needs a newer node')\n")
      await makeApp({ viewEngine: ['html: broken-engine'] })

      assert.match(captureLogs.peek(), /Failed to register viewEngine.* this engine needs a newer node/)
    })
  })

  describe('the settings that templates get', () => {
    it('should not let a page show the app\'s other settings, even through text that a visitor typed', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/page.html'), '<p>{typed}</p>')
      const app = await makeApp({
        viewEngine: 'html: teddy',
        onServerInit: app => {
          app.set('db', { password: 'hunter2' })
          app.get('router').route('/').get((req, res) => res.render('page', { typed: req.query.typed }))
        }
      })

      for (const tag of ['{settings.db.password}', '{settings.params.appDir}']) {
        const res = await request(app).get('/').query({ typed: tag }).expect(200)
        assert.strictEqual(res.text, `<p>${tag}</p>`)
      }
    })

    it('should be the ones that view engines use, as they are at the time', async () => {
      const app = await makeApp({ viewEngine: 'html: teddy', onServerInit: app => app.set('view options', { layout: 'main' }) })

      assert.deepStrictEqual({ ...app.locals.settings }, {
        views: app.get('views'),
        'view engine': 'html',
        'view cache': app.get('view cache'),
        'view options': { layout: 'main' }
      })
    })
  })

  describe('when makeBuildArtifacts is off', () => {
    const view = path.join(appDir, 'mvc/views/page.html')
    const component = '<time-ago label="yesterday"></time-ago><template id="time-ago"><time>${label}</time></template>' // eslint-disable-line no-template-curly-in-string

    // renders a view with an app started with the params given
    async function render (params) {
      require('teddy').clearTemplates() // it keeps the views it has read
      const app = await makeApp({
        makeBuildArtifacts: false,
        viewEngine: 'html: teddy',
        onServerInit: app => app.get('router').route('/').get((req, res) => res.render('page')),
        ...params
      })
      const res = await request(app).get('/')
      assert.strictEqual(res.status, 200, captureLogs.peek())
      return res.text
    }

    it('should render the views themselves in an app that was never built', async () => {
      fs.outputFileSync(view, '<p>a view</p>')

      assert.strictEqual(await render(), '<p>a view</p>')
      assert.strictEqual(fs.existsSync(path.join(appDir, '.build')), false, 'nothing should have been built')
    })

    it('should render what was built from the views for as long as they have not changed since', async () => {
      fs.outputFileSync(view, component)
      await render({ makeBuildArtifacts: true })
      assert.ok((await render()).includes('data-enhanced'), 'the web component in the view should be the enhanced one')

      fs.outputFileSync(view, '<p>edited</p>')
      assert.strictEqual(await render(), '<p>edited</p>')

      // a view that was added counts as a change too
      await render({ makeBuildArtifacts: true })
      fs.outputFileSync(path.join(appDir, '.build/preprocessed_views/page.html'), '<p>built</p>')
      assert.strictEqual(await render(), '<p>built</p>')
      fs.outputFileSync(path.join(appDir, 'mvc/views/another.html'), '<p>another</p>')
      assert.strictEqual(await render(), '<p>edited</p>')
    })

    it('should notice a view that has changed in a folder that is a symlink', { skip: process.platform === 'win32' && 'windows only lets some users make symlinks to files' }, async () => {
      const shared = path.join(appDir, 'shared/page.html')
      const inShared = { onServerInit: app => app.get('router').route('/').get((req, res) => res.render('folder/page')) }
      fs.outputFileSync(shared, component)
      fs.ensureDirSync(path.dirname(view))
      fs.symlinkSync(path.join(appDir, 'shared'), path.join(appDir, 'mvc/views/folder'))
      fs.symlinkSync(path.join(appDir, 'mvc/views'), path.join(appDir, 'shared/around')) // leads back to the folder it is in
      await render({ ...inShared, makeBuildArtifacts: true })
      assert.ok((await render(inShared)).includes('data-enhanced'))

      fs.outputFileSync(shared, '<p>edited</p>')
      assert.strictEqual(await render(inShared), '<p>edited</p>')
    })

    it('should render what was built in an app that was deployed without its views', async () => {
      fs.outputFileSync(view, '<p>a view</p>')
      await render({ makeBuildArtifacts: true })
      fs.removeSync(path.join(appDir, 'mvc/views'))

      assert.strictEqual(await render(), '<p>a view</p>')
    })

    it('should go on rendering what was built, and say so, when the views have changed since in an app that minifies html attributes', async () => {
      const minifyHtmlAttributes = { enable: true }
      fs.outputFileSync(view, '<p class="a-long-class-name">a view</p>')
      const built = await render({ makeBuildArtifacts: true, minifyHtmlAttributes })
      assert.strictEqual(built.includes('a-long-class-name'), false, `expected the class to be minified, got: ${built}`)

      assert.strictEqual(await render({ minifyHtmlAttributes }), built)
      assert.strictEqual(captureLogs.peek().includes('as they were when they were last built'), false, 'there is nothing to say while they are the same')

      fs.outputFileSync(view, '<p class="a-long-class-name">edited</p>')
      assert.strictEqual(await render({ minifyHtmlAttributes }), built)
      assert.ok(captureLogs.peek().includes('as they were when they were last built'), 'it should say why the edit is not showing up')
    })
  })
})
