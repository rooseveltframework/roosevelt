const { describe, it, before, after, afterEach } = require('node:test')

const assert = require('assert')
const fs = require('fs-extra')
const http = require('http')
const net = require('net')
const path = require('path')
const { once } = require('events')
const { setTimeout } = require('timers/promises')
const request = require('supertest')
const captureLogs = require('./util/captureLogs')
const roosevelt = require('../roosevelt')

/**
 * Wait until a directory is empty, failing if it is not by the deadline
 * @param {string} dir - directory to check
 * @param {number} timeout - how long to wait, in milliseconds
 */
async function waitUntilEmpty (dir, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (fs.readdirSync(dir).length > 0) {
    if (Date.now() > deadline) assert.fail(`${dir} still holds ${fs.readdirSync(dir).join(', ')}`)
    await setTimeout(50)
  }
}

describe('multipart/formidable', () => {
  const appDir = path.join(__dirname, 'app/multipartForms')
  const context = {}
  const tmpDir = path.join(appDir, 'tmp')
  const completeDir = path.join(appDir, 'complete')

  before(async () => {
    // generate tmp dir for file uploads
    fs.ensureDirSync(tmpDir)

    // generate dir for completed file uploads
    fs.ensureDirSync(completeDir)

    // spin up the roosevelt app
    const rooseveltApp = roosevelt({
      appDir,
      makeBuildArtifacts: true,
      csrfProtection: false,
      expressSession: false,
      http: { port: 30112 },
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
      // set some stingy limitations to easily test the config takes effect
      formidable: {
        uploadDir: tmpDir,
        multiples: false,
        maxFieldsSize: 2
      },
      onServerInit: app => {
        const router = app.get('router')

        router.route('/multipart').post((req, res) => {
          const files = req.files

          // move files to 'complete' directory
          for (const fileArray of Object.values(files)) {
            for (const file of fileArray) {
              const filePath = file.filepath
              const originalFilename = file.originalFilename
              const destPath = path.join(completeDir, originalFilename)

              if (typeof filePath === 'string') {
                try {
                  fs.moveSync(filePath, destPath)
                } catch (error) {
                  console.error(`Error moving file: ${error}`)
                }
              }
            }
          }

          // send a response
          res.status(200).send('done')
        })

        // a route that says what it was sent
        router.route('/describe').post((req, res) => {
          const files = Object.entries(req.files).map(([name, uploads]) => [name, uploads.map(file => ({ name: file.originalFilename, size: file.size }))])
          res.json({ fields: req.body, files: Object.fromEntries(files) })
        })

        // a route that leaves its uploads where formidable put them, so that only roosevelt's own cleanup can remove them
        router.route('/leaveUploads').post((req, res) => {
          const uploaded = Object.values(req.files).flat().map(file => file.filepath)
          res.json({ uploaded, existed: uploaded.map(filePath => fs.existsSync(filePath)) })
        })
      }
    })

    await rooseveltApp.startServer()

    // bind app to test context
    context.app = rooseveltApp.expressApp
    context.instance = rooseveltApp
  })

  afterEach(() => {
    // wipe out contents of 'complete' directory
    fs.rmSync(completeDir, { recursive: true, force: true })
  })

  after(async () => {
    // stop the server, then wipe out the app directory
    await context.instance.stopServer({ persistProcess: true })
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should handle an attached file in a post', async () => {
    // generate a simple text buffer to post
    const testFile = Buffer.from('This is a cool test file')

    // send a post request with a single file attached
    await request(context.app)
      .post('/multipart')
      .attach('test', testFile, { filename: 'test.txt' })
      .expect(200)

    // check the test file on the other side
    const text = fs.readFileSync(path.join(completeDir, 'test.txt'))
    assert.strictEqual(text.toString(), 'This is a cool test file')
  })

  it('should remove uploads the route left in tmp once the request ends', async () => {
    const res = await request(context.app)
      .post('/leaveUploads')
      .attach('test1', Buffer.from('This is a cool test file'), { filename: 'test1.txt' })
      .attach('test2', Buffer.from('This is another cool test file'), { filename: 'test2.txt' })
      .expect(200)

    // the uploads were in tmp while the route ran, so emptying it below is down to roosevelt's cleanup
    assert.strictEqual(res.body.uploaded.length, 2)
    assert.deepStrictEqual(res.body.existed, [true, true])
    for (const filePath of res.body.uploaded) assert.strictEqual(path.dirname(filePath), tmpDir)

    await waitUntilEmpty(tmpDir)
  })

  it('should handle a multipart content type written in capitals', async () => {
    // the form is written out by hand, since supertest would otherwise set its own lowercase content type
    const body = '--rooseveltTestBoundary\r\nContent-Disposition: form-data; name="test"; filename="test.txt"\r\nContent-Type: text/plain\r\n\r\nThis is a cool test file\r\n--rooseveltTestBoundary--\r\n'
    const res = await request(context.app)
      .post('/leaveUploads')
      .set('Content-Type', 'MULTIPART/FORM-DATA; boundary=rooseveltTestBoundary')
      .send(Buffer.from(body))
      .expect(200)

    assert.strictEqual(res.body.uploaded.length, 1, 'the upload should have been parsed')
    await waitUntilEmpty(tmpDir)
  })

  it('should handle multiple attached files in a single post', async () => {
    // generate a simple text buffer to post
    const testFile = Buffer.from('This is a cool test file')
    const anotherTestFile = Buffer.from('This is another cool test file')

    // send a post request with multiple files attached
    await request(context.app)
      .post('/multipart')
      .attach('test1', testFile, { filename: 'test1.txt' })
      .attach('test2', anotherTestFile, { filename: 'test2.txt' })
      .expect(200)

    // check the test files on the other side
    const text1 = fs.readFileSync(path.join(completeDir, 'test1.txt'))
    const text2 = fs.readFileSync(path.join(completeDir, 'test2.txt'))
    assert.strictEqual(text1.toString(), 'This is a cool test file')
    assert.strictEqual(text2.toString(), 'This is another cool test file')
  })

  it('should fail post when fields sent are over configured limit', async () => {
    // send a post with a bunch of fields
    await request(context.app)
      .post('/multipart')
      .field('field', 1)
      .field('moreField', 2)
      .field('evenMoarField', 3)
      .expect(413)
  })

  // a form with a file input in it, written out by hand the way a browser sends one, since supertest has no way to send an input that was left blank
  function sendForm (app, files) {
    const boundary = 'rooseveltTestBoundary'
    const parts = [
      '--' + boundary + '\r\nContent-Disposition: form-data; name="t"\r\n\r\nhi\r\n',
      ...files.map(({ filename, contents }) => `--${boundary}\r\nContent-Disposition: form-data; name="upload"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n${contents}\r\n`),
      `--${boundary}--\r\n`
    ]
    return request(app).post('/describe').set('Content-Type', `multipart/form-data; boundary=${boundary}`).send(Buffer.from(parts.join('')))
  }
  const blank = { filename: '', contents: '' } // what a browser sends for a file input that was left blank

  it('should accept a form with a file input that was left blank, and leave that input out of req.files', async () => {
    const res = await sendForm(context.app, [blank])

    assert.strictEqual(res.status, 200)
    assert.deepStrictEqual(res.body, { fields: { t: ['hi'] }, files: {} })
    await waitUntilEmpty(tmpDir)
  })

  it('should accept a file with nothing in it', async () => {
    const res = await sendForm(context.app, [{ filename: 'empty.txt', contents: '' }, { filename: 'full.txt', contents: 'something' }])

    assert.strictEqual(res.status, 200)
    assert.deepStrictEqual(res.body.files, { upload: [{ name: 'empty.txt', size: 0 }, { name: 'full.txt', size: 9 }] })
    await waitUntilEmpty(tmpDir)
  })

  describe('with formidable options of the app\'s own', () => {
    // an app with the /describe route, that is never listened to, since supertest does that itself
    async function appWith (formidable) {
      const app = roosevelt({
        appDir,
        makeBuildArtifacts: false,
        csrfProtection: false,
        expressSession: false,
        http: { enable: false },
        https: { enable: false },
        logging: { methods: { http: false, info: false, warn: true, error: true } },
        formidable: { uploadDir: tmpDir, ...formidable },
        onServerInit: app => {
          app.get('router').route('/describe').post((req, res) => {
            const files = Object.entries(req.files).map(([name, uploads]) => [name, uploads.map(file => ({ name: file.originalFilename, size: file.size }))])
            res.json({ fields: req.body, files: Object.fromEntries(files) })
          })
        }
      })
      captureLogs.start() // everything from here on is checked by the test, or is a notice printed at startup
      await app.initServer()
      return app.expressApp
    }

    // turning allowEmptyFiles on used to be the only way to take a form with a blank file input in it, so an app that did expects to be given one
    it('should still hand over an input that was left blank to an app that turned on allowEmptyFiles itself', async () => {
      const res = await sendForm(await appWith({ allowEmptyFiles: true, minFileSize: 0 }), [blank])

      assert.deepStrictEqual(res.body.files, { upload: [{ name: '', size: 0 }] })
      await waitUntilEmpty(tmpDir)
    })

    it('should still refuse a file with nothing in it when the app says to, without refusing an input that was left blank', async () => {
      const app = await appWith({ allowEmptyFiles: false })

      assert.strictEqual((await sendForm(app, [{ filename: 'empty.txt', contents: '' }])).status, 400)
      assert.strictEqual((await sendForm(app, [blank])).status, 200)
    })

    it('should still use a filter of the app\'s own', async () => {
      const app = await appWith({ filter: part => part.originalFilename.endsWith('.txt') })
      const res = await sendForm(app, [{ filename: 'a.txt', contents: 'a' }, { filename: 'b.exe', contents: 'b' }, blank])

      assert.deepStrictEqual(res.body.files, { upload: [{ name: 'a.txt', size: 1 }] })
      await waitUntilEmpty(tmpDir)
    })

    it('should answer an upload that is too big with a 413, and log it as the fault of the request rather than of the app', async () => {
      const app = await appWith({ maxFileSize: 100 })
      const res = await sendForm(app, [{ filename: 'big.txt', contents: 'x'.repeat(5000) }])
      const captured = captureLogs.stop()

      assert.strictEqual(res.status, 413)
      assert.match(captured, /413 POST \/describe/, `expected the refusal to be logged, got: ${captured}`)
      assert.strictEqual(captured.includes('failed to parse multipart form'), false, 'it should not be logged as an error')
      assert.strictEqual((await sendForm(app, [{ filename: 'small.txt', contents: 'x' }])).status, 200, 'the next upload should be unaffected')
      await waitUntilEmpty(tmpDir)
    })

    // a browser does not look at the response until all of what it is sending has been taken, and formidable stops taking it partway through some files, depending on what is in them
    it('should take the rest of an upload that is too big, so that the browser gets to see the response', async () => {
      const server = http.createServer(await appWith({ maxFileSize: 100000 })).listen(0)
      await once(server, 'listening')
      const file = Buffer.alloc(50000000, 'x\r\n--roosevelt\r\n') // lines that start out like the boundary between the parts of the form are what makes it stop
      const start = Buffer.from('--rooseveltTestBoundary\r\nContent-Disposition: form-data; name="upload"; filename="big.txt"\r\nContent-Type: text/plain\r\n\r\n')
      const end = Buffer.from('\r\n--rooseveltTestBoundary--\r\n')
      const socket = net.connect(server.address().port, '127.0.0.1')
      try {
        await once(socket, 'connect')
        socket.pause()
        socket.write(`POST /describe HTTP/1.1\r\nHost: localhost\r\nContent-Type: multipart/form-data; boundary=rooseveltTestBoundary\r\nContent-Length: ${start.length + file.length + end.length}\r\n\r\n`)
        socket.write(start)
        socket.write(file)
        const sent = new Promise((resolve, reject) => socket.write(end, err => err ? reject(err) : resolve(true)))
        assert.ok(await Promise.race([sent, setTimeout(10000, false, { ref: false })]), `the app stopped taking the upload with ${socket.writableLength} bytes to go`)

        const response = once(socket, 'data', { signal: AbortSignal.timeout(10000) })
        socket.resume()
        assert.match(String((await response)[0]), /^HTTP\/1\.1 413 /)
      } finally {
        socket.destroy()
        server.closeAllConnections()
        await new Promise(resolve => server.close(resolve))
      }
    })
  })
})
