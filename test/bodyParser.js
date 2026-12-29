const { describe, it, before, after } = require('node:test')

const fs = require('./util/fs')
const path = require('path')
const request = require('supertest')
const roosevelt = require('../roosevelt')

describe('body-parser', () => {
  const appDir = path.join(__dirname, 'app/bodyParser')
  const context = {}

  before(async () => {
    const rooseveltApp = roosevelt({
      appDir,
      makeBuildArtifacts: false,
      http: {
        port: 30100
      },
      csrfProtection: false,
      expressSession: false,
      logging: {
        methods: {
          http: false,
          info: false,
          warn: false,
          error: false
        }
      },
      frontendReload: {
        enable: false
      },
      bodyParser: {
        urlEncoded: {
          extended: true,
          parameterLimit: 1
        },
        json: {
          limit: 10
        }
      },
      onServerInit: app => {
        app.get('router').route('/bodyParser').post((req, res) => {
          res.json(req.body)
        })
      }
    })

    await rooseveltApp.startServer()
    context.app = rooseveltApp.expressApp
    context.instance = rooseveltApp
  })

  after(async () => {
    await context.instance.stopServer({ persistProcess: true })
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should parse urlencoded fields within the configured parameter limit', async () => {
    await request(context.app)
      .post('/bodyParser')
      .type('form')
      .send('test1=stuff')
      .expect(200, { test1: 'stuff' })
  })

  it('should give a request with no body an empty object, so that a route can look for fields in it', async () => {
    await request(context.app).post('/bodyParser').type('form').expect(200, {})
    await request(context.app).post('/bodyParser').type('json').expect(200, {})
    await request(context.app).post('/bodyParser').expect(200, {})
    await request(context.app).post('/bodyParser').type('text').send('not parsed').expect(200, {})
  })

  it('should respond with 413 error when too many urlencoded fields are sent', async () => {
    await request(context.app)
      .post('/bodyParser')
      .type('form')
      .send('test1=stuff')
      .send('test2=more-stuff')
      .expect(413)
  })

  it('should parse a json body within the configured size limit', async () => {
    // {"a":"b"} is 9 bytes
    await request(context.app)
      .post('/bodyParser')
      .send({ a: 'b' })
      .expect(200, { a: 'b' })
  })

  it('should respond with 413 error when a json body is over the configured size limit', async () => {
    await request(context.app)
      .post('/bodyParser')
      .send({ test1: 'adam', test2: 'bob', test3: 'calvin', test4: 'daniel', test5: 'evan' })
      .expect(413)
  })
})
