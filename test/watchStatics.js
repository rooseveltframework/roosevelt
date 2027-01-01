const { describe, it, after, afterEach, beforeEach } = require('node:test')

const assert = require('assert')
const path = require('path')
const { setTimeout: wait } = require('timers/promises')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')
const { generateCert } = require('./util/generateTestCerts')
const { connect, openPage } = require('./util/liveReload')
const { editUntil, stopWatching } = require('./util/watching')

describe('watching statics', () => {
  const appDir = path.join(__dirname, 'app/watchStatics')
  const page = path.join(appDir, 'statics/pages/index.html')
  const builtPage = path.join(appDir, 'public/index.html')
  const context = {}

  const appConfig = {
    appDir,
    logging: {
      methods: {
        http: false,
        info: false,
        warn: false,
        error: false,
        verbose: false
      }
    },
    makeBuildArtifacts: true,
    csrfProtection: false,
    expressSession: false,
    htmlValidator: { enable: false },
    frontendReload: { enable: false },
    viewEngine: 'html: teddy',
    http: { enable: false },
    https: { enable: false }
  }

  // builds an app that has a page, and starts watching its files
  async function start (config) {
    const app = roosevelt({ ...appConfig, ...config })
    context.app = app.expressApp
    await app.initServer()
    require('../lib/watchStatics')(app.expressApp)
    return app
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.outputFileSync(page, '<p>before</p>')
  })

  afterEach(() => stopWatching(context.app))

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should rebuild a static page when its source changes', async () => {
    await start({ mode: 'development' })
    assert.ok(fs.readFileSync(builtPage, 'utf8').includes('before'))

    const rebuilt = await editUntil(page, '<p>after</p>', () => fs.readFileSync(builtPage, 'utf8').includes('after'))
    assert.ok(rebuilt, `expected the page to be rebuilt, got: ${fs.readFileSync(builtPage, 'utf8')}`)
  })

  it('should fire onStaticsRebuilt with the files that changed', async () => {
    const rebuilds = []
    await start({ mode: 'development', onStaticsRebuilt: (app, files) => rebuilds.push(files) })

    const fired = await editUntil(page, '<p>after</p>', () => rebuilds.length > 0)
    assert.ok(fired, 'expected onStaticsRebuilt to fire')
    assert.ok(rebuilds[0].some(file => file.endsWith('index.html')), `expected the edited file to be reported, got ${JSON.stringify(rebuilds[0])}`)
  })

  it('should not rebuild once it stops watching, even for an edit it had already noticed', async () => {
    let rebuilds = 0
    await start({ mode: 'development', watchStatics: { debounce: 1500 }, onStaticsRebuilt: () => rebuilds++ })

    // roosevelt's watcher has seen the edit once this one has, since it was started first
    let probed = false
    const probe = fs.watch(path.join(appDir, 'statics'), { recursive: true }, (event, file) => {
      if (file?.endsWith('index.html')) probed = true
    })
    const noticed = await editUntil(page, '<p>after</p>', () => probed)
    probe.close()
    assert.ok(noticed, 'expected the edit to be noticed before the watchers were closed')
    assert.strictEqual(rebuilds, 0, 'expected the debounce to still be waiting when the watchers were closed')
    await stopWatching(context.app)
    await wait(2500)

    assert.strictEqual(rebuilds, 0, 'expected no rebuild after the watchers were closed')
    assert.ok(fs.readFileSync(builtPage, 'utf8').includes('before'))
  })

  it('should not watch in production mode', async () => {
    await start({ mode: 'production' })
    assert.strictEqual(context.app.get('staticsWatchers'), undefined)
  })

  it('should not watch when the feature is disabled', async () => {
    await start({ mode: 'development', watchStatics: { enable: false } })
    assert.strictEqual(context.app.get('staticsWatchers'), undefined)
  })

  it('should not watch when roosevelt is not building static files', async () => {
    await start({ mode: 'development', makeBuildArtifacts: false })
    assert.strictEqual(context.app.get('staticsWatchers'), undefined)
  })

  it('should watch a path the app names on top of its own', async () => {
    const dataFile = path.join(appDir, 'contentSource/data.json')
    fs.outputFileSync(dataFile, '{}')
    const rebuilds = []
    await start({
      mode: 'development',
      watchStatics: { additionalPaths: ['contentSource'] },
      onStaticsRebuilt: (app, files) => rebuilds.push(files)
    })

    const fired = await editUntil(dataFile, '{ "edited": true }', () => rebuilds.flat().includes(dataFile))
    assert.ok(fired, `expected an edit to the extra path to rebuild, got ${JSON.stringify(rebuilds)}`)
  })

  it('should keep running when a watcher reports an error', async () => {
    await start({ mode: 'development' })
    const warnings = []
    context.app.get('logger').warn = (...args) => warnings.push(args.join(' '))

    // windows reports an error when a watched folder is deleted
    const [watcher] = context.app.get('staticsWatchers')
    assert.doesNotThrow(() => watcher.emit('error', Object.assign(new Error('EPERM: operation not permitted, watch'), { code: 'EPERM' })))
    assert.ok(warnings.some(warning => warning.includes('stopped watching') && warning.includes('EPERM')), `expected a warning about the watcher, got ${JSON.stringify(warnings)}`)
  })

  it('should keep serving after a rebuild fails', async () => {
    let builds = 0
    await start({ mode: 'development', onBeforeStatics: () => builds++ })
    const buildsBefore = builds

    const failed = await editUntil(page, '<if>', () => builds > buildsBefore)
    assert.ok(failed, 'expected the bad save to be picked up and attempted')

    const recovered = await editUntil(page, '<p>recovered</p>', () => fs.readFileSync(builtPage, 'utf8').includes('recovered'))
    assert.ok(recovered, 'expected a later save to rebuild after a failed one')
  })

  it('should close the browser reload connections of every server after a rebuild, which makes the pages connect again', async () => {
    const app = roosevelt({
      ...appConfig,
      mode: 'development',
      frontendReload: { enable: true },
      http: { enable: true, port: 30150 },
      https: { enable: true, port: 30151, options: await generateCert('localhost') }
    })
    context.app = app.expressApp
    await app.startServer()

    try {
      const closed = []
      for (const origin of ['http://localhost:30150', 'https://localhost:30151']) {
        const { socket, answer } = await connect(origin)
        assert.match(answer, /101 Switching Protocols/)
        socket.on('close', () => closed.push(origin))
      }
      assert.ok(await editUntil(page, '<p>after</p>', () => closed.length === 2), `expected both connections to be closed once the rebuild finished, got ${JSON.stringify(closed)}`)
    } finally {
      await app.stopServer({ persistProcess: true })
    }
  })

  for (const routePrefix of ['', '/prefix']) {
    it(`should reload the page when a static file is edited${routePrefix && ' in an app with a routePrefix'}`, async () => {
      fs.outputFileSync(page, '<body><p>before</p></body>') // the reload script goes at the end of the body
      const app = roosevelt({ ...appConfig, routePrefix, mode: 'development', frontendReload: { enable: true }, http: { enable: true, port: 30150 } })
      context.app = app.expressApp
      await app.startServer()

      let openedPage
      try {
        openedPage = await openPage(`http://localhost:30150${routePrefix}/`)
        assert.ok(openedPage.html.includes('before'))
        assert.ok(await editUntil(page, '<body><p>after</p></body>', () => openedPage.html.includes('after')), `expected the page to reload and show the edit, but it reloaded ${openedPage.reloads} times and shows: ${openedPage.html}`)
      } finally {
        openedPage?.close()
        await app.stopServer({ persistProcess: true })
      }
    })
  }

  it('should close its watchers when the app shuts down', async () => {
    const app = roosevelt({ ...appConfig, mode: 'development', http: { enable: true, port: 30150 } })
    context.app = app.expressApp
    await app.startServer()
    const watchers = context.app.get('staticsWatchers')
    await app.stopServer({ persistProcess: true })

    assert.ok(watchers.length > 0)
    assert.strictEqual(context.app.get('staticsWatchers'), null)
  })

  // edits a file and then a page, and returns the files that were reported
  async function editBeforePage (file) {
    const rebuilds = []
    await start({ mode: 'development', onStaticsRebuilt: (app, files) => rebuilds.push(...files) })
    fs.outputFileSync(path.join(appDir, file), 'edited')
    assert.ok(await editUntil(page, '<p>after</p>', () => rebuilds.includes(page)), 'expected the page edit to be picked up')
    return [...new Set(rebuilds)]
  }

  it('should not rebuild for a file the app would not commit, such as the .DS_Store macos leaves behind', async () => {
    assert.deepStrictEqual(await editBeforePage('statics/.DS_Store'), [page])
  })

  it('should not rebuild for anything inside a folder the app gitignores', async () => {
    fs.outputFileSync(path.join(appDir, '.gitignore'), 'scratch\n')
    assert.deepStrictEqual(await editBeforePage('statics/scratch/notes.html'), [page])
  })

  it('should rebuild for a folder that has the same name as a gitignored one in another place', async () => {
    fs.outputFileSync(path.join(appDir, '.gitignore'), 'public/css\n')
    const rebuilds = []
    fs.outputFileSync(path.join(appDir, 'statics/css/main.css'), 'p { color: red; }')
    await start({ mode: 'development', onStaticsRebuilt: (app, files) => rebuilds.push(...files) })
    const stylesheet = path.join(appDir, 'statics/css/main.css')

    assert.ok(await editUntil(stylesheet, 'p { color: blue; }', () => rebuilds.includes(stylesheet)), `expected the stylesheet to be reported, got ${JSON.stringify(rebuilds)}`)
  })
})
