const { describe, it } = require('node:test')

const assert = require('assert')
const express = require('express')
const session = require('express-session')
const request = require('supertest')
const captureResponseBody = require('../lib/tools/captureResponseBody')

describe('capturing a response body', () => {
  // makes an app that adds a marker to the end of the body of html pages
  function appThatRewrites (options = {}) {
    const app = express()
    if (options.compress) app.use(require('compression')({ threshold: 0 }))
    app.use(captureResponseBody((req, res) => {
      if (!res.getHeader('Content-Type')?.includes('text/html')) return
      return body => {
        const end = body.lastIndexOf('</body>')
        return Buffer.concat([body.subarray(0, end), Buffer.from('INJECTED'), body.subarray(end)])
      }
    }))
    options.routes(app)
    return app
  }

  it('should rewrite an html body', async () => {
    const app = appThatRewrites({ routes: app => app.get('/', (req, res) => res.type('html').send('<html><body>hi</body></html>')) })

    const res = await request(app).get('/')

    assert.match(res.text, /hiINJECTED<\/body>/)
  })

  it('should correct Content-Length rather than leaving the one the route set', async () => {
    const app = appThatRewrites({ routes: app => app.get('/', (req, res) => res.type('html').send('<html><body>hi</body></html>')) })

    const res = await request(app).get('/')

    assert.strictEqual(Number(res.headers['content-length']), Buffer.byteLength(res.text))
  })

  it('should leave a response it does not accept completely alone', async () => {
    const app = appThatRewrites({ routes: app => app.get('/', (req, res) => res.type('json').send({ hello: 'world' })) })

    const res = await request(app).get('/')

    assert.deepStrictEqual(res.body, { hello: 'world' })
    assert.strictEqual(res.text.includes('INJECTED'), false)
  })

  it('should gather a body written in several chunks', async () => {
    const app = appThatRewrites({
      routes: app => app.get('/', (req, res) => {
        res.type('html')
        res.write('<html>')
        res.write('<body>one')
        res.write(' two')
        res.end('</body></html>')
      })
    })

    const res = await request(app).get('/')

    assert.match(res.text, /<body>one twoINJECTED<\/body>/)
  })

  it('should still be readable when the response is compressed', async () => {
    const app = appThatRewrites({ compress: true, routes: app => app.get('/', (req, res) => res.type('html').send('<html><body>hi</body></html>')) })

    const res = await request(app).get('/').set('Accept-Encoding', 'gzip')

    assert.strictEqual(res.headers['content-encoding'], 'gzip', 'the response should still be compressed')
    assert.match(res.text, /hiINJECTED<\/body>/, 'and what comes out of it should be the rewritten html')
  })

  it('should send the body unchanged when the rewrite throws, rather than hanging the response', async () => {
    const app = express()
    app.use(captureResponseBody(() => () => { throw new Error('deliberate') }))
    app.get('/', (req, res) => res.type('html').send('<html><body>hi</body></html>'))

    const realWrite = process.stderr.write
    let warned = ''
    process.stderr.write = chunk => {
      warned += chunk
      return true
    }

    let res
    try {
      res = await request(app).get('/')
      await new Promise(resolve => setImmediate(resolve)) // the warning is emitted a tick after the response
    } finally {
      process.stderr.write = realWrite
    }

    assert.match(res.text, /<body>hi<\/body>/, 'the untouched body should still be sent')
    assert.strictEqual(res.statusCode, 200)
    assert.match(warned, /deliberate/, 'and the failure should be reported rather than swallowed')
  })

  it('should carry through the status code a route set', async () => {
    const app = appThatRewrites({ routes: app => app.get('/', (req, res) => res.status(404).type('html').send('<html><body>gone</body></html>')) })

    const res = await request(app).get('/')

    assert.strictEqual(res.statusCode, 404)
    assert.match(res.text, /goneINJECTED/)
  })

  it('should keep the Content-Length of a response to a HEAD request rather than replacing it with 0', async () => {
    const page = '<html><body>hi</body></html>'
    const app = appThatRewrites({ routes: app => app.get('/', (req, res) => res.type('html').send(page)) })

    const res = await request(app).head('/')

    assert.strictEqual(res.statusCode, 200)
    assert.strictEqual(Number(res.headers['content-length']), Buffer.byteLength(page))
  })

  it('should send a response once when a route ends it twice', async () => {
    const app = appThatRewrites({
      routes: app => app.get('/', (req, res) => {
        res.type('html').send('<html><body>hi</body></html>')
        res.end()
      })
    })

    const res = await request(app).get('/')

    assert.match(res.text, /hiINJECTED<\/body>/)
  })

  it('should work with middleware added after it that wraps the response, such as express-session', async () => {
    const app = appThatRewrites({
      routes: app => {
        app.use(session({ secret: 'secret', resave: false, saveUninitialized: false }))
        app.get('/:type', (req, res) => {
          req.session.visits = (req.session.visits || 0) + 1
          res.type(req.params.type)
          res.write('<html><body>')
          res.end(`visit ${req.session.visits}</body></html>`)
        })
      }
    })

    for (const [type, secondVisit] of [['html', '<html><body>visit 2INJECTED</body></html>'], ['text', '<html><body>visit 2</body></html>']]) {
      const agent = request.agent(app) // keeps the cookie of the session
      await agent.get(`/${type}`)
      const res = await agent.get(`/${type}`)

      assert.strictEqual(res.text, secondVisit)
    }
  })

  it('should keep every header in a list that repeats one', async () => {
    const app = appThatRewrites({
      routes: app => app.get('/', (req, res) => {
        res.writeHead(200, ['Content-Type', 'text/html', 'Set-Cookie', 'a=1', 'Set-Cookie', 'b=2'])
        res.end('<html><body>hi</body></html>')
      })
    })

    const res = await request(app).get('/')

    assert.deepStrictEqual(res.headers['set-cookie'], ['a=1', 'b=2'])
    assert.match(res.text, /hiINJECTED<\/body>/)
  })

  it('should not add a Content-Length to a response with a Transfer-Encoding', async () => {
    const app = appThatRewrites({
      routes: app => app.get('/', (req, res) => {
        res.type('html').set('Transfer-Encoding', 'chunked')
        res.end('<html><body>hi</body></html>')
      })
    })

    const res = await request(app).get('/')

    assert.strictEqual(res.headers['content-length'], undefined)
    assert.match(res.text, /hiINJECTED<\/body>/)
  })

  it('should keep the bytes of a body that is not UTF-8', async () => {
    const app = appThatRewrites({ routes: app => app.get('/', (req, res) => res.type('text/html; charset=latin1').send(Buffer.from('<html><body>olé</body></html>', 'latin1'))) })

    const res = await request(app).get('/').responseType('blob') // makes res.body a buffer

    assert.strictEqual(res.body.toString('latin1'), '<html><body>oléINJECTED</body></html>')
  })
})
