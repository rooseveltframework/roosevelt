const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const express = require('express')
const http = require('http')
const net = require('net')
const path = require('path')
const { once } = require('events')
const { text } = require('stream/consumers')
const { setTimeout } = require('timers/promises')
const captureLogs = require('./util/captureLogs')
const closeServers = require('./util/closeServers')
const fs = require('./util/fs')
const httpRequest = require('./util/httpRequest')
const roosevelt = require('../roosevelt')

describe('error pages', () => {
  const context = {}
  const appDir = path.join(__dirname, 'app/errorPages')
  beforeEach(() => {
    captureLogs.start()
  })

  afterEach(async () => {
    await closeServers(context.app)
    context.app = undefined
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should render the default 404 page if there is a request for an invalid route', async () => {
    const rooseveltApp = roosevelt({
      logging: { methods: { http: false } },
      http: { port: 30104 },
      appDir,
      csrfProtection: false,
      expressSession: false,
      onServerStart: app => {
        context.app = app
      }
    })
    await rooseveltApp.startServer()
    const res = await httpRequest(`http://localhost:${context.app.get('params').http.port}/randomURL`)
    assert.strictEqual(res.status, 404)
    assert.ok(res.data.includes('<title>404 Not Found</title>'), 'the page should be roosevelt\'s default 404 page')
    assert.ok(res.data.includes('The requested URL /randomURL was not found on this server.'))
  })

  it('should render a custom 404 page if there is a request for an invalid route and the 404 parameter is set', async () => {
    fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    fs.copySync(path.join(__dirname, './util/404test.js'), path.join(appDir, 'mvc/controllers/404test.js'))
    const rooseveltApp = roosevelt({
      logging: { methods: { http: false } },
      http: { port: 30105 },
      appDir,
      csrfProtection: false,
      expressSession: false,
      errorPages: {
        notFound: '404test.js'
      },
      onServerStart: app => {
        context.app = app
      }
    })
    await rooseveltApp.startServer()
    const res = await httpRequest(`http://localhost:${context.app.get('params').http.port}/randomURL`)
    assert.strictEqual(res.status, 404)
    assert.ok(res.data.includes('404 custom test error page'))
  })

  it('should render the default 500 error page if an error has occured on the server', async () => {
    fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    const rooseveltApp = roosevelt({
      logging: { methods: { http: false, error: false } },
      http: { port: 30106 },
      appDir,
      csrfProtection: false,
      expressSession: false,
      onServerStart: app => {
        context.app = app
      }
    })
    await rooseveltApp.startServer()
    const res = await httpRequest(`http://localhost:${context.app.get('params').http.port}/serverError`)
    assert.strictEqual(res.status, 500)
    assert.ok(res.data.includes('<title>500 Internal Server Error</title>'), 'the page should be roosevelt\'s default 500 page')
    assert.ok(res.data.includes('The requested URL /serverError is temporarily unavailable at this time.'))
  })

  it('should render a custom 500 page if there is a request for a route that will respond with a server error and the 500 parameter is set', async () => {
    fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    fs.copySync(path.join(__dirname, './util/500test.js'), path.join(appDir, 'mvc/controllers/500test.js'))
    const rooseveltApp = roosevelt({
      logging: { methods: { http: false, error: false } },
      http: { port: 30107 },
      appDir,
      csrfProtection: false,
      expressSession: false,
      errorPages: {
        internalServerError: '500test.js'
      },
      onServerStart: app => {
        context.app = app
      }
    })
    await rooseveltApp.startServer()
    const res = await httpRequest(`http://localhost:${context.app.get('params').http.port}/serverError`)
    assert.strictEqual(res.status, 500)
    assert.ok(res.data.includes('500 custom test error page'))
  })

  it('should render a custom 503 page for a request made during a shutdown when the serviceUnavailable param is set', async () => {
    fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    fs.copySync(path.join(__dirname, './util/503test.js'), path.join(appDir, 'mvc/controllers/503test.js'))
    const rooseveltApp = roosevelt({
      logging: { methods: { http: false } },
      http: { port: 30108 },
      appDir,
      csrfProtection: false,
      expressSession: false,
      errorPages: {
        serviceUnavailable: '503test.js'
      }
    })
    await rooseveltApp.startServer()
    context.app = rooseveltApp.expressApp
    context.app.set('roosevelt:state', 'disconnecting')
    const res = await httpRequest('http://localhost:30108/HTMLTest')
    assert.strictEqual(res.status, 503)
    assert.ok(res.data.includes('503 custom test error page'))
  })

  // starts an app with the routes that a function adds
  async function startAppWithRoutes (port, addRoutes, params) {
    const rooseveltApp = roosevelt({
      logging: { methods: { http: false } },
      http: { port },
      appDir,
      csrfProtection: false,
      expressSession: false,
      onBeforeControllers: addRoutes,
      onServerStart: app => {
        context.app = app
      },
      ...params
    })
    await rooseveltApp.startServer()
  }

  it('should title the error page after the status the error carries, and log a client error as a warning rather than a stack trace', async () => {
    await startAppWithRoutes(30480, () => {})
    const body = JSON.stringify({ big: 'x'.repeat(200 * 1024) }) // the limit is 100kb
    const res = await httpRequest('http://localhost:30480/anything', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': body.length }, body })
    assert.strictEqual(res.status, 413)
    assert.ok(res.data.includes('<title>413 Payload Too Large</title>'), `the page should be titled after the status: ${res.data}`)
    assert.ok(!res.data.includes('Internal Server Error'), 'a client error should not be called a server error')
    assert.ok(!res.data.includes('temporarily unavailable'), 'a client error should not be described as the server being unavailable')
    const logs = captureLogs.peek()
    assert.ok(logs.includes('413 POST /anything'), `the client error should be logged in one line: ${logs}`)
    assert.ok(!logs.includes('    at '), 'a client error should not log a stack trace')
  })

  it('should treat an error whose status is not an error status as a 500', async () => {
    await startAppWithRoutes(30481, app => {
      app.get('/badStatus', (req, res, next) => {
        const err = new Error('a status that is not a number')
        err.status = 'abc'
        next(err)
      })
    })
    const res = await httpRequest('http://localhost:30481/badStatus')
    assert.strictEqual(res.status, 500)
    assert.ok(res.data.includes('<title>500 Internal Server Error</title>'))
  })

  it('should say what the status of an error means when a route throws one', async () => {
    await startAppWithRoutes(30481, app => {
      app.get('/thrown/:status', (req, res, next) => next(Object.assign(new Error('thrown'), { status: Number(req.params.status) })))
    })
    for (const [status, title, message] of [
      [403, 'Forbidden', 'You don&#39;t have permission to access /thrown/403 on this server.'],
      [404, 'Not Found', 'The requested URL /thrown/404 was not found on this server.'],
      [410, 'Gone', 'The request for the URL /thrown/410 could not be completed.'],
      [502, 'Bad Gateway', 'The requested URL /thrown/502 is temporarily unavailable at this time.'],
      [599, 'Server Error', 'The requested URL /thrown/599 is temporarily unavailable at this time.']
    ]) {
      const res = await httpRequest(`http://localhost:30481/thrown/${status}`)
      assert.strictEqual(res.status, status)
      assert.ok(res.data.includes(`<title>${status} ${title}</title>`), res.data)
      assert.ok(res.data.includes(`<p>${message}</p>`), res.data)
    }
  })

  describe('in a template of the app\'s own', () => {
    const template = '<html><head><title>{errorPage.title} - {siteName}</title></head><body><h1>{errorPage.status}</h1><p>{errorPage.message}</p>{errorPage.debugMarkup|s|p}</body></html>'

    async function startAppWithTemplate (port, errorPages, params = {}) {
      fs.outputFileSync(path.join(appDir, 'mvc/views/oops.html'), template)
      await startAppWithRoutes(port, app => {
        app.get('/broken', (req, res, next) => next(new Error('a private reason')))
        app.post('/form', (req, res) => res.send('sent'))
      }, { viewEngine: 'html: teddy', errorPages: { view: 'oops', ...errorPages }, ...params })
    }
    const get = (path, options) => httpRequest(`http://localhost:${context.app.get('params').http.port}${path}`, options)

    it('should show every error page in it, with the model the app gives it', async () => {
      await startAppWithTemplate(30483, {
        model: async (req, res, errorPage) => {
          if (errorPage.status === 404) errorPage.message = `Nothing at ${req.path}.`
          return { siteName: 'My site', errorPage: 'not this' }
        }
      }, { csrfProtection: true })

      const notFound = await get('/nope')
      assert.strictEqual(notFound.status, 404)
      assert.match(notFound.data, /<title>Not Found - My site<\/title>.*<h1>404<\/h1><p>Nothing at \/nope\.<\/p><\/body>/)

      const broken = await get('/broken')
      assert.strictEqual(broken.status, 500)
      assert.match(broken.data, /<title>Internal Server Error - My site<\/title>.*<h1>500<\/h1><p>The requested URL \/broken is temporarily unavailable at this time\.<\/p><\/body>/)

      const forbidden = await get('/form', { method: 'POST' })
      assert.strictEqual(forbidden.status, 403)
      assert.match(forbidden.data, /<title>Forbidden - My site<\/title>.*<h1>403<\/h1>/)

      context.app.set('roosevelt:state', 'disconnecting')
      const unavailable = await get('/')
      assert.strictEqual(unavailable.status, 503)
      assert.match(unavailable.data, /<title>Service Unavailable - My site<\/title>.*<h1>503<\/h1>/)
    })

    it('should be set up from a config file, whose functions can require the app\'s models by name', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/oops.html'), template)
      fs.outputFileSync(path.join(appDir, 'mvc/models/site.js'), 'module.exports = () => ({ siteName: \'My site\' })')
      fs.outputFileSync(path.join(appDir, 'roosevelt.config.js'), 'module.exports = { errorPages: { view: \'oops\', model: () => require(\'models/site\')() } }')
      await startAppWithRoutes(30520, () => {}, { viewEngine: 'html: teddy' })
      assert.match((await get('/nope')).data, /<title>Not Found - My site<\/title>/)
    })

    it('should escape the address the message mentions once, and give the template the debug markup in development mode only', async () => {
      await startAppWithTemplate(30484, {}, { mode: 'development', csrfProtection: true, htmlValidator: { enable: false }, frontendReload: { enable: false } })
      const notFound = await get('/a&b')
      assert.ok(notFound.data.includes('<p>The requested URL /a&amp;b was not found on this server.</p>'), notFound.data.slice(0, 400))
      assert.ok(notFound.data.includes('Route list:'))
      assert.ok((await get('/form', { method: 'POST' })).data.includes('The most common cause of this error'))
    })

    it('should use the app\'s own controller for a page that has one', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/controllers/5xx.js'), 'module.exports = (app, err, req, res) => res.status(500).send(\'its own page\')')
      await startAppWithTemplate(30485)
      assert.strictEqual((await get('/broken')).data, 'its own page')
      assert.ok((await get('/nope')).data.includes('<h1>404</h1>'))
    })

    it('should show the default page, and log why, when the model or the template fails', async () => {
      await startAppWithTemplate(30486, { model: async () => { throw new Error('the database is down') } })
      const noModel = await get('/nope')
      assert.strictEqual(noModel.status, 404)
      assert.ok(noModel.data.includes('<title>404 Not Found</title>'))
      assert.match(captureLogs.peek(), /errorPages\.view.*the database is down/s)

      await closeServers(context.app)
      await startAppWithTemplate(30486, { view: 'missing' })
      const noTemplate = await get('/broken')
      assert.strictEqual(noTemplate.status, 500)
      assert.ok(noTemplate.data.includes('<title>500 Internal Server Error</title>'))
      assert.ok(!noTemplate.data.includes('a private reason'))
      assert.match(captureLogs.peek(), /Failed to lookup view "missing"/)
    })

    it('should leave a response that the model sends alone', async () => {
      await startAppWithTemplate(30487, { model: (req, res) => { res.redirect('/login') } })
      const res = await get('/nope')
      assert.strictEqual(res.status, 302)
      assert.strictEqual(res.headers.location, '/login')
    })

    it('should be used for the errors of another Express app that was added to the router', async () => {
      const other = express()
      other.get('/broken', () => { throw new Error('a private reason') })
      await startAppWithTemplate(30488, {}, { mode: 'development', htmlValidator: { enable: false }, frontendReload: { enable: false }, onServerInit: app => app.get('router').use('/other', other) })

      for (const [address, status] of [['/other/broken', 500], ['/other/nope', 404]]) {
        const res = await get(address)
        assert.strictEqual(res.status, status)
        assert.ok(res.data.includes(`<h1>${status}</h1>`), res.data.slice(0, 400))
        assert.ok(res.data.includes('Route list:'))
      }
    })
  })

  it('should log what was thrown when it is not an error', async () => {
    await startAppWithRoutes(30481, app => app.get('/thrownString', (req, res, next) => next('a thrown string')))
    const res = await httpRequest('http://localhost:30481/thrownString')
    assert.strictEqual(res.status, 500)
    assert.ok(captureLogs.peek().includes('a thrown string'), captureLogs.peek())
  })

  it('should leave a response already under way to express rather than try to render an error page over it', async () => {
    await startAppWithRoutes(30482, app => {
      app.get('/halfSent', (req, res, next) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        res.write('the start of a response')
        next(new Error('failed partway through'))
      })
    })
    // express prints the error itself
    const consoleErrors = []
    const realConsoleError = console.error
    console.error = (...args) => consoleErrors.push(args.map(String).join(' '))
    let outcome
    try {
      outcome = await httpRequest('http://localhost:30482/halfSent').then(() => 'completed', err => err.code || err.message)
      await setTimeout(50) // for anything logged afterward
    } finally {
      console.error = realConsoleError
    }
    assert.notStrictEqual(outcome, 'completed', 'the half sent response should not look complete')
    const logs = captureLogs.peek() + consoleErrors.join('\n')
    assert.ok(!logs.includes('ERR_HTTP_HEADERS_SENT') && !logs.includes('Cannot set headers'), `the error page should not have been rendered over the response: ${logs}`)
  })

  it('should complete the request even though the server was closed in the middle of it, and respond 503 to any other request made afterward', async () => {
    fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))
    let stopping
    let signalInFlight
    const inFlight = new Promise(resolve => { signalInFlight = resolve })
    const rooseveltApp = roosevelt({
      logging: { methods: { http: false } },
      http: { port: 30108 },
      appDir,
      csrfProtection: false,
      expressSession: false,
      onBeforeControllers: app => {
        app.use((req, res, next) => {
          if (req.path === '/longWait') {
            stopping = rooseveltApp.stopServer({ persistProcess: true })
            signalInFlight()
          }
          next()
        })
      },
      onServerStart: app => {
        context.app = app
      }
    })
    await rooseveltApp.startServer()

    // only a connection that is already open can be used for a request once the app is stopping
    const socket = net.connect(30108, '127.0.0.1')
    await once(socket, 'connect')
    const responses = text(socket)
    socket.write('GET /longWait HTTP/1.1\r\nHost: localhost\r\n\r\n')
    await inFlight
    socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n')
    const received = await responses
    await stopping

    const second = received.indexOf('HTTP/1.1 503')
    assert.ok(received.startsWith('HTTP/1.1 200'), `the request in flight should finish normally: ${received.slice(0, 200)}`)
    assert.ok(received.slice(0, second === -1 ? undefined : second).includes('longWait done'), 'the request in flight should get its own response')
    assert.ok(second !== -1, `the request made after the shutdown started should get a 503: ${received}`)
    assert.ok(received.slice(second).includes('503 Service Unavailable'))
    assert.strictEqual(context.app.get('roosevelt:state'), null, 'the app should no longer be marked as disconnecting')
  })

  describe('development mode debug markup', () => {
    async function startDevApp (port, options = {}) {
      fs.copySync(path.join(__dirname, './util/mvc'), path.join(appDir, 'mvc'))

      const rooseveltApp = roosevelt({
        mode: 'development',
        logging: { methods: { http: false, info: false, warn: false, error: false } },
        http: { port },
        appDir,
        csrfProtection: false,
        expressSession: false,
        htmlValidator: { enable: false },
        frontendReload: { enable: false },
        onServerStart: app => { context.app = app },
        ...options
      })
      await rooseveltApp.startServer()
    }

    // requests a path exactly as it is written
    async function rawGet (port, path, headers) {
      const [response] = await once(http.get({ port, path, headers, agent: false }), 'response')
      return { status: response.statusCode, body: await text(response) }
    }

    function debugRoutes (app) {
      app.get('/debugMarkup/locals', (req, res) => res.json({ hasDebugMarkup: 'debugMarkup' in res.locals }))
      app.get('/debugMarkup/htmlError', (req, res, next) => next(new Error('<b>bold</b> and </script><i>after</i>')))
    }

    it('should not build debug markup for a request that is not shown an error page', async () => {
      await startDevApp(30260, { onBeforeControllers: debugRoutes })
      const response = await httpRequest(`http://localhost:${context.app.get('params').http.port}/debugMarkup/locals`)
      assert.deepStrictEqual(JSON.parse(response.data), { hasDebugMarkup: false })
    })

    it('should not build debug markup for a route added after the controllers, while still putting it on the 404 page', async () => {
      await startDevApp(30261, {
        onServerInit: app => {
          app.get('router').get('/debugMarkup/addedLater', (req, res) => res.json({ debugMarkup: res.locals.debugMarkup }))
          app.get('router').post('/debugMarkup/postAddedLater', (req, res) => res.end())
        }
      })
      const port = context.app.get('params').http.port
      const added = await rawGet(port, '/debugMarkup/addedLater')
      assert.strictEqual(added.status, 200)
      assert.deepStrictEqual(JSON.parse(added.body), {}, 'a page that is not an error page should not get debug markup')

      const notFound = await rawGet(port, '/aRouteThatDoesNotExist')
      assert.strictEqual(notFound.status, 404)
      assert.ok(notFound.body.includes('Route list:'), 'the 404 page should still have the debug panel')
      assert.ok(notFound.body.includes('<li>/debugMarkup/addedLater (GET)</li>'), 'and list the route added later')
      assert.ok(notFound.body.includes('<li>/debugMarkup/postAddedLater (POST)</li>'))
    })

    it('should keep debug markup on the request rather than the app, so each error page shows its own request', async () => {
      await startDevApp(30262, { onBeforeControllers: debugRoutes })
      const port = context.app.get('params').http.port
      const first = await rawGet(port, '/aRouteThatDoesNotExist/first')
      const second = await rawGet(port, '/aRouteThatDoesNotExist/second')
      assert.strictEqual(context.app.get('debugMarkup'), undefined, 'nothing should be kept on the app')
      assert.ok(first.body.includes('/aRouteThatDoesNotExist/first') && !first.body.includes('/aRouteThatDoesNotExist/second'))
      assert.ok(second.body.includes('/aRouteThatDoesNotExist/second') && !second.body.includes('/aRouteThatDoesNotExist/first'))
    })

    it('should escape what it writes into the page, so a url or an error message cannot add markup to it', async () => {
      await startDevApp(30263, { onBeforeControllers: debugRoutes })
      const port = context.app.get('params').http.port

      const notFound = await rawGet(port, '/nothing?x=</script><img/src=x/onerror=alert(1)>$\'$&')
      assert.strictEqual(notFound.status, 404)
      assert.ok(!notFound.body.includes('<img/src=x'), 'the url should not become markup')
      assert.ok(notFound.body.includes('&lt;/script&gt;&lt;img/src=x/onerror=alert(1)&gt;'), 'the url should be shown escaped')
      assert.strictEqual(notFound.body.match(/<\/script>/g).length, 1, 'only the debug script should end a script element')
      assert.ok(notFound.body.trimEnd().endsWith('</html>'), 'special replacement patterns in the url should not rearrange the page')

      const serverError = await rawGet(port, '/debugMarkup/htmlError')
      assert.strictEqual(serverError.status, 500)
      assert.ok(serverError.body.includes('Error message: &lt;b&gt;bold&lt;/b&gt; and &lt;/script&gt;&lt;i&gt;after&lt;/i&gt;'))
      assert.ok(!serverError.body.includes('<i>after</i>'))
      assert.strictEqual(serverError.body.match(/<\/script>/g).length, 1)
    })

    it('should leave credentials and the server\'s internals out of the page', async () => {
      await startDevApp(30264, {
        onBeforeControllers: app => {
          app.set('aSecretSetting', 'app-setting-secret')
          app.use((req, res, next) => {
            res.setHeader('Set-Cookie', 'sid=set-cookie-secret')
            next()
          })
          app.get('/debugMarkup/errorWithProps', (req, res, next) => {
            const err = new Error('an error with properties')
            err.code = 'E_DEBUG_TEST'
            err.detail = 'primitive-detail'
            err.nested = { secret: 'nested-object-secret' }
            next(err)
          })
        },
        onServerStart: app => {
          context.app = app
          app.get('httpServer').aSecretOnTheServer = 'server-property-secret' // an https server has its private key on it
        }
      })
      const port = context.app.get('params').http.port

      const notFound = await rawGet(port, '/aRouteThatDoesNotExist?visible=query-value', {
        Cookie: 'session=cookie-header-secret',
        Authorization: 'Bearer authorization-header-secret',
        'Proxy-Authorization': 'Basic proxy-authorization-secret',
        'X-Debug-Visible': 'visible-header-value'
      })
      assert.strictEqual(notFound.status, 404)
      for (const secret of ['cookie-header-secret', 'authorization-header-secret', 'proxy-authorization-secret', 'set-cookie-secret', 'server-property-secret', 'app-setting-secret']) {
        assert.ok(!notFound.body.includes(secret), `the page should not include ${secret}`)
      }
      assert.ok(notFound.body.includes('visible-header-value'), 'other request headers should still be shown')
      assert.ok(notFound.body.includes('query-value'), 'the query should still be shown')
      assert.ok(notFound.body.includes('"method":"GET"'), 'the request method should still be shown')

      const serverError = await rawGet(port, '/debugMarkup/errorWithProps')
      assert.strictEqual(serverError.status, 500)
      const err = JSON.parse(serverError.body.match(/const err = (\{.*?\})\n/s)[1])
      assert.strictEqual(err.message, 'an error with properties')
      assert.strictEqual(err.code, 'E_DEBUG_TEST')
      assert.strictEqual(err.detail, 'primitive-detail')
      assert.ok(err.stack.includes('an error with properties'))
      assert.ok(!serverError.body.includes('nested-object-secret'), 'an error\'s object properties should be left out')
    })

    it('should go by the app\'s own mode rather than NODE_ENV, which another app in the same process can change', async () => {
      await startDevApp(30265)
      process.env.NODE_ENV = 'production' // which another app in the process could do
      const notFound = await rawGet(context.app.get('params').http.port, '/aRouteThatDoesNotExist')
      assert.strictEqual(notFound.status, 404)
      assert.ok(notFound.body.includes('Route list:'), 'a development mode app should still show the debug panel')
    })

    it('should put the request and response context on the 404 page', async () => {
      await startDevApp(30105)

      const { data: body } = await httpRequest(`http://localhost:${context.app.get('params').http.port}/aRouteThatDoesNotExist`)

      assert.ok(body.includes('const req ='), 'the page should carry the flattened request')
      assert.ok(body.includes('const res ='), 'the page should carry the flattened response')
      assert.ok(body.includes('Route list:'), 'the page should list the routes')
    })

    it('should put the error, request, and response context on the 500 page', async () => {
      await startDevApp(30106)

      const { data: body } = await httpRequest(`http://localhost:${context.app.get('params').http.port}/serverError`)

      assert.ok(body.includes('const err ='), 'the page should carry the flattened error')
      assert.ok(body.includes('const req ='), 'the page should carry the flattened request')
      assert.ok(body.includes('This request failed because there was an error in the Express server'), 'the page should explain what happened')
    })

    it('should mark circular references rather than recursing forever', async () => {
      await startDevApp(30107, {
        onBeforeControllers: app => {
          app.get('/debugMarkup/circular', (req, res, next) => {
            const circular = { name: 'circular' }
            circular.self = circular
            res.locals.circular = circular
            next(new Error('circular locals'))
          })
        }
      })

      const { data: body } = await httpRequest(`http://localhost:${context.app.get('params').http.port}/debugMarkup/circular`)

      assert.ok(body.includes('[Circular]'), 'a value that points back at something already flattened should be marked rather than followed')
    })

    it('should produce markup a browser can actually parse', async () => {
      await startDevApp(30108)

      const { data: body } = await httpRequest(`http://localhost:${context.app.get('params').http.port}/aRouteThatDoesNotExist`)

      const match = body.match(/const req = (\{.*?\})\n/s)
      assert.ok(match, 'the request context should be embedded in the page')
      assert.doesNotThrow(() => JSON.parse(match[1]), 'the embedded context should be valid JSON')
    })
  })
})
