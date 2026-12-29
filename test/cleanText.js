const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const express = require('express')
const path = require('path')
const captureLogs = require('./util/captureLogs')
const closeServers = require('./util/closeServers')
const fs = require('./util/fs')
const httpRequest = require('./util/httpRequest')
const roosevelt = require('../roosevelt')

describe('cleanText', () => {
  const appDir = path.join(__dirname, 'app/cleanText')
  const url = 'http://localhost:30132'
  let app

  // starts an app whose routes answer with what they were sent
  async function start (options) {
    app = roosevelt({
      appDir,
      logging: { methods: { http: false } },
      http: { port: 30132 },
      csrfProtection: { blockCrossSiteRequests: false, exemptions: ['/webhooks/*'] },
      expressSession: false,
      frontendReload: { enable: false },
      onServerInit: app => {
        app.get('router').post(['/form', '/webhooks/sms'], (req, res) => res.json(req.body))
        app.get('router').post('/nested', (req, res) => {
          let value = req.body
          while (Array.isArray(value)) value = value[0]
          res.json({ value })
        })
        app.get('router').get('/search', (req, res) => res.json(req.query))
      },
      ...options
    })
    await app.startServer()
  }

  async function post (path, type, body) {
    const { status, data } = await httpRequest(`${url}${path}`, { method: 'POST', headers: { 'Content-Type': type }, body })
    assert.strictEqual(status, 200)
    return JSON.parse(data)
  }

  const postForm = (path, fields) => post(path, 'application/x-www-form-urlencoded', new URLSearchParams(fields).toString())
  const postJson = (path, value) => post(path, 'application/json', JSON.stringify(value))
  const postMultipart = (path, fields) => post(path, 'multipart/form-data; boundary=XX', `${fields.map(([name, value]) => `--XX\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('')}--XX--\r\n`)

  beforeEach(() => {
    captureLogs.start()
  })

  afterEach(async () => {
    await closeServers(app?.expressApp)
    app = undefined
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should make line breaks one character in every field of a form, the way a textarea counts them', async () => {
    await start()

    assert.deepStrictEqual(await postForm('/form', [['a', 'one\r\ntwo\rthree\nfour\r\n\r\n\tfive'], ['b[c][]', '1\r\n'], ['b[c][]', '2']]), { a: 'one\ntwo\nthree\nfour\n\n\tfive', b: { c: ['1\n', '2'] } })
    assert.deepStrictEqual(await postMultipart('/form', [['a', 'one\r\ntwo'], ['a', 'three\r\n']]), { a: ['one\ntwo', 'three\n'] })
  })

  it('should keep the line breaks in a form that another server sends, and in json', async () => {
    await start()

    assert.deepStrictEqual(await postForm('/webhooks/sms', [['a', 'one\r\ntwo']]), { a: 'one\r\ntwo' })
    assert.deepStrictEqual(await postMultipart('/webhooks/sms', [['a', 'one\r\ntwo']]), { a: ['one\r\ntwo'] })
    assert.deepStrictEqual(await postJson('/form', { a: 'one\r\ntwo' }), { a: 'one\r\ntwo' })
  })

  it('should take NUL characters out of the text in every request body, however deep it is', async () => {
    await start()

    assert.deepStrictEqual(await postForm('/form', [['a', '\0x\0y']]), { a: 'xy' })
    assert.deepStrictEqual(await postForm('/webhooks/sms', [['a', 'x\0y']]), { a: 'xy' })
    assert.deepStrictEqual(await postMultipart('/form', [['a', 'x\0y']]), { a: ['xy'] })
    assert.deepStrictEqual(await postJson('/form', { a: ['x\0y', { b: '\0' }], c: 1, d: null, e: true }), { a: ['xy', { b: '' }], c: 1, d: null, e: true })

    const depth = 40000 // enough to run out of stack
    assert.deepStrictEqual(await post('/nested', 'application/json', `${'['.repeat(depth)}"\\u0000x"${']'.repeat(depth)}`), { value: 'x' })
  })

  it('should leave alone a body that is not the kind roosevelt parses', async () => {
    const bodies = { buffer: Buffer.from('x\0y'), text: 'x\0y', instance: new (class { a = 'x\0y' })() }
    let seen
    await start({
      onBeforeMiddleware: app => app.use(express.json({ strict: false }), (req, res, next) => {
        if (req.body) req.body = bodies[req.body.kind]
        next()
      }),
      onServerInit: app => app.get('router').post('/form', (req, res) => {
        seen = req.body
        res.json({ a: seen.a })
      })
    })

    for (const [kind, body] of Object.entries(bodies)) {
      await postJson('/form', { kind })
      assert.strictEqual(seen, body)
    }
    assert.strictEqual(String(bodies.buffer) + bodies.instance.a, 'x\0yx\0y')
  })

  it('should refuse an address with a NUL character in it', async () => {
    await start()

    for (const address of ['/search?q=a%00b', '/a%00b']) assert.strictEqual((await httpRequest(`${url}${address}`)).status, 400, address)
    assert.ok(captureLogs.peek().includes('400 GET /a%00b: There is a NUL character in the address'))
    assert.strictEqual((await httpRequest(`${url}/search?q=a%2500b`)).data, '{"q":"a%00b"}') // a % sign, followed by 00b
  })

  it('should leave text as it was sent when it is turned off', async () => {
    await start({ cleanText: false })

    assert.deepStrictEqual(await postForm('/form', [['a', 'one\r\ntwo\0']]), { a: 'one\r\ntwo\0' })
    assert.strictEqual((await httpRequest(`${url}/search?q=a%00b`)).data, '{"q":"a\\u0000b"}')
  })
})
