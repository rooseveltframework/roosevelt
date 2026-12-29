const { describe, it, afterEach } = require('node:test')

const assert = require('assert')
const path = require('path')
const captureLogs = require('./util/captureLogs')
const logger = require('../logger')
const roosevelt = require('../roosevelt')

describe('the logger that any file can require', () => {
  const { info } = logger // before there is an app

  // returns what a function logs
  const logsOf = log => {
    captureLogs.start()
    log()
    return captureLogs.stop()
  }

  // makes an app and returns its logger
  const loggerOf = async methods => {
    captureLogs.start()
    const app = roosevelt({ appDir: path.join(__dirname, 'app/logger'), makeBuildArtifacts: false, logging: { methods }, csrfProtection: false, expressSession: false })
    await app.initServer()
    captureLogs.stop()
    return app.expressApp.get('logger')
  }

  afterEach(() => captureLogs.stop())

  it('should work when there is no app', () => {
    assert.match(logsOf(() => logger.error('no app yet')), /no app yet/)
    assert.match(logsOf(() => info('no app yet')), /no app yet/)
  })

  it('should go by the config of the app, however early it was required', async () => {
    const appLogger = await loggerOf({ info: false, audit: { type: 'info', prefix: '🔎' } })
    assert.strictEqual(logsOf(() => { logger.info('hidden'); info('hidden'); logger.log('hidden') }), '')
    assert.match(logsOf(() => logger.audit('a method of the app\'s own')), /a method of the app's own/)
    assert.strictEqual(logger.style('bold', 'text'), appLogger.style('bold', 'text'))
    assert.strictEqual(logger.params, appLogger.params)

    logger.disableLogging()
    assert.strictEqual(appLogger.silent, true)
    assert.strictEqual(logsOf(() => appLogger.error('hidden')), '')
  })

  it('should have methods that a test can replace and put back', async t => {
    const mocked = t.mock.method(logger, 'error', () => {})
    assert.strictEqual(logsOf(() => logger.error('hidden')), '')
    assert.deepStrictEqual(mocked.mock.calls[0].arguments, ['hidden'])
    mocked.mock.restore()

    const { warn } = logger
    const warnings = []
    logger.warn = message => warnings.push(message)
    assert.strictEqual(logsOf(() => logger.warn('kept')), '')
    assert.deepStrictEqual(warnings, ['kept'])
    logger.warn = warn

    // they still use the logger of whichever app comes next
    await loggerOf({ error: false, warn: true, audit: { type: 'info' } })
    assert.match(logsOf(() => { logger.error('hidden'); logger.warn('shown') }), /^[^h]*shown\n$/)
    assert.ok('audit' in logger)
    assert.ok(!('missing' in logger))
  })

  it('should use the logger of the app that was made last', async () => {
    await loggerOf({ info: false, warn: false })
    await loggerOf({ info: false, warn: true })
    assert.match(logsOf(() => { logger.info('hidden'); logger.warn('shown') }), /^[^h]*shown\n$/)
  })
})
