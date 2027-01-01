const { describe, it, after, afterEach, beforeEach } = require('node:test')

const assert = require('assert')
const path = require('path')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')
const { editUntil, stopWatching } = require('./util/watching')
const { pagesAffectedBy } = require('../lib/watchStatics')

describe('narrowing a statics rebuild to the pages that changed', () => {
  const appDir = path.join(__dirname, 'app/watchStaticsPages')
  const context = {}

  const appConfig = {
    appDir,
    logging: { methods: { http: false, info: false, warn: false, error: false, verbose: false } },
    makeBuildArtifacts: true,
    csrfProtection: false,
    expressSession: false,
    htmlValidator: { enable: false },
    frontendReload: { enable: false },
    viewEngine: 'html: teddy',
    http: { enable: false },
    https: { enable: false },
    mode: 'development'
  }

  let stamp // every page shows this value, so the pages that show a new one were rendered again
  let rebuilds // the files reported to each rebuild

  // returns a page that was built
  function built (page) {
    return fs.readFileSync(path.join(appDir, 'public', page), 'utf8')
  }

  // describes both pages and what was rebuilt, for when a test fails
  function describePages () {
    return `a.html: ${built('a.html')}, b.html: ${built('b.html')}, files that were rebuilt: ${JSON.stringify(rebuilds)}`
  }

  // macOS's file events can report a folder roosevelt just made the views in as one of its own files, and roosevelt renders every page for a file it cannot place, since any of them could have used it. when a rebuild reported a file that does not exist, the pages were rendered again for that reason and not for the edit being tested, so they are not evidence either way. the pagesAffectedBy tests below check the decisions themselves, without a watcher in the way
  function strayEvent () {
    return rebuilds.flat().some(file => !fs.existsSync(file))
  }

  // builds the site with a stamp, and starts watching its files
  async function startWithStamp (initial, config) {
    stamp = initial
    rebuilds = []
    const app = roosevelt({
      ...appConfig,
      onBeforeStatics: app => { app.get('htmlModels')['*'] = { stamp } },
      onStaticsRebuilt: (app, files) => rebuilds.push(files),
      ...config
    })
    context.app = app.expressApp
    await app.initServer()
    require('../lib/watchStatics')(app.expressApp)
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.outputFileSync(path.join(appDir, 'statics/pages/a.html'), '<p>a</p><p>{stamp}</p>')
    fs.outputFileSync(path.join(appDir, 'statics/pages/b.html'), '<p>b</p><p>{stamp}</p>')
    fs.outputFileSync(path.join(appDir, 'statics/pages/shared.html'), '<!--! roosevelt-blocklist -->\n<p>shared</p>')
    fs.outputFileSync(path.join(appDir, 'statics/css/main.css'), 'p { color: red; }')
  })

  afterEach(() => stopWatching(context.app))

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should render only the page whose source changed', async () => {
    await startWithStamp('first')
    assert.ok(built('a.html').includes('first'), `expected the first build to use the model, got: ${built('a.html')}`)
    assert.ok(built('b.html').includes('first'))

    stamp = 'second'
    const rebuilt = await editUntil(path.join(appDir, 'statics/pages/a.html'), '<p>a edited</p><p>{stamp}</p>', () => built('a.html').includes('second'))
    assert.ok(rebuilt, `expected the edited page to be rendered again. ${describePages()}`)
    if (!strayEvent()) assert.ok(built('b.html').includes('first'), `expected the other page to be left as it was. ${describePages()}`)
  })

  it('should render every page when a template they share changes', async () => {
    await startWithStamp('first')

    stamp = 'second'
    const rebuilt = await editUntil(path.join(appDir, 'statics/pages/shared.html'), '<!--! roosevelt-blocklist -->\n<p>shared, edited</p>', () => built('a.html').includes('second') && built('b.html').includes('second'))
    assert.ok(rebuilt, `expected both pages to be rendered again. ${describePages()}`)
  })

  it('should render no pages when the change was to something no page is built from', async () => {
    await startWithStamp('first', { incrementalBuilds: false })

    stamp = 'second'
    const rebuilt = await editUntil(path.join(appDir, 'statics/css/main.css'), 'p { color: blue; }', () => rebuilds.length > 0)
    assert.ok(rebuilt, 'expected the edit to trigger a rebuild')
    if (!strayEvent()) assert.ok(built('a.html').includes('first') && built('b.html').includes('first'), `expected the pages to be left as they were. ${describePages()}`)
  })

  it('should render every page when a layout in the views changes', async () => {
    fs.outputFileSync(path.join(appDir, 'mvc/views/layout.html'), '<p>layout</p>')
    await startWithStamp('first', { incrementalBuilds: false })

    stamp = 'second'
    const rebuilt = await editUntil(path.join(appDir, 'mvc/views/layout.html'), '<p>layout, edited</p>', () => built('a.html').includes('second') && built('b.html').includes('second'))
    assert.ok(rebuilt, `expected both pages to be rendered again. ${describePages()}`)
  })

  it('should render every page when a file in an additional watched path changes', async () => {
    fs.outputFileSync(path.join(appDir, 'content/post.md'), 'one')
    await startWithStamp('first', { incrementalBuilds: false, watchStatics: { additionalPaths: ['content'] } })

    stamp = 'second'
    const rebuilt = await editUntil(path.join(appDir, 'content/post.md'), 'two', () => built('a.html').includes('second') && built('b.html').includes('second'))
    assert.ok(rebuilt, `expected both pages to be rendered again. ${describePages()}`)
  })

  it('should render the page a changed model belongs to', async () => {
    fs.outputFileSync(path.join(appDir, 'statics/pages/a.js'), "module.exports = () => ({ label: 'one' })\n")
    await startWithStamp('first')

    stamp = 'second'
    const rebuilt = await editUntil(path.join(appDir, 'statics/pages/a.js'), "module.exports = () => ({ label: 'two' })\n", () => built('a.html').includes('second'))
    assert.ok(rebuilt, `expected the model's page to be rendered again. ${describePages()}`)
    if (!strayEvent()) assert.ok(built('b.html').includes('first'), `expected the other page to be left as it was. ${describePages()}`)
  })

  it('should render every page when a model that belongs to no one page changes', async () => {
    fs.outputFileSync(path.join(appDir, 'statics/pages/models/shared.js'), "module.exports = () => ({ label: 'one' })\n")
    await startWithStamp('first')

    stamp = 'second'
    const rebuilt = await editUntil(path.join(appDir, 'statics/pages/models/shared.js'), "module.exports = () => ({ label: 'two' })\n", () => built('a.html').includes('second') && built('b.html').includes('second'))
    assert.ok(rebuilt, `expected both pages to be rendered again. ${describePages()}`)
  })

  it('should give the pages the new data when a module their models require changes', async () => {
    fs.outputFileSync(path.join(appDir, 'statics/pages/a.html'), '<p>{text}</p>')
    fs.outputFileSync(path.join(appDir, 'statics/pages/a.js'), "module.exports = require('./lib/between')\n")
    fs.outputFileSync(path.join(appDir, 'statics/pages/lib/between.js'), "module.exports = { text: require('./data').text }\n")
    fs.outputFileSync(path.join(appDir, 'statics/pages/lib/data.js'), "module.exports = { text: 'one' }\n")
    fs.outputFileSync(path.join(appDir, 'statics/pages/lib/connection.js'), 'global.rooseveltTestConnections = (global.rooseveltTestConnections || 0) + 1\n')
    fs.outputFileSync(path.join(appDir, 'statics/pages/b.js'), "require('./lib/connection')\nmodule.exports = {}\n")
    await startWithStamp('first')
    assert.ok(built('a.html').includes('one'), `got: ${built('a.html')}`)

    const rebuilt = await editUntil(path.join(appDir, 'statics/pages/lib/data.js'), "module.exports = { text: 'two' }\n", () => built('a.html').includes('two'))
    assert.ok(rebuilt, `expected the page to be given the new data. ${describePages()}`)
    assert.strictEqual(global.rooseveltTestConnections, 1, 'a module that has nothing to do with the edit should not be loaded again')
    delete global.rooseveltTestConnections
  })

  // builds the site without watching its files
  async function appForDecisions (config) {
    fs.outputFileSync(path.join(appDir, 'statics/pages/a.js'), "module.exports = () => ({ label: 'one' })\n")
    const app = roosevelt({ ...appConfig, ...config })
    context.app = app.expressApp
    await app.initServer()
    return app.expressApp
  }

  const inStatics = file => path.join(appDir, 'statics', file)

  it('should attribute an edited page to itself', async () => {
    const app = await appForDecisions()

    assert.deepStrictEqual(pagesAffectedBy(app, [inStatics('pages/a.html')]), ['a.html'])
  })

  it('should attribute an edited model to the page beside it', async () => {
    const app = await appForDecisions()

    assert.deepStrictEqual(pagesAffectedBy(app, [inStatics('pages/a.js')]), ['a.html'])
  })

  it('should attribute an edited model that another model requires to every page', async () => {
    fs.outputFileSync(path.join(appDir, 'statics/pages/b.js'), "module.exports = require('./a')\n")
    const app = await appForDecisions()

    assert.strictEqual(pagesAffectedBy(app, [inStatics('pages/a.js')]), undefined)
    assert.deepStrictEqual(pagesAffectedBy(app, [inStatics('pages/b.js')]), ['b.html'], 'the one that requires it still belongs to its own page only')
  })

  it('should attribute an edited template that is not a page to every page', async () => {
    const app = await appForDecisions()

    assert.strictEqual(pagesAffectedBy(app, [inStatics('pages/shared.html')]), undefined)
  })

  it('should attribute an edited stylesheet to no page', async () => {
    const app = await appForDecisions()

    assert.deepStrictEqual(pagesAffectedBy(app, [inStatics('css/main.css')]), [])
  })

  it('should attribute an edited view to every page', async () => {
    const app = await appForDecisions()

    assert.strictEqual(pagesAffectedBy(app, [path.join(appDir, 'mvc/views/layout.html')]), undefined)
  })

  it('should attribute an edit in an additional watched path to every page', async () => {
    const app = await appForDecisions({ watchStatics: { additionalPaths: ['content'] } })

    assert.strictEqual(pagesAffectedBy(app, [path.join(appDir, 'content/post.md')]), undefined)
  })

  it('should attribute an edit in an additional watched path inside the statics to every page', async () => {
    const app = await appForDecisions({ watchStatics: { additionalPaths: ['statics/content'] } })

    assert.strictEqual(pagesAffectedBy(app, [inStatics('content/post.md')]), undefined)
    assert.deepStrictEqual(pagesAffectedBy(app, [inStatics('css/main.css')]), [])
  })

  it('should name a nested page with forward slashes, which is how the allowlist names it', async () => {
    const app = await appForDecisions({ html: { allowlist: ['nested/*'] } })
    fs.outputFileSync(inStatics('pages/nested/c.html'), '<p>c</p>')

    assert.deepStrictEqual(pagesAffectedBy(app, [inStatics('pages/nested/c.html')]), ['nested/c.html'])
  })

  it('should render every page for a path it cannot place under anything it watches', async () => {
    const app = await appForDecisions()

    assert.strictEqual(pagesAffectedBy(app, [path.join(appDir, 'somewhere/else.html')]), undefined)
  })
})
