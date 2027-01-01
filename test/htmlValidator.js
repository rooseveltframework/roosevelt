const { describe, it, before, after } = require('node:test')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const request = require('supertest')
const roosevelt = require('../roosevelt')

describe('HTML validator', () => {
  const invalidHTML = `
    <!DOCTYPE html>
    <html lang='en'>
      <head>
        <meta charset='utf-8'>
      </head>
      <body
        <h1>hello</h1>
      </body>
    </html>`

  const validHTML = `
    <!DOCTYPE html>
    <html lang='en'>
      <head>
        <meta charset='utf-8'>
        <title>Valid</title>
      </head>
      <body>
        <h1>hello</h1>
      </body>
    </html>`

  const context = {}
  const appDir = path.join(__dirname, 'app/htmlValidator')

  before(async () => {
    context.rooseveltApp = roosevelt({
      appDir,
      mode: 'development',
      csrfProtection: false,
      expressSession: false,
      makeBuildArtifacts: false,
      http: {
        port: 30111
      },
      logging: {
        methods: {
          http: false,
          info: false,
          warn: false,
          error: false
        }
      },
      htmlValidator: {
        enable: true,
        exceptions: {
          routes: ['/exempt']
        }
      },
      frontendReload: {
        enable: false
      },
      onServerInit: app => {
        const router = app.get('router')

        router.get('/invalid', (req, res) => {
          res.send(invalidHTML)
        })

        router.get('/valid', (req, res) => {
          res.send(validHTML)
        })

        router.get('/exempt', (req, res) => {
          res.send(invalidHTML)
        })
      },
      onServerStart: app => {
        context.app = app
      }
    })

    await context.rooseveltApp.startServer()
  })

  after(async () => {
    await context.rooseveltApp?.stopServer({ persistProcess: true })
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should respond with error page on invalid html', async () => {
    const res = await request(context.app)
      .get('/invalid')
      .expect(500)

    assert(res.text.includes('HTML did not pass validator'))
  })

  it('should respond normally to valid html', async () => {
    const res = await request(context.app)
      .get('/valid')
      .expect(200)

    assert(!res.text.includes('HTML did not pass validator'))
  })

  it('should not validate the routes in exceptions.routes', async () => {
    const res = await request(context.app)
      .get('/exempt')
      .expect(200)

    assert.strictEqual(res.text, invalidHTML)
  })
})
