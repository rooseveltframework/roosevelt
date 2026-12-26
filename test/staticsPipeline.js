const { describe, it, after, beforeEach } = require('node:test')
const captureLogs = require('./util/captureLogs')

const assert = require('assert')
const fs = require('fs-extra')
const path = require('path')
const roosevelt = require('../roosevelt')
const gitignoreScanner = require('../lib/tools/gitignoreScanner')

describe('statics pipeline', () => {
  const appDir = path.join(__dirname, 'app/staticsPipeline')

  const appConfig = {
    appDir,
    logging: {
      methods: {
        http: false,
        info: false,
        warn: false,
        error: false,
        verbose: false
      }
    },
    makeBuildArtifacts: true,
    csrfProtection: false,
    expressSession: false,
    htmlValidator: { enable: false }
  }

  // captures everything roosevelt writes to the console while it initializes
  async function captureInit (config) {
    let captured = ''
    captureLogs.start()
    try {
      await roosevelt(config).initServer()
    } finally {
      captured = captureLogs.stop()
    }
    return captured
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.ensureDirSync(appDir)
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  describe('gitignore scanner', () => {
    const gitignorePath = path.join(appDir, '.gitignore')

    it('should return the built in list when there is no gitignore to read', () => {
      const list = gitignoreScanner(path.join(appDir, 'nonexistent.gitignore'))

      assert.ok(list.includes('node_modules'))
      assert.ok(list.includes('Thumbs.db'))
    })

    it('should return only directories when asked for the dir type', () => {
      const list = gitignoreScanner(path.join(appDir, 'nonexistent.gitignore'), 'dir')

      assert.ok(list.includes('node_modules'))
      assert.strictEqual(list.includes('Thumbs.db'), false, 'files should not be in the dir list')
    })

    it('should return only files when asked for the file type', () => {
      const list = gitignoreScanner(path.join(appDir, 'nonexistent.gitignore'), 'file')

      assert.ok(list.includes('Thumbs.db'))
      assert.strictEqual(list.includes('node_modules'), false, 'directories should not be in the file list')
    })

    it('should add entries found in the gitignore', () => {
      fs.writeFileSync(gitignorePath, 'somefolder\nanotherfolder\n')

      const list = gitignoreScanner(gitignorePath)

      assert.ok(list.includes('somefolder'))
      assert.ok(list.includes('anotherfolder'))
    })

    it('should skip blank lines and comments in the gitignore', () => {
      fs.writeFileSync(gitignorePath, '\n# a comment\n   \nkeepme\n')

      const list = gitignoreScanner(gitignorePath)

      assert.ok(list.includes('keepme'))
      assert.strictEqual(list.includes('# a comment'), false)
      assert.strictEqual(list.includes(''), false)
    })

    it('should skip source file types so that they are still processed', () => {
      fs.writeFileSync(gitignorePath, 'bundle.js\nstyles.css\nmain.less\ncomponent.jsx\ntypes.ts\n')

      const list = gitignoreScanner(gitignorePath)

      for (const entry of ['bundle.js', 'styles.css', 'main.less', 'component.jsx', 'types.ts']) {
        assert.strictEqual(list.includes(entry), false, `${entry} should not be ignored`)
      }
    })

    it('should drop wildcard entries and reduce the rest to their basename', () => {
      fs.writeFileSync(gitignorePath, '*.log\nsome/nested/folder\n')

      const list = gitignoreScanner(gitignorePath)

      assert.strictEqual(list.includes('*.log'), false, 'wildcard entries should be dropped')
      assert.ok(list.includes('folder'), 'nested paths should be reduced to their basename')
    })

    it('should not duplicate entries already in the built in list', () => {
      fs.writeFileSync(gitignorePath, 'node_modules\nnode_modules\n')

      const list = gitignoreScanner(gitignorePath)

      assert.strictEqual(list.filter(entry => entry === 'node_modules').length, 1)
    })
  })

  describe('the onBeforeStatics event', () => {
    it('should fire before anything has been written', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/teddy.txt'), 'an image stands in')
      fs.outputFileSync(path.join(appDir, 'statics/css/main.scss'), 'p { color: red; }')
      const publicDir = path.join(appDir, 'public')
      const publicFiles = () => fs.pathExistsSync(publicDir) ? fs.readdirSync(publicDir, { recursive: true }) : []
      let writtenWhenFired = null

      await roosevelt({
        ...appConfig,
        css: { compiler: { enable: true, module: 'sass' } },
        copy: [{ source: 'statics/images/teddy.txt', dest: 'public/teddy.txt' }],
        onBeforeStatics: () => {
          writtenWhenFired = publicFiles()
        }
      }).initServer()

      assert.deepStrictEqual(writtenWhenFired, [], 'nothing must have been written into the public folder yet when the event fires')

      // and the build still happened afterwards, writing what the event would have seen had it fired late, which is what makes the check above able to fail
      assert.ok(fs.pathExistsSync(path.join(publicDir, 'teddy.txt')), 'the copy should have been made')
      assert.ok(fs.pathExistsSync(path.join(publicDir, 'css/main.css')), 'the stylesheet should have been compiled')
    })

    it('should be able to add a copy that then gets made', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/late.txt'), 'added by the event')

      await roosevelt({
        ...appConfig,
        onBeforeStatics: (app) => {
          // firing before anything is written is what makes this possible
          app.get('params').copy.push({ source: 'statics/images/late.txt', dest: 'public/late.txt' })
        }
      }).initServer()

      assert.ok(fs.pathExistsSync(path.join(appDir, 'public/late.txt')), 'expected the copy the event added to have been made')
      assert.strictEqual(fs.readFileSync(path.join(appDir, 'public/late.txt'), 'utf8'), 'added by the event')
    })

    it('should be able to add a symlink that then gets made', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/teddy.txt'), 'an image stands in')

      await roosevelt({
        ...appConfig,
        onBeforeStatics: (app) => {
          app.get('params').symlinks.push({ source: path.join(appDir, 'statics/images'), dest: path.join(appDir, 'public/images') })
        }
      }).initServer()

      assert.ok(fs.pathExistsSync(path.join(appDir, 'public/images/teddy.txt')), 'expected the symlink the event added to have been made')
    })
  })

  describe('copy files', () => {
    it('should copy a file to the destination', async () => {
      fs.outputFileSync(path.join(appDir, 'source/thing.txt'), 'copy me')

      await roosevelt({ ...appConfig, copy: [{ source: 'source/thing.txt', dest: 'public/thing.txt' }] }).initServer()

      assert.strictEqual(fs.readFileSync(path.join(appDir, 'public/thing.txt'), 'utf8'), 'copy me')
    })

    it('should copy a whole folder to the destination', async () => {
      fs.outputFileSync(path.join(appDir, 'source/nested/a.txt'), 'a')
      fs.outputFileSync(path.join(appDir, 'source/nested/b.txt'), 'b')

      await roosevelt({ ...appConfig, copy: [{ source: 'source/nested', dest: 'public/nested' }] }).initServer()

      assert.ok(fs.pathExistsSync(path.join(appDir, 'public/nested/a.txt')))
      assert.ok(fs.pathExistsSync(path.join(appDir, 'public/nested/b.txt')))
    })

    it('should accept absolute paths', async () => {
      const source = path.join(appDir, 'source/absolute.txt')
      const dest = path.join(appDir, 'public/absolute.txt')
      fs.outputFileSync(source, 'absolute')

      await roosevelt({ ...appConfig, copy: [{ source, dest }] }).initServer()

      assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'absolute')
    })

    it('should log an error when the copy source does not exist', async () => {
      let captured = ''
      captureLogs.start()
      try {
        await roosevelt({
          ...appConfig,
          logging: { methods: { http: false, info: false, warn: false, verbose: false } },
          copy: [{ source: 'source/missing.txt', dest: 'public/missing.txt' }]
        }).initServer()
      } finally {
        captured = captureLogs.stop()
      }

      assert.ok(captured.includes('does not exist'), `expected a missing source error, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })

    it('should skip the copy on a second start when nothing changed', async () => {
      fs.outputFileSync(path.join(appDir, 'source/nested/a.txt'), 'a')
      const config = { ...appConfig, copy: [{ source: 'source/nested', dest: 'public/nested' }] }

      const first = await captureInit({ ...config, logging: { methods: { http: false, warn: false, error: false, verbose: false } } })
      const second = await captureInit({ ...config, logging: { methods: { http: false, warn: false, error: false, verbose: false } } })

      assert.ok(first.includes('copying'), `expected the first start to copy, got: ${JSON.stringify(first.slice(0, 300))}`)
      assert.ok(!second.includes('copying'), `expected the second start to skip the copy, got: ${JSON.stringify(second.slice(0, 300))}`)
    })

    it('should copy again on a second start when a source file changed', async () => {
      fs.outputFileSync(path.join(appDir, 'source/nested/a.txt'), 'a')
      const config = { ...appConfig, copy: [{ source: 'source/nested', dest: 'public/nested' }] }

      await roosevelt(config).initServer()
      fs.outputFileSync(path.join(appDir, 'source/nested/a.txt'), 'edited')
      await roosevelt(config).initServer()

      assert.strictEqual(fs.readFileSync(path.join(appDir, 'public/nested/a.txt'), 'utf8'), 'edited')
    })

    it('should copy again on a second start when a source file is added', async () => {
      fs.outputFileSync(path.join(appDir, 'source/nested/a.txt'), 'a')
      const config = { ...appConfig, copy: [{ source: 'source/nested', dest: 'public/nested' }] }

      await roosevelt(config).initServer()
      fs.outputFileSync(path.join(appDir, 'source/nested/b.txt'), 'b')
      await roosevelt(config).initServer()

      assert.ok(fs.pathExistsSync(path.join(appDir, 'public/nested/b.txt')))
    })

    it('should copy again on a second start when the destination was deleted', async () => {
      fs.outputFileSync(path.join(appDir, 'source/nested/a.txt'), 'a')
      const config = { ...appConfig, copy: [{ source: 'source/nested', dest: 'public/nested' }] }

      await roosevelt(config).initServer()
      fs.rmSync(path.join(appDir, 'public/nested'), { recursive: true, force: true })
      await roosevelt(config).initServer()

      assert.ok(fs.pathExistsSync(path.join(appDir, 'public/nested/a.txt')))
    })

    it('should copy on every start when incrementalBuilds is off', async () => {
      fs.outputFileSync(path.join(appDir, 'source/nested/a.txt'), 'a')
      const config = { ...appConfig, incrementalBuilds: false, copy: [{ source: 'source/nested', dest: 'public/nested' }], logging: { methods: { http: false, warn: false, error: false, verbose: false } } }

      await captureInit(config)
      const second = await captureInit(config)

      assert.ok(second.includes('copying'), `expected the copy to run again, got: ${JSON.stringify(second.slice(0, 300))}`)
    })

    it('should keep the files of every copy made to the same destination', async () => {
      fs.outputFileSync(path.join(appDir, 'source/a/one.txt'), 'one')
      fs.outputFileSync(path.join(appDir, 'source/a/gone.txt'), 'gone')
      fs.outputFileSync(path.join(appDir, 'source/b/two.txt'), 'two')
      const config = { ...appConfig, copy: [{ source: 'source/a', dest: 'public/shared' }, { source: 'source/b', dest: 'public/shared' }] }
      const copied = () => fs.readdirSync(path.join(appDir, 'public/shared')).sort()

      await roosevelt(config).initServer()
      assert.deepStrictEqual(copied(), ['gone.txt', 'one.txt', 'two.txt'])

      // a file deleted from one of the sources is still deleted from the destination, and nothing else is
      fs.removeSync(path.join(appDir, 'source/a/gone.txt'))
      await roosevelt(config).initServer()
      assert.deepStrictEqual(copied(), ['one.txt', 'two.txt'])

      await roosevelt(config).initServer()
      assert.deepStrictEqual(copied(), ['one.txt', 'two.txt'], 'a start with nothing to copy should leave them alone')
    })

    it('should report why a copy failed', async () => {
      // a directory where the destination file should go makes fs-extra throw with a reason worth reporting
      fs.outputFileSync(path.join(appDir, 'source/thing.txt'), 'copy me')
      fs.ensureDirSync(path.join(appDir, 'public/thing.txt'))

      const captured = await captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        copy: [{ source: 'source/thing.txt', dest: 'public/thing.txt' }]
      })

      assert.ok(captured.includes('Error copying'), `expected a copy error, got: ${JSON.stringify(captured.slice(0, 300))}`)
      assert.ok(captured.includes('Cannot overwrite directory'), `expected the underlying reason to be included, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })

    it('should not copy anything when makeBuildArtifacts is false', async () => {
      fs.outputFileSync(path.join(appDir, 'source/thing.txt'), 'copy me')

      await roosevelt({ ...appConfig, makeBuildArtifacts: false, copy: [{ source: 'source/thing.txt', dest: 'public/thing.txt' }] }).initServer()

      assert.strictEqual(fs.pathExistsSync(path.join(appDir, 'public/thing.txt')), false)
    })
  })

  describe('views and statics preprocessor', () => {
    it('should create the preprocessed views directory', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p>a view</p>')

      await roosevelt({ ...appConfig, viewEngine: 'html: teddy' }).initServer()

      assert.ok(fs.pathExistsSync(path.join(appDir, '.build/preprocessed_views')))
    })

    it('should copy views into the preprocessed views directory', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p>a view</p>')

      await roosevelt({ ...appConfig, viewEngine: 'html: teddy' }).initServer()

      assert.ok(fs.pathExistsSync(path.join(appDir, '.build/preprocessed_views/index.html')))
    })

    it('should not preprocess anything when makeBuildArtifacts is false', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p>a view</p>')

      await roosevelt({ ...appConfig, makeBuildArtifacts: false, viewEngine: 'html: teddy' }).initServer()

      assert.strictEqual(fs.pathExistsSync(path.join(appDir, '.build/preprocessed_views')), false)
    })

    it('should create the preprocessed statics directories when minifyHtmlAttributes is enabled in development', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p>a view</p>')
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), 'body { color: red; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/main.js'), 'const a = 1')

      await roosevelt({
        ...appConfig,
        mode: 'development',
        viewEngine: 'html: teddy',
        minifyHtmlAttributes: { enable: 'development' }
      }).initServer()

      assert.ok(fs.pathExistsSync(path.join(appDir, '.build/preprocessed_statics')))
    })

    it('should minify html attributes when the feature is enabled', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<html><body><p class="a-very-long-class-name">hi</p></body></html>')
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), '.a-very-long-class-name { color: red; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/main.js'), 'const a = 1')

      await roosevelt({
        ...appConfig,
        mode: 'development',
        viewEngine: 'html: teddy',
        minifyHtmlAttributes: { enable: 'development' }
      }).initServer()

      const preprocessed = fs.readFileSync(path.join(appDir, '.build/preprocessed_views/index.html'), 'utf8')
      assert.strictEqual(preprocessed.includes('a-very-long-class-name'), false, `expected the long class name to be minified away, got: ${preprocessed}`)
    })

    // both steps work on the preprocessed views, web components first, so the minifier has to start from what the web component step left there rather than from the original views
    it('should keep the markup written for web components when it minifies html attributes', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<html><body><time-ago label="yesterday" class="a-very-long-class-name"></time-ago><template id="time-ago"><time>${label}</time></template></body></html>') // eslint-disable-line no-template-curly-in-string
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), '.a-very-long-class-name { color: red; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/main.js'), 'const a = 1')

      await roosevelt({
        ...appConfig,
        mode: 'development',
        viewEngine: 'html: teddy',
        minifyHtmlAttributes: { enable: 'development' }
      }).initServer()

      const preprocessed = fs.readFileSync(path.join(appDir, '.build/preprocessed_views/index.html'), 'utf8')
      assert.match(preprocessed, /<time-ago[^>]*data-enhanced[^>]*>\s*<template shadowrootmode="open">\s*<time>yesterday<\/time>/, `expected the web component to be enhanced, got: ${preprocessed}`)
      assert.strictEqual(preprocessed.includes('a-very-long-class-name'), false, `expected the long class name to be minified away too, got: ${preprocessed}`)
    })

    it('should keep the names an app exempts from being minified, whether it gives one or a list of them', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<html><body><p class="a-very-long-class-name">hi</p><p class="the-class-to-keep">hi</p></body></html>')
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), '.a-very-long-class-name { color: red; } .the-class-to-keep { color: blue; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/main.js'), 'const a = 1')

      for (const exemptNames of ['the-class-to-keep', ['the-class-to-keep']]) {
        await roosevelt({
          ...appConfig,
          mode: 'development',
          viewEngine: 'html: teddy',
          minifyHtmlAttributes: { enable: 'development', minifyHtmlAttributesParams: { exemptNames } }
        }).initServer()

        const preprocessed = fs.readFileSync(path.join(appDir, '.build/preprocessed_views/index.html'), 'utf8')
        assert.ok(preprocessed.includes('class="the-class-to-keep"'), `expected the exempt class name to be kept, got: ${preprocessed}`)
        assert.strictEqual(preprocessed.includes('a-very-long-class-name'), false, `expected the other class name to be minified away, got: ${preprocessed}`)
      }
    })

    const noSymlinks = { skip: process.platform === 'win32' && 'windows only lets some users make symlinks to files' }

    // makes a symlink in the app, given what is written in it
    const symlink = (written, file) => {
      fs.ensureDirSync(path.dirname(path.join(appDir, file)))
      fs.symlinkSync(written, path.join(appDir, file))
    }

    // both steps edit the copies roosevelt makes of the app's files, and a symlink in the app is a symlink to the same place in the copy, so writing through one would edit the app's own file
    it('should never edit a view that is a symlink, or that is in a folder that is one', noSymlinks, async () => {
      const view = name => `<html><body><${name}-label label="hi" class="a-very-long-class-name"></${name}-label><template id="${name}-label"><b>\${label}</b></template></body></html>`
      const outside = { 'shared/linked.html': view('linked'), 'shared/folder/inside.html': view('inside'), 'shared/folder/deeper/deepest.html': view('deepest') }
      for (const file in outside) fs.outputFileSync(path.join(appDir, file), outside[file])
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), '.a-very-long-class-name { color: red; }')
      fs.ensureDirSync(path.join(appDir, 'mvc/views'))
      fs.symlinkSync(path.join(appDir, 'shared/linked.html'), path.join(appDir, 'mvc/views/linked.html'))
      fs.symlinkSync(path.join(appDir, 'shared/folder'), path.join(appDir, 'mvc/views/folder'))

      // once with each step on its own, and then over a copy that is already there
      for (const enable of [false, 'development', 'development']) {
        await roosevelt({ ...appConfig, mode: 'development', viewEngine: 'html: teddy', minifyHtmlAttributes: { enable } }).initServer()

        for (const file in outside) assert.strictEqual(fs.readFileSync(path.join(appDir, file), 'utf8'), outside[file], `${file} was edited`)
        assert.ok(fs.lstatSync(path.join(appDir, 'mvc/views/linked.html')).isSymbolicLink())
        for (const file of ['linked.html', 'folder/inside.html', 'folder/deeper/deepest.html']) {
          const preprocessed = fs.readFileSync(path.join(appDir, '.build/preprocessed_views', file), 'utf8')
          assert.ok(preprocessed.includes('data-enhanced'), `expected the copy of ${file} to be enhanced, got: ${preprocessed}`)
          assert.strictEqual(preprocessed.includes('a-very-long-class-name'), !enable, `expected the class in the copy of ${file} to be ${enable ? 'minified' : 'left alone'}, got: ${preprocessed}`)
        }
      }
    })

    // a relative symlink is followed from the folder it is in, and the copies are not always as deep as the folders they are copies of
    it('should have symlinks in the copies it makes lead to the same places as the ones in the app', noSymlinks, async () => {
      fs.outputFileSync(path.join(appDir, 'shared/linked.html'), '<p>linked</p>')
      fs.outputFileSync(path.join(appDir, 'shared/folder/inside.html'), '<p>inside</p>')
      fs.outputFileSync(path.join(appDir, 'views/label.html'), '<template id="my-label"><b>${label}</b></template>') // eslint-disable-line no-template-curly-in-string
      fs.outputFileSync(path.join(appDir, 'views/sub/page.html'), '<my-label label="hi"></my-label>')
      symlink('../shared/linked.html', 'views/linked.html')
      symlink('../shared/folder', 'views/folder')
      symlink('sub/page.html', 'views/alias.html')
      symlink('..', 'views/sub/around')
      symlink('nowhere.html', 'views/broken.html')
      symlink('itself.html', 'views/itself.html')
      const copied = file => fs.readFileSync(path.join(appDir, '.build/preprocessed_views', file), 'utf8')

      // the second build makes the copies over the ones that are there, and the last one is of a folder that is a symlink itself
      for (const viewsPath of ['views', 'views', 'linkedViews']) {
        if (viewsPath === 'linkedViews') symlink('views', 'linkedViews')
        await roosevelt({ ...appConfig, viewsPath, viewEngine: 'html: teddy' }).initServer()

        assert.strictEqual(copied('linked.html'), '<p>linked</p>', viewsPath)
        assert.strictEqual(copied('folder/inside.html'), '<p>inside</p>', viewsPath)
        assert.ok(copied('alias.html').includes('data-enhanced'), `${viewsPath}: a symlink to another view should lead to the preprocessed copy of it`)
        assert.ok(copied('sub/around/sub/page.html').includes('data-enhanced'), `${viewsPath}: a symlink to the views folder should lead to the copy of it`)
      }
    })

    // which is what happens to an app that is built in one place and run in another
    it('should make copies with symlinks that still work once the app has been moved', noSymlinks, async () => {
      fs.outputFileSync(path.join(appDir, 'before/shared/linked.html'), '<p>linked</p>')
      fs.outputFileSync(path.join(appDir, 'before/shared/folder/page.html'), '<my-label label="hi"></my-label><template id="my-label"><b>${label}</b></template>') // eslint-disable-line no-template-curly-in-string
      fs.outputFileSync(path.join(appDir, 'before/shared/folder/deeper/inside.html'), '<p>inside</p>')
      symlink('../shared/linked.html', 'before/views/linked.html')
      symlink('../shared/folder', 'before/views/folder')
      await roosevelt({ ...appConfig, appDir: path.join(appDir, 'before'), viewsPath: 'views', viewEngine: 'html: teddy' }).initServer()

      fs.moveSync(path.join(appDir, 'before'), path.join(appDir, 'after'))
      const copied = file => fs.readFileSync(path.join(appDir, 'after/.build/preprocessed_views', file), 'utf8')
      assert.strictEqual(copied('linked.html'), '<p>linked</p>')
      assert.ok(copied('folder/page.html').includes('data-enhanced'))
      assert.strictEqual(copied('folder/deeper/inside.html'), '<p>inside</p>')
    })

    // an app that minifies html attributes in development mode, where nothing else about what it builds is minified, so that it can be read
    const minifying = { ...appConfig, mode: 'development', viewEngine: 'html: teddy', minifyHtmlAttributes: { enable: 'development' }, css: { compiler: { enable: true, module: 'sass' } } }
    const readBuilt = file => fs.readFileSync(path.join(appDir, file), 'utf8')

    // both steps go through a folder once, however many symlinks lead to it, so what they do in one place has to be done in the others too
    it('should preprocess a file everywhere that symlinks put it', noSymlinks, async () => {
      const page = '<my-label label="hi"></my-label>'
      fs.outputFileSync(path.join(appDir, 'mvc/views/label.html'), '<template id="my-label"><b class="a-long-class-name">${label}</b></template>') // eslint-disable-line no-template-curly-in-string
      fs.outputFileSync(path.join(appDir, 'mvc/views/sub/page.html'), page)
      fs.outputFileSync(path.join(appDir, 'shared/views/page.html'), page)
      fs.outputFileSync(path.join(appDir, 'shared/css/styles.scss'), '.a-long-class-name { color: red; }')
      symlink('sub', 'mvc/views/alias')
      for (const folder of ['one', 'two']) {
        symlink('../../shared/views', `mvc/views/${folder}`)
        symlink('../../shared/css', `statics/css/${folder}`)
      }

      await roosevelt(minifying).initServer()

      for (const folder of ['sub', 'alias', 'one', 'two']) assert.match(readBuilt(`.build/preprocessed_views/${folder}/page.html`), /data-enhanced[^]*<b class="a">hi<\/b>/, folder)
      for (const folder of ['one', 'two']) assert.match(readBuilt(`public/css/${folder}/styles.css`), /^\.a \{/, folder)
      assert.strictEqual(readBuilt('shared/views/page.html'), page)
      assert.strictEqual(readBuilt('shared/css/styles.scss'), '.a-long-class-name { color: red; }')
    })

    it('should minify the html attributes of static pages the same way as those of the views, css, and js', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p class="a-long-class-name">a view</p>')
      fs.outputFileSync(path.join(appDir, 'mvc/views/layout.html'), '<main class="another-long-class-name">{contents|s}</main>')
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<include src="layout"><arg contents><p class="a-long-class-name" id="{pageId}">a page</p></arg></include>')
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.js'), "module.exports = () => ({ pageId: 'a-long-id-from-a-model' })\n")
      fs.outputFileSync(path.join(appDir, 'statics/css/main.scss'), '.a-long-class-name { color: red; } .another-long-class-name { color: green; } #a-long-id-from-a-model { color: blue; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/main.js'), "document.querySelector('.a-long-class-name')\n")

      await roosevelt(minifying).initServer()

      const page = readBuilt('public/index.html')
      const css = readBuilt('public/css/main.css')
      const [, layoutClass, pageClass, pageId] = page.match(/<main class="([^"]+)"><p class="([^"]+)" id="([^"]+)">a page<\/p><\/main>/) || []
      assert.ok(pageId, `expected the page to be rendered, got: ${page}`)
      for (const name of [layoutClass, pageClass, pageId]) assert.ok(name.length < 3, `expected a short name, got: ${page}`)
      assert.match(css, new RegExp(`\\.${pageClass}\\s*{\\s*color:\\s*red`), `the css should style the class the page has, got: ${css}`)
      assert.match(css, new RegExp(`\\.${layoutClass}\\s*{\\s*color:\\s*green`))
      assert.match(css, new RegExp(`#${pageId}\\s*{\\s*color:\\s*blue`))
      assert.ok(readBuilt('.build/preprocessed_views/index.html').includes(`class="${pageClass}"`), 'the views should use the same name')
      assert.ok(readBuilt('.build/preprocessed_statics/js/main.js').includes(`.${pageClass}'`), 'the js should use the same name')
      assert.deepStrictEqual(fs.readdirSync(path.join(appDir, '.build/preprocessed_views')).sort(), ['index.html', 'layout.html'], 'the pages should not be left among the views')

      // the names are the same from one build to the next when nothing has changed
      await roosevelt(minifying).initServer()
      assert.strictEqual(readBuilt('public/index.html'), page)
      assert.strictEqual(readBuilt('public/css/main.css'), css)
    })

    it('should name the static page when it says what in one could not be renamed', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p>a view</p>')
      fs.outputFileSync(path.join(appDir, 'statics/pages/broken.html'), '<p class="a-long-class-name">a page</p><script>const a = (((</script>')
      const heard = []

      await roosevelt({ ...minifying, minifyHtmlAttributes: { enable: 'development', minifyHtmlAttributesParams: { onWarning: message => heard.push(message) } } }).initServer()

      assert.ok(heard.some(message => message.includes(path.join(appDir, 'statics/pages/broken.html'))), `expected the page to be named, got: ${JSON.stringify(heard)}`)
      assert.strictEqual(heard.some(message => message.includes('~static-pages')), false, 'the temporary file it was read from is gone by then')
    })

    it('should minify html attributes in an app with no css or js', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<label for="a-long-id">a view</label><input id="a-long-id">')

      await roosevelt(minifying).initServer()

      assert.strictEqual(readBuilt('.build/preprocessed_views/index.html').includes('a-long-id'), false)
    })

    it('should still build the css and js of a static site that has no views while minifying html attributes', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<p class="a-long-class-name">a page</p>')
      fs.outputFileSync(path.join(appDir, 'statics/css/main.scss'), '.a-long-class-name { color: red; }')

      await roosevelt({ ...minifying, makeBuildArtifacts: 'staticsOnly' }).initServer()

      const [, name] = readBuilt('public/index.html').match(/class="([^"]+)"/)
      assert.match(readBuilt('public/css/main.css'), new RegExp(`\\.${name}\\s*{`), 'the css should style the class the page has')
    })

    it('should remove css and js that was deleted from the app from what it builds while minifying html attributes', async () => {
      const config = { ...minifying, css: { ...minifying.css, versionFile: { fileName: '_version.scss', varName: 'appVersion' } } }
      fs.outputJsonSync(path.join(appDir, 'package.json'), { version: '1.2.3', dependencies: { express: '5.0.0' } })
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p class="a-long-class-name">a view</p>')
      fs.outputFileSync(path.join(appDir, 'statics/css/keep.scss'), '@use "version"; .a-long-class-name::after { content: version.$appVersion; }')
      fs.outputFileSync(path.join(appDir, 'statics/css/old.scss'), '.old { color: red; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/old.js'), 'const a = 1\n')
      await roosevelt(config).initServer()
      assert.ok(fs.pathExistsSync(path.join(appDir, 'public/css/old.css')))

      fs.removeSync(path.join(appDir, 'statics/css/old.scss'))
      fs.removeSync(path.join(appDir, 'statics/js/old.js'))
      await roosevelt(config).initServer()

      assert.strictEqual(fs.pathExistsSync(path.join(appDir, 'public/css/old.css')), false, 'the css built from a deleted stylesheet should be gone')
      assert.strictEqual(fs.pathExistsSync(path.join(appDir, '.build/preprocessed_statics/js/old.js')), false)
      assert.ok(readBuilt('public/css/keep.css').includes('1.2.3'), 'the version file roosevelt writes should not be taken for a deleted one')
    })

    // minify-html-attributes reports what it could not safely rename through an onWarning callback and nowhere else, so without one those go nowhere
    //
    // that matters because a name it left alone looks exactly like one it renamed until a selector quietly stops matching
    it('should log what minify-html-attributes could not rename', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<html><body><p class="a-very-long-class-name">hi</p></body></html>')
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), '.a-very-long-class-name { color: red; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/broken.js'), 'const a = (((\n')

      captureLogs.start()
      let captured = ''
      try {
        await roosevelt({
          ...appConfig,
          mode: 'development',
          viewEngine: 'html: teddy',
          logging: { methods: { http: false, info: false, warn: true, error: false, verbose: false } },
          minifyHtmlAttributes: { enable: 'development' }
        }).initServer()
      } finally {
        captured = captureLogs.stop()
      }

      assert.match(captured, /minify-html-attributes:/, `expected the warning to name where it came from, got: ${captured}`)
      assert.match(captured, /broken\.js/, 'expected it to name the file it gave up on')
    })

    it('should let an app handle those warnings itself', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<html><body><p class="a-very-long-class-name">hi</p></body></html>')
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), '.a-very-long-class-name { color: red; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/broken.js'), 'const a = (((\n')

      const heard = []

      await roosevelt({
        ...appConfig,
        mode: 'development',
        viewEngine: 'html: teddy',
        minifyHtmlAttributes: { enable: 'development', minifyHtmlAttributesParams: { onWarning: message => heard.push(message) } }
      }).initServer()

      assert.ok(heard.some(message => message.includes('broken.js')), `expected the app's own callback to receive it, got: ${JSON.stringify(heard)}`)
    })
  })

  describe('generate symlinks', () => {
    it('should create a symlink from source to destination', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/logo.png'), 'not really a png')

      await roosevelt({ ...appConfig, symlinks: [{ source: 'statics/images', dest: 'public/images' }] }).initServer()

      assert.ok(fs.lstatSync(path.join(appDir, 'public/images')).isSymbolicLink())
    })

    it('should skip making a symlink that already exists', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/logo.png'), 'not really a png')
      const config = { ...appConfig, symlinks: [{ source: 'statics/images', dest: 'public/images' }] }

      await roosevelt(config).initServer()
      await roosevelt(config).initServer() // second run should leave the existing symlink alone

      assert.ok(fs.lstatSync(path.join(appDir, 'public/images')).isSymbolicLink())
    })

    it('should log an error when the symlink source does not exist', async () => {
      const captured = await captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        symlinks: [{ source: 'statics/missing', dest: 'public/missing' }]
      })

      assert.ok(captured.includes('does not exist'), `expected a missing source error, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })

    it('should log an error when the symlink destination is already a real file', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/logo.png'), 'not really a png')
      fs.outputFileSync(path.join(appDir, 'public/images'), 'i am a file, not a symlink')

      const captured = await captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        symlinks: [{ source: 'statics/images', dest: 'public/images' }]
      })

      assert.ok(captured.includes('already a file that exists'), `expected a destination conflict error, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })

    it('should remove broken symlinks from the public folder', async () => {
      // a symlink pointing at something that does not exist
      fs.ensureDirSync(path.join(appDir, 'public'))
      fs.symlinkSync(path.join(appDir, 'statics/gone'), path.join(appDir, 'public/broken'))

      await roosevelt({ ...appConfig }).initServer()

      assert.strictEqual(fs.existsSync(path.join(appDir, 'public/broken')), false, 'the broken symlink should have been removed')
    })

    it('should warn that no build artifacts are made when makeBuildArtifacts is false', async () => {
      const captured = await captureInit({
        ...appConfig,
        makeBuildArtifacts: false,
        logging: { methods: { http: false, info: false, verbose: false } }
      })

      assert.ok(captured.includes('will not generate build artifacts'), `expected a warning, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })
  })

  describe('building without serving', () => {
    // startServer serves a staticsOnly app as of 0.33.0, where it used to build and then stop short of listening
    //
    // init is what builds without listening, and a build step in ci or a deploy has to finish and exit rather than sit on a port
    it('should build a static site without starting a server', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<p>a static site</p>')

      const app = roosevelt({
        ...appConfig,
        makeBuildArtifacts: 'staticsOnly',
        viewEngine: 'html: teddy',
        http: { enable: true, port: 30141 }
      })
      await app.init()

      assert.ok(fs.readFileSync(path.join(appDir, 'public/index.html'), 'utf8').includes('a static site'), 'the site should have been built')
      await assert.rejects(fetch('http://localhost:30141/'), 'nothing should be listening on the port it would have used')

      // init builds the server object but never binds it, which is the difference between it and startServer
      assert.strictEqual(app.expressApp.get('httpServer').listening, false)
    })

    it('should build and stop there when buildOnly is set, which is what the --build flag sets', async () => {
      // --build has always meant build the app and do not serve it
      //
      // this is deliberately separate from makeBuildArtifacts, which says what gets built rather than whether it is served
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<p>a static site</p>')

      const app = roosevelt({
        ...appConfig,
        makeBuildArtifacts: 'staticsOnly',
        buildOnly: true,
        viewEngine: 'html: teddy',
        http: { enable: true, port: 30143 }
      })
      await app.startServer()

      assert.ok(fs.readFileSync(path.join(appDir, 'public/index.html'), 'utf8').includes('a static site'), 'the site should have been built')
      await assert.rejects(fetch('http://localhost:30143/'), 'startServer should not have listened')
      assert.strictEqual(app.expressApp.get('httpServer').listening, false)
    })

    it('should serve a static site that has not asked for a build only run', async () => {
      // being a static site is not the same as being a build, so this one does listen
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<p>a static site</p>')

      // development mode so that shutting down destroys the connection this test opens rather than waiting on it
      const app = roosevelt({
        ...appConfig,
        mode: 'development',
        makeBuildArtifacts: 'staticsOnly',
        frontendReload: { enable: false },
        viewEngine: 'html: teddy',
        http: { enable: true, port: 30144 }
      })
      await app.startServer()

      // the server is stopped however this ends, or a failed assertion would leave the port taken for the rest of the run
      try {
        const res = await fetch('http://localhost:30144/')
        assert.strictEqual(res.status, 200)
        assert.ok((await res.text()).includes('a static site'))
      } finally {
        await app.stopServer({ persistProcess: true })
      }
    })

    it('should build an app that is not a static site without starting a server either', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/css/main.scss'), 'p { color: red; }')

      const app = roosevelt({
        ...appConfig,
        viewEngine: 'html: teddy',
        css: { compiler: { enable: true, module: 'sass' } },
        http: { enable: true, port: 30142 }
      })
      await app.init()

      // the stylesheet rather than the public folder, which something other than the build could have made
      assert.ok(fs.readFileSync(path.join(appDir, 'public/css/main.css'), 'utf8').match(/color: ?red/), 'the build should have run')
      await assert.rejects(fetch('http://localhost:30142/'), 'nothing should be listening on the port it would have used')

      assert.strictEqual(app.expressApp.get('httpServer').listening, false)
    })
  })
})
