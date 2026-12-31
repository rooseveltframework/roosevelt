const { describe, it, beforeEach, afterEach, after } = require('node:test')

const assert = require('assert')
const { fork } = require('child_process')
const { once } = require('events')
const path = require('path')
const { setTimeout: sleep } = require('timers/promises')
const captureLogs = require('./util/captureLogs')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')

describe('helper programs', () => {
  const appDir = path.join(__dirname, 'app/helperPrograms')
  let app

  beforeEach(async () => {
    // windows can hold on to a program's folder for a moment after the program is killed, and rmSync does not retry that in node 22
    await fs.promises.rm(appDir, { recursive: true, force: true, maxRetries: 10 })

    // a program that writes down how it was started, then runs until it is stopped. told to be stubborn, it does not stop when asked
    fs.outputFileSync(path.join(appDir, 'program.js'), `
      const fs = require('fs')
      const [file, isStubborn] = process.argv.slice(2)
      process.on('SIGTERM', () => {
        if (isStubborn) return
        fs.appendFileSync(file, 'stopped')
        process.exit()
      })
      console.log('hello from the program')
      fs.writeFileSync(file + '.writing', JSON.stringify({ pid: process.pid, cwd: process.cwd(), env: process.env }) + '\\n')
      fs.renameSync(file + '.writing', file)
      setInterval(() => {}, 1000)
    `)
    captureLogs.start()
  })

  afterEach(async () => {
    await app?.stopServer({ persistProcess: true })
    app = undefined
    delete process.env.A_SECRET
    delete process.env.MY_HELPER_SETTING
    delete process.env.ROOSEVELT_LOGGER_ENABLE_PREFIX
  })

  after(() => fs.promises.rm(appDir, { recursive: true, force: true, maxRetries: 10 }))

  const params = helperPrograms => ({
    appDir,
    mode: 'development',
    makeBuildArtifacts: false,
    csrfProtection: false,
    expressSession: false,
    htmlValidator: { enable: false },
    frontendReload: { enable: false },
    logging: { methods: { http: false } },
    http: { port: 30510 },
    helperPrograms
  })
  const program = (...args) => ({ name: 'Helper', command: process.execPath, args: [path.join(appDir, 'program.js'), ...args] })

  async function startApp (helperPrograms, options) {
    app = roosevelt({ ...params(helperPrograms), ...options })
    await app.startServer()
  }

  // waits for something to be the case
  async function until (check, what) {
    for (let waited = 0; waited < 10000; waited += 20) {
      if (check()) return
      await sleep(20)
    }
    assert.fail(`${what} did not happen. the logs were: ${captureLogs.peek()}`)
  }

  // waits for a program to write down how it was started
  async function started (file) {
    await until(() => fs.existsSync(file), 'the program starting')
    return JSON.parse(fs.readFileSync(file, 'utf8').split('\n')[0])
  }

  function isRunning (pid) {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }

  it('should start a program with its own settings, but without the rest of the app\'s environment', async () => {
    const file = path.join(appDir, 'first')
    fs.ensureDirSync(path.join(appDir, 'folder'))
    process.env.A_SECRET = 'the database password'
    await startApp([{ ...program(file), cwd: 'folder', env: { ITS_OWN: 'setting' }, url: 'http://localhost:8025' }])

    const { cwd, env } = await started(file)
    assert.strictEqual(cwd, fs.realpathSync(path.join(appDir, 'folder')))
    assert.strictEqual(env.ITS_OWN, 'setting')
    assert.ok(env.PATH || env.Path)
    assert.strictEqual(env.A_SECRET, undefined)
    assert.strictEqual(env.NODE_ENV, undefined)
    assert.ok(!Object.keys(env).some(name => name.startsWith('NODE_CHANNEL')), 'the program should not know about the process that runs it')
    assert.match(captureLogs.peek(), /starting Helper ➡️ {2}http:\/\/localhost:8025/)
  })

  it('should give a program the app\'s environment variables that begin with the prefixes it lists, along with the general ones', async () => {
    const file = path.join(appDir, 'first')
    process.env.MY_HELPER_SETTING = 'a setting of its own'
    process.env.A_SECRET = 'the database password'
    await startApp([{ ...program(file), envPrefixes: ['MY_HELPER_'] }])

    const { env } = await started(file)
    assert.strictEqual(env.MY_HELPER_SETTING, 'a setting of its own')
    assert.ok(env.PATH || env.Path)
    assert.strictEqual(env.A_SECRET, undefined)
  })

  it('should wait for the program to stop when the app is stopped, after the app\'s own onAppExit event', async () => {
    const file = path.join(appDir, 'first')
    let wasRunning
    await startApp([program(file)], {
      onAppExit: async () => {
        await sleep(50)
        wasRunning = isRunning((await started(file)).pid)
      }
    })
    const { pid } = await started(file)

    await app.stopServer({ persistProcess: true })
    assert.strictEqual(wasRunning, true)
    assert.strictEqual(isRunning(pid), false)
    if (process.platform !== 'win32') assert.match(fs.readFileSync(file, 'utf8'), /stopped$/) // windows has no signals to ask with
    assert.doesNotMatch(captureLogs.peek(), /is not running/)

    // and start another one if the app is started again
    fs.rmSync(file)
    await app.startServer()
    assert.notStrictEqual((await started(file)).pid, pid)
  })

  it('should stop the program when the app is killed or crashes', async () => {
    const main = path.join(appDir, 'app.js')
    fs.outputFileSync(main, `
      const app = require(${JSON.stringify(path.join(__dirname, '../roosevelt'))})(JSON.parse(process.argv[2]))
      app.startServer().then(() => process.send('started'))
      process.on('message', () => { throw new Error('crashed') })
    `)
    for (const end of [child => child.kill('SIGKILL'), child => child.send('crash')]) {
      const file = path.join(appDir, 'first')
      fs.rmSync(file, { force: true })
      const child = fork(main, [JSON.stringify(params([program(file)]))], { stdio: 'ignore' })
      await once(child, 'message')
      const { pid } = await started(file)
      assert.ok(isRunning(pid))

      end(child)
      await once(child, 'exit')
      await until(() => !isRunning(pid), 'the program stopping')
    }
  })

  it('should stop what the program started along with it', { skip: process.platform === 'win32' }, async () => {
    const file = path.join(appDir, 'first')
    await startApp([{ name: 'Helper', command: 'sh', args: ['-c', `"${process.execPath}" "${path.join(appDir, 'program.js')}" "${file}"; echo done`] }])
    const { pid } = await started(file)
    await app.stopServer({ persistProcess: true })
    await until(() => !isRunning(pid), 'the program that the shell started stopping')
  })

  it('should kill a program that does not stop when asked', { skip: process.platform === 'win32' }, async () => {
    const file = path.join(appDir, 'first')
    await startApp([program(file, 'stubborn')], { shutdownTimeout: 200 })
    const { pid } = await started(file)
    await app.stopServer({ persistProcess: true })
    await until(() => !isRunning(pid), 'the program being killed')
  })

  it('should say so when a program cannot start or stops by itself, and keep the app running', async () => {
    await startApp([
      { command: 'noSuchProgram' },
      { name: 'Crashes', command: process.execPath, args: ['-e', 'console.error("one\\ntwo\\nthree\\nfour\\nfive\\nthe port is taken"); process.exitCode = 3'], neededFor: 'reading mail' },
      { name: 'Finishes', command: process.execPath, args: ['-e', ''] },
      { name: 'No command' }
    ])
    await until(() => ['noSuchProgram is not', 'Crashes is not', 'Finishes has', 'No command is not'].every(text => captureLogs.peek().includes(text)), 'every program ending')
    const logs = captureLogs.peek()
    assert.match(logs, /noSuchProgram is not running, because it stopped with exit code 127\. The last it had to say was:\n.*noSuchProgram/)
    assert.match(logs, /Crashes is not running, because it stopped with exit code 3\. It is needed for reading mail\. The last it had to say was:\ntwo\nthree\nfour\nfive\nthe port is taken/)
    assert.match(logs, /No command is not running.*\n.*argument must be of type string/)
    assert.ok(app.expressApp.get('httpServer').listening)
  })

  it('should only show what a program prints when asked to', async () => {
    await startApp([{ ...program(path.join(appDir, 'first')), logs: true }, { ...program(path.join(appDir, 'second')), name: 'Quiet' }])
    await started(path.join(appDir, 'first'))
    await started(path.join(appDir, 'second'))
    await until(() => captureLogs.peek().includes('Helper: hello from the program'), 'the output being logged')
    await sleep(100)
    assert.ok(!captureLogs.peek().includes('Quiet: hello'))
  })

  it('should put the program\'s own emoji in front of its lines in the logs', async () => {
    process.env.ROOSEVELT_LOGGER_ENABLE_PREFIX = 'true' // the logger leaves emoji out on windows otherwise
    await startApp([
      { name: 'Mail', emoji: '📬', command: process.execPath, args: ['-e', 'console.log("hello")'], logs: true },
      { name: 'Other', command: process.execPath, args: ['-e', ''] }
    ])
    await until(() => ['Mail has finished', 'Other has finished'].every(text => captureLogs.peek().includes(text)), 'both programs finishing')
    const logs = captureLogs.peek()
    for (const line of [/📬 {2}.*starting Mail/, /📬 {2}Mail: hello/, /📬 {2}.*Mail has finished/, /🧰 {2}.*starting Other/, /🧰 {2}.*Other has finished/]) assert.match(logs, line)
  })

  it('should only start a program in the modes it is for, and not when the app is only built', async () => {
    const files = ['first', 'second', 'third'].map(name => path.join(appDir, name))
    await startApp([program(files[0]), { ...program(files[1]), modes: ['development', 'production'] }, { ...program(files[2]), modes: ['production-proxy'] }], { mode: 'production' })
    await started(files[1])
    await app.stopServer({ persistProcess: true })
    assert.deepStrictEqual(files.map(file => fs.existsSync(file)), [false, true, false])

    fs.rmSync(files[1])
    await startApp([program(files[0])], { buildOnly: true })
    await sleep(300)
    assert.strictEqual(fs.existsSync(files[0]), false)
  })
})
