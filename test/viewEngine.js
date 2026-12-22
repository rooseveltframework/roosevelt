const { describe, it, beforeEach, afterEach } = require('node:test')
const captureLogs = require('./util/captureLogs')
const fs = require('fs-extra')
const path = require('path')
const assert = require('assert')
const axios = require('axios')
const request = require('supertest')
const roosevelt = require('../roosevelt')

describe('view engines', () => {
  // global vars the tests will need
  const context = {}
  const appDir = path.join(__dirname, 'app/viewEngine')
  beforeEach((t, done) => {
    captureLogs.start()
    done()
  })

  // hands the test what the app has logged so far; collecting keeps running until the test ends, so anything logged afterwards is not printed
  function finish (cb) {
    cb(captureLogs.peek())
  }

  // quit the roosevelt app if it hasn't killed itself already and delete the test app
  afterEach(async () => {
    const server = context.app?.get('httpServer')
    if (server?.listening) {
      await new Promise(resolve => {
        server.close(resolve)
        server.closeAllConnections?.()
      })
    }
    context.app = undefined
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should render the teddy test page', (t, done) => {
    (async () => {
      let pass = false
      fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
      const rooseveltApp = roosevelt({
        logging: { methods: { http: false } }, // morgan writes straight to the console rather than through roosevelt's logger, so it cannot be collected and would print during the run
        http: { port: 30134 },
        appDir,
        expressSession: false,
        makeBuildArtifacts: true,
        viewEngine: [
          'html: teddy'
        ],
        onServerStart: app => {
          context.app = app
        }
      })
      await rooseveltApp.startServer()
      try {
        const res = await axios.get(`http://localhost:${context.app.get('params').http.port}/teddyTest`)
        if (res.status === 200 && res.data.includes('Teddy Test')) pass = true
        else pass = false
      } catch (err) {}
      finish(capturedLogs => {
        if (pass) done()
        else done(new Error('server did not properly respond to the request'))
      })
    })()
  })

  it('should be able to set the viewEngine if it was just a string', (t, done) => {
    (async () => {
      let pass = false
      fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
      const rooseveltApp = roosevelt({
        logging: { methods: { http: false } }, // morgan writes straight to the console rather than through roosevelt's logger, so it cannot be collected and would print during the run
        http: { port: 30135 },
        appDir,
        expressSession: false,
        makeBuildArtifacts: true,
        viewEngine: 'html: teddy',
        onServerStart: app => {
          context.app = app
        }
      })
      await rooseveltApp.startServer()
      try {
        const res = await axios.get(`http://localhost:${context.app.get('params').http.port}/teddyTest`)
        if (res.status === 200 && res.data.includes('Teddy Test')) pass = true
        else pass = false
      } catch (err) {}
      finish(capturedLogs => {
        if (pass) done()
        else done(new Error('server did not properly respond to the request'))
      })
    })()
  })

  it('should make the first of several view engines the default one', (t, done) => {
    (async () => {
      let pass = false
      fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
      const rooseveltApp = roosevelt({
        logging: { methods: { http: false } }, // morgan writes straight to the console rather than through roosevelt's logger, so it cannot be collected and would print during the run
        http: { port: 30136 },
        appDir,
        expressSession: false,
        makeBuildArtifacts: true,
        viewEngine: [
          'html: teddy',
          'jcs: ../test/util/jcsTemplate'
        ],
        onServerStart: app => {
          context.app = app
        }
      })
      await rooseveltApp.startServer()
      finish(capturedLogs => {
        if (context.app.get('view engine') === 'html') pass = true
        else pass = false
        if (pass) done()
        else done(new Error('view engine not set correctly'))
      })
    })()
  })

  it('should render the jcs test page with a view engine from a file path', (t, done) => {
    (async () => {
      let pass = false
      fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
      const rooseveltApp = roosevelt({
        logging: { methods: { http: false } }, // morgan writes straight to the console rather than through roosevelt's logger, so it cannot be collected and would print during the run
        http: { port: 30137 },
        appDir,
        expressSession: false,
        makeBuildArtifacts: true,
        viewEngine: [
          'jcs: ../test/util/jcsTemplate'
        ],
        onServerStart: app => {
          context.app = app
        }
      })
      await rooseveltApp.startServer()
      try {
        const res = await axios.get(`http://localhost:${context.app.get('params').http.port}/jcsTest`)
        if (res.status === 200 && res.data.includes('jcs Test')) pass = true
        else pass = false
      } catch (err) {}
      finish(capturedLogs => {
        if (pass) done()
        else done(new Error('server did not properly respond to the request'))
      })
    })()
  })

  it('should log an error if the viewEngine parameter is formatted incorrectly', (t, done) => {
    (async () => {
      let pass = false
      fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
      const rooseveltApp = roosevelt({
        logging: { methods: { http: false } }, // morgan writes straight to the console rather than through roosevelt's logger, so it cannot be collected and would print during the run
        http: { port: 30138 },
        appDir,
        expressSession: false,
        makeBuildArtifacts: true,
        viewEngine: [
          'html: teddy: blah'
        ],
        onServerStart: app => {
          context.app = app
        }
      })
      await rooseveltApp.startServer()
      finish(capturedLogs => {
        if (capturedLogs.includes('Roosevelt Express fatal error: viewEngine param must be formatted as "fileExtension: nodeModule"')) pass = true
        else pass = false
        if (pass) done()
        else done(new Error('view engine not set correctly'))
      })
    })()
  })

  it('should log an error if the viewEngine parameter names a module that cannot be loaded', (t, done) => {
    (async () => {
      let pass = false
      fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
      const rooseveltApp = roosevelt({
        logging: { methods: { http: false } }, // morgan writes straight to the console rather than through roosevelt's logger, so it cannot be collected and would print during the run
        http: { port: 30139 },
        appDir,
        expressSession: false,
        makeBuildArtifacts: true,
        viewEngine: [
          'html: teddyza'
        ],
        onServerStart: app => {
          context.app = app
        }
      })
      await rooseveltApp.startServer()
      finish(capturedLogs => {
        if (capturedLogs.includes('Failed to register viewEngine')) pass = true
        else pass = false
        if (pass) done()
        else done(new Error('view engine not set correctly'))
      })
    })()
  })

  // building makes copies of the views and changes them, so what is rendered is the copies when there are any, and there may be none, or old ones, when an app is started without building
  describe('when makeBuildArtifacts is off', () => {
    const view = path.join(appDir, 'mvc/views/page.html')

    // renders a view with an app started with the params given
    async function render (params) {
      require('teddy').clearTemplates() // teddy keeps the views it has read for as long as the process runs, and an app is only ever started once in a process outside of tests
      const app = roosevelt({
        logging: { methods: { http: false } },
        appDir,
        mode: 'production',
        expressSession: false,
        csrfProtection: false,
        makeBuildArtifacts: false,
        viewEngine: 'html: teddy',
        http: { enable: false },
        https: { enable: false },
        onServerInit: app => app.get('router').route('/').get((req, res) => res.render('page')),
        ...params
      })
      await app.initServer()
      const res = await request(app.expressApp).get('/')
      assert.strictEqual(res.status, 200, `expected the view to be found, got: ${captureLogs.peek()}`)
      return res.text
    }

    it('should render the views themselves in an app that was never built', async () => {
      fs.outputFileSync(view, '<p>a view</p>')

      assert.strictEqual(await render(), '<p>a view</p>')
      assert.strictEqual(fs.pathExistsSync(path.join(appDir, '.build')), false, 'nothing should have been built')
    })

    it('should render what was built from the views for as long as they have not changed since', async () => {
      fs.outputFileSync(view, '<time-ago label="yesterday"></time-ago><template id="time-ago"><time>${label}</time></template>') // eslint-disable-line no-template-curly-in-string
      await render({ makeBuildArtifacts: true })

      assert.ok((await render()).includes('data-enhanced'), 'the web component in the view should be the enhanced one')

      fs.outputFileSync(view, '<p>edited</p>')
      assert.strictEqual(await render(), '<p>edited</p>')

      // something as small as another view being there means it is not what was built
      await render({ makeBuildArtifacts: true })
      fs.outputFileSync(path.join(appDir, '.build/preprocessed_views/page.html'), '<p>built</p>')
      assert.strictEqual(await render(), '<p>built</p>')
      fs.outputFileSync(path.join(appDir, 'mvc/views/another.html'), '<p>another</p>')
      assert.strictEqual(await render(), '<p>edited</p>')
    })

    it('should notice a view that has changed in a folder that is a symlink', { skip: process.platform === 'win32' && 'windows only lets some users make symlinks to files' }, async () => {
      const shared = path.join(appDir, 'shared/page.html')
      const inShared = { onServerInit: app => app.get('router').route('/').get((req, res) => res.render('folder/page')) }
      fs.outputFileSync(shared, '<time-ago label="yesterday"></time-ago><template id="time-ago"><time>${label}</time></template>') // eslint-disable-line no-template-curly-in-string
      fs.ensureDirSync(path.dirname(view))
      fs.symlinkSync(path.join(appDir, 'shared'), path.join(appDir, 'mvc/views/folder'))
      fs.symlinkSync(path.join(appDir, 'mvc/views'), path.join(appDir, 'shared/around')) // which leads back to where it is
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

    // the css and js that were built have the shorter names in them, which only the views that were built with them do too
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
