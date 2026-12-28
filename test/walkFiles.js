const { describe, it, beforeEach, after } = require('node:test')

const assert = require('assert')
const fs = require('./util/fs')
const path = require('path')
const walkFiles = require('../lib/tools/walkFiles')
const roosevelt = require('../roosevelt')

const noSymlinks = { skip: process.platform === 'win32' && 'windows only lets some users make symlinks to files' }

describe('listing the files in a directory', () => {
  const appDir = path.join(__dirname, 'app/walkFiles')
  const appConfig = {
    appDir,
    mode: 'production',
    makeBuildArtifacts: true,
    csrfProtection: false,
    expressSession: false,
    http: { enable: false },
    https: { enable: false },
    viewEngine: 'html: teddy',
    css: { compiler: { enable: true, module: 'less' } },
    logging: { methods: { http: false, info: false, warn: true, error: true } }
  }
  const listed = path.join(appDir, 'listed')
  const write = file => fs.outputFileSync(path.join(appDir, file), file)
  const symlink = (target, file) => fs.symlinkSync(target, path.join(appDir, file))

  // the files listed, relative to the directory
  const list = options => walkFiles(listed, options).map(file => path.relative(listed, file).split(path.sep).join('/'))

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    write('listed/b.txt')
    write('listed/a.txt')
    write('listed/nested/deeper/c.txt')
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should list the files in every directory below it, in order, and no directories', () => {
    fs.ensureDirSync(path.join(listed, 'empty'))

    assert.deepStrictEqual(list(), ['a.txt', 'b.txt', 'nested/deeper/c.txt'])
  })

  it('should list nothing when there is no directory', () => {
    assert.deepStrictEqual(walkFiles(path.join(appDir, 'missing')), [])
  })

  it('should list what is in a directory a symlink leads to, everywhere there is one, rather than the symlink', noSymlinks, () => {
    write('elsewhere/d.txt')
    symlink('../elsewhere', 'listed/linked')
    symlink('../../elsewhere', 'listed/nested/linked')
    symlink('../elsewhere/d.txt', 'listed/file.txt')

    assert.deepStrictEqual(list(), ['a.txt', 'b.txt', 'file.txt', 'linked/d.txt', 'nested/deeper/c.txt', 'nested/linked/d.txt'])
    assert.deepStrictEqual(list({ followSymlinks: false }), ['a.txt', 'b.txt', 'file.txt', 'linked', 'nested/deeper/c.txt', 'nested/linked'])
  })

  it('should not follow a symlink that leads back to a directory it is in', noSymlinks, () => {
    symlink('..', 'listed/nested/around')
    symlink('.', 'listed/self')

    assert.deepStrictEqual(list(), ['a.txt', 'b.txt', 'nested/deeper/c.txt'])
  })

  it('should list a symlink that leads nowhere, so that it can be reported', noSymlinks, () => {
    symlink('nowhere.txt', 'listed/broken.txt')
    symlink('loop.txt', 'listed/loop.txt')

    assert.deepStrictEqual(list(), ['a.txt', 'b.txt', 'broken.txt', 'loop.txt', 'nested/deeper/c.txt'])
  })

  it('should build the pages and css in a directory that is a symlink without reporting an error', noSymlinks, async () => {
    fs.outputFileSync(path.join(appDir, 'shared/pages/page.html'), '<p>a page</p>')
    fs.outputFileSync(path.join(appDir, 'shared/css/styles.less'), 'p { color: red; }')
    for (const folder of ['pages', 'css']) {
      fs.ensureDirSync(path.join(appDir, 'statics', folder))
      symlink(path.join(appDir, 'shared', folder), `statics/${folder}/linked`)
    }

    await roosevelt(appConfig).initServer()

    assert.strictEqual(fs.readFileSync(path.join(appDir, 'public/linked/page.html'), 'utf8'), '<p>a page</p>')
    assert.match(fs.readFileSync(path.join(appDir, 'public/css/linked/styles.css'), 'utf8'), /color:\s*red/)
  })

  it('should start an app with symlinks that lead back to the folder they are in', noSymlinks, async () => {
    for (const folder of ['mvc/controllers', 'mvc/models', 'mvc/views', 'statics/pages', 'statics/css', 'statics/js', 'public']) {
      fs.ensureDirSync(path.join(appDir, folder))
      symlink('.', `${folder}/around`)
    }
    fs.outputFileSync(path.join(appDir, 'mvc/controllers/page.js'), "module.exports = router => { router.route('/page').get((req, res) => res.send('a page')) }\n")

    const app = roosevelt({ ...appConfig, clientModels: { enable: true }, clientViews: { enable: true }, clientControllers: { enable: true } })
    await app.initServer()

    assert.strictEqual(app.expressApp.get('router').stack.filter(({ route }) => route?.path === '/page').length, 1)
  })
})
