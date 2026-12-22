const { describe, it, beforeEach, after } = require('node:test')

const assert = require('assert')
const fs = require('fs-extra')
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

  // what is listed, relative to the directory, both ways of asking for it
  async function list () {
    const files = await walkFiles(listed)
    assert.deepStrictEqual(walkFiles.sync(listed), files)
    return files.map(file => path.relative(listed, file).split(path.sep).join('/'))
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    write('listed/b.txt')
    write('listed/a.txt')
    write('listed/nested/deeper/c.txt')
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should list the files in every directory below it, in order, and no directories', async () => {
    fs.ensureDirSync(path.join(listed, 'empty'))

    assert.deepStrictEqual(await list(), ['a.txt', 'b.txt', 'nested/deeper/c.txt'])
  })

  it('should list what is in a directory a symlink leads to, everywhere there is one, rather than the symlink', noSymlinks, async () => {
    write('elsewhere/d.txt')
    symlink('../elsewhere', 'listed/linked')
    symlink('../../elsewhere', 'listed/nested/linked')
    symlink('../elsewhere/d.txt', 'listed/file.txt')

    assert.deepStrictEqual(await list(), ['a.txt', 'b.txt', 'file.txt', 'linked/d.txt', 'nested/deeper/c.txt', 'nested/linked/d.txt'])
  })

  it('should not follow a symlink that leads back to a directory it is in', noSymlinks, async () => {
    symlink('..', 'listed/nested/around')
    symlink('.', 'listed/self')

    assert.deepStrictEqual(await list(), ['a.txt', 'b.txt', 'nested/deeper/c.txt'])
  })

  it('should list a symlink that leads nowhere, so that it can be reported', noSymlinks, async () => {
    symlink('nowhere.txt', 'listed/broken.txt')
    symlink('loop.txt', 'listed/loop.txt')

    assert.deepStrictEqual(await list(), ['a.txt', 'b.txt', 'broken.txt', 'loop.txt', 'nested/deeper/c.txt'])
  })

  // the symlink itself used to be taken for a page and a stylesheet that could not be read, which was reported as an error on every start, and which an unexpected error in the output of a test makes this fail for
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

  // these are the folders that are gone through when an app starts in production mode, any of which used to stop it from starting in bun
  it('should start an app with symlinks that lead back to the folder they are in', noSymlinks, async () => {
    for (const folder of ['mvc/controllers', 'mvc/models', 'mvc/views', 'statics/pages', 'statics/css', 'statics/js', 'public']) {
      fs.ensureDirSync(path.join(appDir, folder))
      symlink('.', `${folder}/around`)
    }
    fs.outputFileSync(path.join(appDir, 'mvc/controllers/page.js'), "module.exports = router => { router.route('/page').get((req, res) => res.send('a page')) }\n")

    const app = roosevelt({ ...appConfig, clientModels: { enable: true }, clientViews: { enable: true }, clientControllers: { enable: true } })
    await app.initServer()

    assert.deepStrictEqual(app.expressApp.get('routes').map(({ path }) => path).filter(path => path === '/page'), ['/page'])
  })
})
