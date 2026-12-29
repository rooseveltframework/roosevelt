const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const express = require('express')
const nodeFs = require('fs')
const path = require('path')
const captureLogs = require('./util/captureLogs')
const closeServers = require('./util/closeServers')
const fs = require('./util/fs')
const httpRequest = require('./util/httpRequest')
const expressVersion = require('../lib/tools/expressVersion')
const roosevelt = require('../roosevelt')

describe('routing', () => {
  const appDir = path.join(__dirname, 'app/routing')
  const url = 'http://localhost:30130'
  const catchAll = expressVersion(appDir) >= 5 ? '*all' : '*'
  let app

  const writeController = (file, source) => fs.outputFileSync(path.join(appDir, 'mvc/controllers', file), `module.exports = router => { ${source} }\n`)
  const get = async path => (await httpRequest(`${url}${path}`)).data

  async function start (options) {
    app = roosevelt({
      appDir,
      logging: { methods: { http: false } },
      http: { port: 30130 },
      csrfProtection: false,
      expressSession: false,
      frontendReload: { enable: false },
      ...options
    })
    await app.startServer()
  }

  beforeEach(() => {
    captureLogs.start()
  })

  afterEach(async () => {
    await closeServers(app?.expressApp)
    app = undefined
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should respond to a route handled in a controller file', async () => {
    fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    await start()

    assert.ok((await get('/HTMLTest')).includes('TitleX'))
  })

  it('should load controllers in subfolders', async () => {
    writeController('nested/folder/page.js', "router.get('/nested', (req, res) => res.send('nested page'))")
    await start()

    assert.strictEqual(await get('/nested'), 'nested page')
  })

  it('should load controllers from a folder that fs.access cannot see, such as one in the asar archive of an Electron app', async () => {
    writeController('page.js', "router.get('/page', (req, res) => res.send('a page'))")
    const { access, accessSync } = nodeFs
    const missing = new Error('ENOENT')
    nodeFs.access = (file, ...args) => args.at(-1)(missing)
    nodeFs.accessSync = () => { throw missing }
    try {
      await start()
    } finally {
      Object.assign(nodeFs, { access, accessSync })
    }

    assert.strictEqual(await get('/page'), 'a page')
  })

  it('should skip a file in the controllers folder that is not a controller', async () => {
    fs.copySync(path.join(__dirname, './util/faviconTest.ico'), path.join(appDir, 'mvc/controllers/faviconTest.ico'))
    await start()

    const logs = captureLogs.peek()
    assert.ok(logs.includes('Roosevelt Express HTTP server listening on port 30130 (production mode)'))
    assert.ok(!logs.includes('failed to load controller file'), logs)
  })

  it('should respond to a request for a public file', async () => {
    fs.outputFileSync(path.join(appDir, 'public/text/hello.txt'), 'hello world')
    await start()

    assert.strictEqual(await get('/text/hello.txt'), 'hello world')
  })

  it('should serve routes and public files under the routePrefix only', async () => {
    writeController('page.js', "router.get('/page', (req, res) => res.send('a page'))")
    fs.outputFileSync(path.join(appDir, 'public/text/hello.txt'), 'hello world')
    await start({ routePrefix: 'foo' })

    assert.strictEqual(await get('/foo/page'), 'a page')
    assert.strictEqual(await get('/foo/text/hello.txt'), 'hello world')
    for (const path of ['/page', '/text/hello.txt']) assert.strictEqual((await httpRequest(`${url}${path}`)).status, 404, path)
  })

  it('should use the method that the X-HTTP-Method-Override header of a POST request names', async () => {
    await start({
      onServerInit: app => {
        for (const method of ['get', 'post', 'delete']) app.get('router')[method]('/override', (req, res) => res.send(`${req.method}, sent as ${req.originalMethod}`))
      }
    })

    for (const [method, header, expected] of [
      ['POST', 'DELETE', 'DELETE, sent as POST'],
      ['POST', 'delete, PUT', 'DELETE, sent as POST'],
      ['POST', 'NOT-A-METHOD', 'POST, sent as POST'],
      ['GET', 'DELETE', 'GET, sent as GET']
    ]) {
      const { data, headers } = await httpRequest(`${url}/override`, { method, headers: { 'X-HTTP-Method-Override': header } })
      assert.strictEqual(data, expected, header)
      assert.strictEqual(/X-HTTP-Method-Override/i.test(headers.vary), method === 'POST', headers.vary)
    }
  })

  it('should only redirect to addresses on the site with redirectLocal, and to the home page instead of any other', async () => {
    writeController('redirects.js', "router.post('/go', (req, res) => res.redirectLocal(...req.body))")
    const go = async (args, host = 'example.com:8080') => {
      const { status, headers } = await httpRequest(`${url}${app.expressApp.get('routePrefix')}/go`, { method: 'POST', headers: { host, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
      return `${status} ${headers.location}`
    }
    await start()

    assert.strictEqual(await go(['/a/B?c=/d#e']), '302 /a/B?c=/d#e')
    assert.strictEqual(await go([303, '/a']), '303 /a')
    for (const [address, destination] of Object.entries({
      'a/b?c=d': '/a/b?c=d',
      '': '/',
      '/caf\u00e9': '/caf%C3%A9',
      '/a\r\nSet-Cookie: b=c': '/aSet-Cookie:%20b=c',
      'http://example.com:8080/a?b#c': '/a?b#c',
      'https://example.com:8080': '/'
    })) assert.strictEqual(await go([address]), `302 ${destination}`, address)

    // browsers read a backslash as a slash, and skip tabs and line breaks
    for (const address of ['https://example.org/a', 'https://example.com/a', '//example.org/a', '/\\example.org/a', '\\\\example.org/a', '\t//example.org/a', '/\n/example.org/a', './/example.org/a', '%2e//example.org/a', 'a/..//example.org/a', 'https://example.com:8080@example.org/a', 'javascript:alert(1)', 'mailto:a@example.org', '//', undefined, null, 5, ['/a'], { a: '/a' }]) assert.strictEqual(await go([address]), '302 /', address)
    assert.strictEqual(await go([303, null]), '303 /')
    assert.strictEqual(await go(['/a'], 'not a host'), '302 /')

    await closeServers(app.expressApp)
    await start({ routePrefix: 'shop' })
    assert.strictEqual(await go(['//example.org/a']), '302 /shop/')
    assert.strictEqual(await go(['/shop/a']), '302 /shop/a')
  })

  it('should load controllers with a route that has more than one path, or a regular expression for a path', async () => {
    writeController('array.js', "router.route(['/x', '/y']).get((req, res) => res.send('array'))")
    writeController('pattern.js', "router.get(/^\\/post-[0-9]+$/, (req, res) => res.send('pattern'))")
    writeController('zlast.js', "router.route('/last').get((req, res) => res.send('last'))")
    await start({ mode: 'development' })

    assert.ok(!captureLogs.peek().includes('failed to load'), captureLogs.peek())
    for (const [path, expected] of [['/x', 'array'], ['/y', 'array'], ['/post-12', 'pattern'], ['/last', 'last']]) assert.strictEqual(await get(path), expected, path)

    // the 404 page lists the routes in development mode
    const missing = await httpRequest(`${url}/post-none`)
    assert.strictEqual(missing.status, 404)
    assert.ok(missing.data.includes('<title>404 Not Found</title>'))
    assert.ok(missing.data.includes('<li>/x,/y (GET)</li>'), missing.data)
  })

  it('should use a catch-all route of the app\'s own that has more than one path instead of the default 404 page', async () => {
    writeController('all.js', `router.route(['/gone', '${catchAll}']).get((req, res) => res.status(404).send('nothing here'))`)
    writeController('zlast.js', "router.route('/last').get((req, res) => res.send('last'))")
    await start()

    assert.strictEqual(await get('/last'), 'last', 'the catch-all route should come after the others')
    for (const path of ['/gone', '/never-was']) assert.strictEqual(await get(path), 'nothing here', path)
  })

  it('should put every other route ahead of the app\'s catch-all routes, and keep those in order', async () => {
    for (const name of ['a', 'b', 'c']) writeController(`${name}.js`, `router.get('${catchAll}', (req, res, next) => req.path === '/${name}' || '${name}' === 'c' ? res.send('catch-all ${name}') : next())`)
    for (const name of ['x', 'y', 'z']) writeController(`${name}.js`, `router.get('/${name}', (req, res) => res.send('page ${name}'))`)
    await start({ onServerInit: app => app.get('router').get('/late', (req, res) => res.send('page late')) })

    for (const name of ['x', 'y', 'z', 'late']) assert.strictEqual(await get(`/${name}`), `page ${name}`)
    for (const name of ['a', 'b', 'c']) assert.strictEqual(await get(`/${name}`), `catch-all ${name}`)
  })

  it('should list the app\'s routes in the routes variable, including ones added late and ones in other routers', async () => {
    writeController('form.js', "router.route('/form').get((req, res) => res.send('a form')).post((req, res) => res.send('posted'))")
    const nested = express.Router()
    await start({ onServerInit: app => app.get('router').use('/folder', nested).put('/late', (req, res) => res.send('late')) })
    nested.get('/nested', (req, res) => res.send('nested'))

    assert.deepStrictEqual(app.expressApp.get('routes'), [
      { path: '/form', methods: 'GET, POST' },
      { path: '/nested', methods: 'GET' },
      { path: '/late', methods: 'PUT' },
      { path: catchAll, methods: '_ALL' }
    ])
  })

  it('should let an app mounted in it have a routes setting of its own', async () => {
    const mounted = express()
    await start({ onServerInit: app => app.use('/mounted', mounted) })
    mounted.set('routes', 'its own')

    assert.strictEqual(mounted.get('routes'), 'its own')
    assert.ok(Array.isArray(app.expressApp.get('routes')))
  })

  describe('when controllers cannot be loaded', () => {
    it('should name the 404 controller when it fails to load', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/controllers/404.js'), 'throw new Error("this 404 controller is broken")\n')
      await start()

      const logs = captureLogs.peek()
      assert.ok(logs.includes('failed to load 404 controller file'), logs)
      assert.ok(logs.includes('this 404 controller is broken'), logs)
    })

    it('should report a controllers path that is not a folder', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/controllers'), 'not a folder\n')
      await start()

      assert.ok(captureLogs.peek().includes('could not load controller files from'), captureLogs.peek())
    })

    it('should keep serving the other controllers when only one of them is broken', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/controllers/broken.js'), 'throw new Error("this controller is broken")\n')
      writeController('page.js', "router.get('/page', (req, res) => res.send('a page'))")
      await start()

      assert.match(captureLogs.peek(), /failed to load controller file: .*broken\.js/)
      assert.strictEqual(await get('/page'), 'a page')
    })
  })
})
