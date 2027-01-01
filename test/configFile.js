const { describe, it, beforeEach, after, afterEach } = require('node:test')
const rooseveltConfig = require('../config')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const { execFileSync } = require('child_process')
const captureLogs = require('./util/captureLogs')
const roosevelt = require('../roosevelt')

describe('config file', () => {
  const appDir = path.join(__dirname, 'app/configFile')
  const quiet = { logging: { methods: { http: false, info: false, warn: false, error: false } }, csrfProtection: false, expressSession: false }

  // makes a folder that is only used once, since config files are kept in the module cache
  let run = 0
  function freshDir () {
    run++
    const dir = path.join(appDir, 'run' + run)
    fs.ensureDirSync(dir)
    return dir
  }

  function params (dir, options = {}) {
    return roosevelt({ appDir: dir, ...quiet, ...options }).expressApp.get('params')
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  describe('which files are read', () => {
    it('should read rooseveltConfig.js', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, 'rooseveltConfig.js'), 'module.exports = { http: { port: 20001 } }')

      assert.strictEqual(params(dir).http.port, 20001)
    })

    it('should read roosevelt.config.js', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), 'module.exports = { http: { port: 20002 } }')

      assert.strictEqual(params(dir).http.port, 20002)
    })

    it('should prefer roosevelt.config.js when both are present', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, 'rooseveltConfig.js'), 'module.exports = { http: { port: 20003 } }')
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), 'module.exports = { http: { port: 20004 } }')

      assert.strictEqual(params(dir).http.port, 20004)
    })

    it('should no longer read roosevelt.config.json', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'roosevelt.config.json'), { http: { port: 20006 } })

      assert.notStrictEqual(params(dir).http.port, 20006)
    })

    it('should no longer read rooseveltConfig.json', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), { http: { port: 20005 } })

      assert.notStrictEqual(params(dir).http.port, 20005)
    })

    it('should let the constructor win over the config file', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, 'rooseveltConfig.js'), 'module.exports = { http: { port: 20007 } }')

      assert.strictEqual(params(dir, { http: { port: 20008 } }).http.port, 20008)
    })

    it('should continue when there is no config file at all', () => {
      assert.ok(params(freshDir()).http.port, 'the defaults should still apply')
    })
  })

  describe('the .env file', () => {
    afterEach(() => {
      for (const name of ['FROM_FILE', 'FROM_EXAMPLE', 'ALREADY_SET', 'HTTPS_PORT']) delete process.env[name]
    })

    it('should be loaded before the config file, and leave variables that are already set alone', () => {
      const dir = freshDir()
      process.env.ALREADY_SET = 'before'
      fs.outputFileSync(path.join(dir, '.env'), 'FROM_FILE="a value" # a comment\nALREADY_SET=after\nHTTPS_PORT=20011\n')
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), 'module.exports = { favicon: process.env.FROM_FILE, routePrefix: process.env.ALREADY_SET }')

      const { favicon, routePrefix, https } = params(dir)
      assert.strictEqual(favicon, 'a value')
      assert.strictEqual(routePrefix, '/before')
      assert.strictEqual(https.port, 20011, 'variables that roosevelt reads itself can be in it too')
    })

    it('should be ignored when it is a folder', () => {
      const dir = freshDir()
      fs.ensureDirSync(path.join(dir, '.env'))
      captureLogs.start()
      params(dir, { logging: { methods: { warn: true } } })
      assert.strictEqual(captureLogs.stop(), '')
    })

    it('should be warned about when it cannot be read', { skip: (process.platform === 'win32' || process.getuid() === 0) && 'the file can always be read here' }, () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, '.env'), 'FROM_FILE=1')
      fs.chmodSync(path.join(dir, '.env'), 0)
      captureLogs.start()
      params(dir, { logging: { methods: { warn: true } } })
      assert.match(captureLogs.stop(), /Could not load your app's \.env file: .*EACCES/)
    })

    it('should make it from the example file when there is none, and load it like any other', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, '.env.example'), 'FROM_EXAMPLE="from the example"\n')
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), 'module.exports = { favicon: process.env.FROM_EXAMPLE }')
      assert.strictEqual(params(dir).favicon, 'from the example')
      assert.ok(fs.existsSync(path.join(dir, '.env')))
    })

    it('should make the .env readable and writable by its owner only, since it will hold passwords', { skip: process.platform === 'win32' && 'windows has no file modes to set' }, () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, '.env.example'), 'FROM_EXAMPLE=1\n')
      params(dir)
      assert.strictEqual(fs.statSync(path.join(dir, '.env')).mode & 0o777, 0o600)
    })

    it('should take the name of the example from envExample, and make none when it is false', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, '.env.starter'), 'FROM_EXAMPLE="renamed"\n')
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), 'module.exports = { favicon: process.env.FROM_EXAMPLE }')
      assert.strictEqual(params(dir, { envExample: '.env.starter' }).favicon, 'renamed')

      const other = freshDir()
      fs.outputFileSync(path.join(other, '.env.example'), 'FROM_EXAMPLE=1\n')
      captureLogs.start()
      params(other, { envExample: false, logging: { methods: { warn: true } } })
      assert.strictEqual(captureLogs.stop(), '')
      assert.strictEqual(fs.existsSync(path.join(other, '.env')), false)
    })

    it('should leave an .env that already exists alone, even when there is an example', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, '.env'), 'FROM_EXAMPLE="mine"\n')
      fs.outputFileSync(path.join(dir, '.env.example'), 'FROM_EXAMPLE="the example"\n')
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), 'module.exports = { favicon: process.env.FROM_EXAMPLE }')
      assert.strictEqual(params(dir).favicon, 'mine')
    })
  })

  describe('refs', () => {
    it('should resolve against params roosevelt derives rather than what was written in the file', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'package.json'), { name: 'x', version: '2.3.4' })

      const p = params(dir, {
        versionedPublic: true,
        symlinks: [{ source: rooseveltConfig.ref(param => param.js.sourcePath), dest: rooseveltConfig.ref(param => path.join(param.publicFolder, 'js')) }]
      })

      assert.strictEqual(p.symlinks[0].source, p.js.sourcePath)
      assert.ok(p.symlinks[0].dest.includes('2.3.4'), 'the ref should see the public folder after versioning was applied')
    })

    it('should resolve against params as they are once the mode and environment variables are applied', () => {
      const read = (options, ...names) => {
        const values = params(freshDir(), { ...options, html: { models: { read: rooseveltConfig.ref(params => names.map(name => name.split('.').reduce((value, key) => value[key], params))) } } })
        return values.html.models.read
      }

      assert.deepStrictEqual(read({ mode: 'development' }, 'minify', 'hostPublic', 'trustProxy'), [false, true, false])
      assert.deepStrictEqual(read({ mode: 'production-proxy' }, 'localhostOnly', 'hostPublic', 'trustProxy', 'htmlValidator.enable'), [true, false, 1, false])
      assert.deepStrictEqual(read({ routePrefix: 'foo/' }, 'routePrefix'), ['/foo'])

      Object.assign(process.env, { SWAP_HTTPS_TO_HTTP: 'true', PORT: '5555' })
      try {
        assert.deepStrictEqual(read({ http: { enable: false }, https: { enable: true } }, 'http.enable', 'http.port', 'https.enable'), [true, 5555, false])
      } finally {
        delete process.env.SWAP_HTTPS_TO_HTTP
        delete process.env.PORT
      }
    })

    it('should keep the type the ref returns', () => {
      const p = params(freshDir(), {
        https: { port: rooseveltConfig.ref(param => param.http.port + 1) },
        hostPublic: rooseveltConfig.ref(() => false)
      })

      assert.strictEqual(typeof p.https.port, 'number', 'a number should not be turned into a string')
      assert.strictEqual(p.hostPublic, false)
    })

    it('should resolve a ref that reads a value another ref produced', () => {
      const p = params(freshDir(), {
        css: { allowlist: [rooseveltConfig.ref(param => path.join(param.staticsRoot, 'a.css'))] },
        // copy is resolved before css
        copy: [{ source: rooseveltConfig.ref(param => param.css.allowlist[0]), dest: 'public/a.css' }]
      })

      assert.strictEqual(p.copy[0].source, p.css.allowlist[0])
      assert.ok(!String(p.copy[0].source).includes('$'), 'the value should be fully resolved')
    })

    it('should say which params are stuck when refs wait on each other', () => {
      assert.throws(() => params(freshDir(), {
        localhostOnly: rooseveltConfig.ref(param => param.hostPublic),
        hostPublic: rooseveltConfig.ref(param => param.localhostOnly)
      }), err => {
        assert.ok(err.message.includes('localhostOnly'), 'the message should name the params involved')
        assert.ok(err.message.includes('hostPublic'), 'the message should name both of them')
        return true
      })
    })

    it('should stop on a ref that returns itself forever', () => {
      const loop = rooseveltConfig.ref(() => loop)

      assert.throws(() => params(freshDir(), { localhostOnly: loop }), /could not work out a value/)
    })

    it('should cope with a config object that contains itself', () => {
      const loop = { name: 'loop' }
      loop.self = loop

      assert.strictEqual(params(freshDir(), { helmet: loop }).helmet.name, 'loop')
    })

    it('should still resolve a long chain of refs', () => {
      const p = params(freshDir(), {
        localhostOnly: rooseveltConfig.ref(param => param.hostPublic),
        hostPublic: rooseveltConfig.ref(param => param.versionedPublic),
        versionedPublic: rooseveltConfig.ref(param => param.minify)
      })

      assert.strictEqual(p.localhostOnly, p.minify, 'a value should travel the whole chain')
    })

    it('should refuse anything that is not a function', () => {
      assert.throws(() => rooseveltConfig.ref('not a function'), /takes a function/)
    })

    it('should leave params that are legitimately functions alone', () => {
      const onServerInit = () => {}

      assert.strictEqual(params(freshDir(), { onServerInit }).onServerInit, onServerInit)
    })
  })

  describe('migration script', () => {
    // runs the script and returns what it printed
    const migrate = dir => execFileSync(process.execPath, [path.join(__dirname, '../lib/scripts/migrateConfig.js'), dir], { stdio: 'pipe', encoding: 'utf8' })

    it('should convert a JSON config into a js config, turning template values into refs', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), {
        http: { port: 20009 },
        symlinks: [{ source: '${staticsRoot}/js', dest: '${publicFolder}/js' }] // eslint-disable-line no-template-curly-in-string
      })

      migrate(dir)

      const written = fs.readFileSync(path.join(dir, 'roosevelt.config.js'), 'utf8')

      assert.ok(written.includes("const { ref } = require('roosevelt/config')"), 'the generated file should import the config helper')
      assert.ok(written.includes('source: ref(params =>'), 'template values should become refs')
      assert.ok(written.includes('port: 20009'), 'plain values should carry over')
    })

    it('should convert a roosevelt.config.json as well as a rooseveltConfig.json', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'roosevelt.config.json'), { http: { port: 20011 } })

      migrate(dir)

      assert.ok(fs.readFileSync(path.join(dir, 'roosevelt.config.js'), 'utf8').includes('port: 20011'))
    })

    it('should merge both json config names when an app somehow has both', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'roosevelt.config.json'), { versionedPublic: true, http: { port: 333 } })
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), { http: { port: 444 } })

      const output = migrate(dir)
      const written = fs.readFileSync(path.join(dir, 'roosevelt.config.js'), 'utf8')

      assert.ok(written.includes('versionedPublic: true'), 'a param set in only one of them should survive')
      assert.ok(written.includes('port: 444'), 'rooseveltConfig.json should win where both set the same param')
      assert.strictEqual(written.includes('port: 333'), false, 'the value that was being overridden should not come through')
      assert.ok(output.includes('roosevelt.config.json') && output.includes('rooseveltConfig.json'), 'both files should be named as sources')
    })

    it('should convert a rooseveltConfig key in package.json', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'package.json'), { name: 'x', rooseveltConfig: { http: { port: 20010 } } })

      migrate(dir)

      assert.ok(fs.readFileSync(path.join(dir, 'roosevelt.config.js'), 'utf8').includes('port: 20010'))
    })

    it('should merge every place a config lived rather than picking one', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'package.json'), { name: 'x', rooseveltConfig: { versionedPublic: true, http: { port: 111 } } })
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), { http: { port: 222 } })

      migrate(dir)
      const written = fs.readFileSync(path.join(dir, 'roosevelt.config.js'), 'utf8')

      assert.ok(written.includes('versionedPublic: true'), 'a param set only in package.json should survive')
      assert.ok(written.includes('port: 222'), 'the config file should win where both set the same param')
      assert.strictEqual(written.includes('port: 111'), false, 'the value that was being overridden should not come through')
    })

    it('should name every source it migrated so nothing is left behind', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'package.json'), { name: 'x', rooseveltConfig: { versionedPublic: true } })
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), { http: { port: 222 } })

      const output = migrate(dir)

      assert.ok(output.includes('package.json'), 'the package.json key should be mentioned')
      assert.ok(output.includes('rooseveltConfig.json'), 'the config file should be mentioned')
    })

    it('should say what is wrong with a JSON config that has a syntax error', () => {
      const dir = freshDir()
      fs.outputFileSync(path.join(dir, 'rooseveltConfig.json'), '{ "http": { "port": 1 }')

      assert.throws(() => migrate(dir), err => {
        assert.strictEqual(err.status, 1)
        assert.match(err.stderr, /rooseveltConfig\.json/, `stderr should name the file, got: ${err.stderr}`)
        assert.match(err.stderr, /JSON/, `stderr should give the reason, got: ${err.stderr}`)
        return true
      })
      assert.strictEqual(fs.existsSync(path.join(dir, 'roosevelt.config.js')), false)
    })

    it('should refuse to overwrite a js config that already exists', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), { http: { port: 1 } })
      fs.outputFileSync(path.join(dir, 'roosevelt.config.js'), 'module.exports = {}')

      assert.throws(() => migrate(dir), err => {
        assert.strictEqual(err.status, 1)
        assert.match(err.stderr, /roosevelt\.config\.js already exists/, `stderr should say why it refused, got: ${err.stderr}`)
        return true
      })
      assert.strictEqual(fs.readFileSync(path.join(dir, 'roosevelt.config.js'), 'utf8'), 'module.exports = {}', 'the existing config should be left exactly as it was')
    })

    it('should refuse when a rooseveltConfig.js already exists, since the new file would be read in its place', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), { http: { port: 1 } })
      fs.outputFileSync(path.join(dir, 'rooseveltConfig.js'), 'module.exports = {}')

      assert.throws(() => migrate(dir), err => {
        assert.strictEqual(err.status, 1)
        assert.match(err.stderr, /rooseveltConfig\.js already exists/, `stderr should say why it refused, got: ${err.stderr}`)
        return true
      })
      assert.strictEqual(fs.existsSync(path.join(dir, 'roosevelt.config.js')), false, 'nothing should have been written to shadow the existing config')
    })

    // runs the script and loads what it wrote. the app has no node_modules, so roosevelt/config is loaded from this repo
    function migrateAndLoad (dir) {
      migrate(dir)
      const file = path.join(dir, 'roosevelt.config.js')
      const written = fs.readFileSync(file, 'utf8').replace("require('roosevelt/config')", `require(${JSON.stringify(path.join(__dirname, '../config'))})`)
      const loadable = path.join(dir, 'loadable.config.js')
      fs.writeFileSync(loadable, written)
      return require(loadable)
    }

    it('should write strings with newlines and other special characters as valid javascript', () => {
      const dir = freshDir()
      const values = { multiLine: 'line one\nline two', tab: 'a\tb', quote: "it's", backslash: 'C:\\dir', unicode: 'caf\u00e9', carriage: 'a\r\nb' }
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), { html: { models: values } })

      assert.deepStrictEqual(migrateAndLoad(dir).html.models, values)
    })

    it('should keep the type of a param when a templated value is nothing but that param', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), {
        localhostOnly: '${hostPublic}', // eslint-disable-line no-template-curly-in-string
        https: { port: '${ http.port }' } // eslint-disable-line no-template-curly-in-string
      })

      const config = migrateAndLoad(dir)
      const params = { hostPublic: false, http: { port: 4000 } }

      assert.strictEqual(rooseveltConfig.ref.resolve(config.localhostOnly, params), false)
      assert.strictEqual(rooseveltConfig.ref.resolve(config.https.port, params), 4000)
    })

    it('should keep backticks, backslashes and stray dollar braces in a templated value as literal text', () => {
      const dir = freshDir()
      fs.outputJsonSync(path.join(dir, 'rooseveltConfig.json'), {
        a: '${staticsRoot}/`quoted`\\path\nnext', // eslint-disable-line no-template-curly-in-string
        b: '${publicFolder}/${unclosed', // eslint-disable-line no-template-curly-in-string
        c: '\\${staticsRoot}\r' // eslint-disable-line no-template-curly-in-string
      })

      const config = migrateAndLoad(dir)
      const params = { staticsRoot: '/app/statics', publicFolder: '/app/public' }

      assert.strictEqual(rooseveltConfig.ref.resolve(config.a, params), '/app/statics/`quoted`\\path\nnext')
      assert.strictEqual(rooseveltConfig.ref.resolve(config.b, params), '/app/public/${unclosed') // eslint-disable-line no-template-curly-in-string
      assert.strictEqual(rooseveltConfig.ref.resolve(config.c, params), '\\/app/statics\r')
    })
  })
})
