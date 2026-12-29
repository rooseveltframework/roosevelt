const { describe, it, after, beforeEach } = require('node:test')

const assert = require('assert')
const path = require('path')
const captureLogs = require('./util/captureLogs')
const fs = require('./util/fs')
const gitignoreScanner = require('../lib/tools/gitignoreScanner')
const httpRequest = require('./util/httpRequest')
const roosevelt = require('../roosevelt')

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

  // builds an app and returns what it logged
  async function captureInit (config) {
    captureLogs.start()
    await roosevelt(config).initServer()
    return captureLogs.stop()
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.ensureDirSync(appDir)
  })

  after(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  describe('gitignore scanner', () => {
    // returns which of a list of paths in the app are ignored, given the contents of its .gitignore
    function ignored (gitignore, files, folder = '.') {
      if (gitignore) fs.writeFileSync(path.join(appDir, '.gitignore'), gitignore)
      const isIgnored = gitignoreScanner(appDir)
      return files.filter(file => isIgnored(path.join(appDir, file), path.join(appDir, folder)))
    }

    it('should ignore files that are not part of any app when there is no .gitignore', () => {
      assert.deepStrictEqual(ignored(null, ['node_modules/a.js', 'statics/images/Thumbs.db', 'statics/images/a.png']), ['node_modules/a.js', 'statics/images/Thumbs.db'])
    })

    it('should ignore a name in the .gitignore in every folder', () => {
      assert.deepStrictEqual(ignored('drafts\nnotes.txt\nold/\n', ['drafts/a.html', 'pages/drafts/a.html', 'notes.txt', 'pages/notes.txt', 'pages/old/a.html', 'pages/a.html']), ['drafts/a.html', 'pages/drafts/a.html', 'notes.txt', 'pages/notes.txt', 'pages/old/a.html'])
    })

    it('should only ignore a path in the .gitignore where the path leads', () => {
      assert.deepStrictEqual(ignored('docs/index.html\n/top\npublic/css/\n', ['docs/index.html', 'pages/index.html', 'top/a.html', 'pages/top/a.html', 'statics/css/a.css']), ['docs/index.html', 'top/a.html'])
    })

    it('should skip blank lines, comments, and wildcards', () => {
      assert.deepStrictEqual(ignored('\n# a comment\n   \n*.log\nkept\r\n', ['# a comment', 'a.log', 'kept/a.html', 'a.html']), ['kept/a.html'])
    })

    it('should not ignore source files, which are still processed', () => {
      assert.deepStrictEqual(ignored('bundle.js\nstyles.css\nmain.less\ncomponent.jsx\ntypes.ts\n', ['bundle.js', 'styles.css', 'main.less', 'component.jsx', 'types.ts']), [])
    })

    it('should not look at folders outside of the given one', () => {
      assert.deepStrictEqual(ignored('statics\n', ['statics/css/a.css'], 'statics/css'), [])
    })

    it('should not stop a page from being built because a file with the same name elsewhere is ignored', async () => {
      fs.outputFileSync(path.join(appDir, '.gitignore'), 'docs/index.html\n')
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<p>the home page</p>')

      await roosevelt({ ...appConfig, viewEngine: 'html: teddy' }).initServer()

      assert.ok(fs.existsSync(path.join(appDir, 'public/index.html')))
    })
  })

  describe('the onBeforeStatics event', () => {
    it('should fire before anything has been written', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/teddy.txt'), 'an image stands in')
      fs.outputFileSync(path.join(appDir, 'statics/css/main.scss'), 'p { color: red; }')
      const publicDir = path.join(appDir, 'public')
      let writtenWhenFired = null

      await roosevelt({
        ...appConfig,
        css: { compiler: { enable: true, module: 'sass' } },
        copy: [{ source: 'statics/images/teddy.txt', dest: 'public/teddy.txt' }],
        onBeforeStatics: () => {
          writtenWhenFired = fs.existsSync(publicDir) ? fs.readdirSync(publicDir, { recursive: true }) : []
        }
      }).initServer()

      assert.deepStrictEqual(writtenWhenFired, [], 'nothing must have been written into the public folder yet when the event fires')

      assert.ok(fs.existsSync(path.join(publicDir, 'teddy.txt')), 'the copy should have been made')
      assert.ok(fs.existsSync(path.join(publicDir, 'css/main.css')), 'the stylesheet should have been compiled')
    })

    it('should be able to add a copy that then gets made', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/late.txt'), 'added by the event')

      await roosevelt({
        ...appConfig,
        onBeforeStatics: (app) => {
          app.get('params').copy.push({ source: 'statics/images/late.txt', dest: 'public/late.txt' })
        }
      }).initServer()

      assert.ok(fs.existsSync(path.join(appDir, 'public/late.txt')), 'expected the copy the event added to have been made')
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

      assert.ok(fs.existsSync(path.join(appDir, 'public/images/teddy.txt')), 'expected the symlink the event added to have been made')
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

      assert.ok(fs.existsSync(path.join(appDir, 'public/nested/a.txt')))
      assert.ok(fs.existsSync(path.join(appDir, 'public/nested/b.txt')))
    })

    it('should accept absolute paths', async () => {
      const source = path.join(appDir, 'source/absolute.txt')
      const dest = path.join(appDir, 'public/absolute.txt')
      fs.outputFileSync(source, 'absolute')

      await roosevelt({ ...appConfig, copy: [{ source, dest }] }).initServer()

      assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'absolute')
    })

    it('should log an error when the copy source does not exist', async () => {
      const captured = await captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        copy: [{ source: 'source/missing.txt', dest: 'public/missing.txt' }]
      })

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

      assert.ok(fs.existsSync(path.join(appDir, 'public/nested/b.txt')))
    })

    it('should copy again on a second start when the destination was deleted', async () => {
      fs.outputFileSync(path.join(appDir, 'source/nested/a.txt'), 'a')
      const config = { ...appConfig, copy: [{ source: 'source/nested', dest: 'public/nested' }] }

      await roosevelt(config).initServer()
      fs.rmSync(path.join(appDir, 'public/nested'), { recursive: true, force: true })
      await roosevelt(config).initServer()

      assert.ok(fs.existsSync(path.join(appDir, 'public/nested/a.txt')))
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

      fs.removeSync(path.join(appDir, 'source/a/gone.txt'))
      await roosevelt(config).initServer()
      assert.deepStrictEqual(copied(), ['one.txt', 'two.txt'])

      await roosevelt(config).initServer()
      assert.deepStrictEqual(copied(), ['one.txt', 'two.txt'], 'a start with nothing to copy should leave them alone')
    })

    it('should report why a copy failed', async () => {
      fs.outputFileSync(path.join(appDir, 'source/thing.txt'), 'copy me')
      fs.ensureDirSync(path.join(appDir, 'public/thing.txt'))

      const captured = await captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        copy: [{ source: 'source/thing.txt', dest: 'public/thing.txt' }]
      })

      assert.ok(captured.includes('Error copying'), `expected a copy error, got: ${JSON.stringify(captured.slice(0, 300))}`)
      assert.ok(captured.includes('is a folder and'), `expected the underlying reason to be included, got: ${JSON.stringify(captured.slice(0, 300))}`)
    })

    it('should refuse to copy a folder into itself', async () => {
      fs.outputFileSync(path.join(appDir, 'source/thing.txt'), 'copy me')

      const captured = await captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        copy: [{ source: 'source', dest: 'source/copied' }]
      })

      assert.ok(captured.includes('Error copying') && captured.includes('or is inside it'), `expected a copy error, got: ${captured}`)
      assert.deepStrictEqual(fs.readdirSync(path.join(appDir, 'source')), ['thing.txt'])
    })

    // starts an app after its copy param was replaced with a symlinks param that has the same destination, and checks that the source files are still there
    async function switchToSymlinks (source) {
      await roosevelt({ ...appConfig, symlinks: [{ source, dest: 'public/images' }] }).initServer()
      assert.ok(fs.lstatSync(path.join(appDir, 'public/images')).isSymbolicLink())
      assert.strictEqual(fs.readFileSync(path.join(appDir, source, 'logo.txt'), 'utf8'), 'the original')
    }

    it('should not delete the source files when a copy is replaced with a symlink to them', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/logo.txt'), 'the original')
      await roosevelt({ ...appConfig, copy: [{ source: 'statics/images', dest: 'public/images' }] }).initServer()
      fs.removeSync(path.join(appDir, 'public'))

      await switchToSymlinks('statics/images')
    })

    it('should not delete the source files when they are moved and a copy is replaced with a symlink to them', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/images/logo.txt'), 'the original')
      await roosevelt({ ...appConfig, copy: [{ source: 'statics/images', dest: 'public/images' }] }).initServer()
      fs.removeSync(path.join(appDir, 'public'))
      fs.renameSync(path.join(appDir, 'statics/images'), path.join(appDir, 'images'))

      await switchToSymlinks('images')
    })

    it('should copy the files a symlinked source leads to, and not delete them when the copy is no longer wanted', async () => {
      const original = path.join(appDir, 'shared/images/logo.txt')
      const copied = path.join(appDir, 'public/images/logo.txt')
      fs.outputFileSync(original, 'the original')
      fs.ensureDirSync(path.join(appDir, 'statics'))
      fs.symlinkSync(path.join(appDir, 'shared/images'), path.join(appDir, 'statics/images'), 'junction')

      await roosevelt({ ...appConfig, copy: [{ source: 'statics/images', dest: 'public/images' }] }).initServer()
      assert.strictEqual(fs.lstatSync(path.join(appDir, 'public/images')).isSymbolicLink(), false)
      assert.strictEqual(fs.readFileSync(copied, 'utf8'), 'the original')

      await roosevelt({ ...appConfig, symlinks: [] }).initServer()
      assert.strictEqual(fs.existsSync(copied), false)
      assert.strictEqual(fs.readFileSync(original, 'utf8'), 'the original')
    })

    it('should not copy anything when makeBuildArtifacts is false', async () => {
      fs.outputFileSync(path.join(appDir, 'source/thing.txt'), 'copy me')

      await roosevelt({ ...appConfig, makeBuildArtifacts: false, copy: [{ source: 'source/thing.txt', dest: 'public/thing.txt' }] }).initServer()

      assert.strictEqual(fs.existsSync(path.join(appDir, 'public/thing.txt')), false)
    })
  })

  describe('views and statics preprocessor', () => {
    it('should create the preprocessed views directory', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p>a view</p>')

      await roosevelt({ ...appConfig, viewEngine: 'html: teddy' }).initServer()

      assert.ok(fs.existsSync(path.join(appDir, '.build/preprocessed_views')))
    })

    it('should copy views into the preprocessed views directory', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p>a view</p>')

      await roosevelt({ ...appConfig, viewEngine: 'html: teddy' }).initServer()

      assert.ok(fs.existsSync(path.join(appDir, '.build/preprocessed_views/index.html')))
    })

    it('should not preprocess anything when makeBuildArtifacts is false', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<p>a view</p>')

      await roosevelt({ ...appConfig, makeBuildArtifacts: false, viewEngine: 'html: teddy' }).initServer()

      assert.strictEqual(fs.existsSync(path.join(appDir, '.build/preprocessed_views')), false)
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

      assert.ok(fs.existsSync(path.join(appDir, '.build/preprocessed_statics')))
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

    // makes a symlink in the app that has the given text
    const symlink = (written, file) => {
      fs.ensureDirSync(path.dirname(path.join(appDir, file)))
      fs.symlinkSync(written, path.join(appDir, file))
    }

    it('should never edit a view that is a symlink, or that is in a folder that is one', noSymlinks, async () => {
      const view = name => `<html><body><${name}-label label="hi" class="a-very-long-class-name"></${name}-label><template id="${name}-label"><b>\${label}</b></template></body></html>`
      const outside = { 'shared/linked.html': view('linked'), 'shared/folder/inside.html': view('inside'), 'shared/folder/deeper/deepest.html': view('deepest') }
      for (const file in outside) fs.outputFileSync(path.join(appDir, file), outside[file])
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), '.a-very-long-class-name { color: red; }')
      fs.ensureDirSync(path.join(appDir, 'mvc/views'))
      fs.symlinkSync(path.join(appDir, 'shared/linked.html'), path.join(appDir, 'mvc/views/linked.html'))
      fs.symlinkSync(path.join(appDir, 'shared/folder'), path.join(appDir, 'mvc/views/folder'))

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

      // the second build updates the copies, and the third one is of a folder that is a symlink
      for (const viewsPath of ['views', 'views', 'linkedViews']) {
        if (viewsPath === 'linkedViews') symlink('views', 'linkedViews')
        await roosevelt({ ...appConfig, viewsPath, viewEngine: 'html: teddy' }).initServer()

        assert.strictEqual(copied('linked.html'), '<p>linked</p>', viewsPath)
        assert.strictEqual(copied('folder/inside.html'), '<p>inside</p>', viewsPath)
        assert.ok(copied('alias.html').includes('data-enhanced'), `${viewsPath}: a symlink to another view should lead to the preprocessed copy of it`)
        assert.ok(copied('sub/around/sub/page.html').includes('data-enhanced'), `${viewsPath}: a symlink to the views folder should lead to the copy of it`)
      }
    })

    it('should make copies with symlinks that still work once the app has been moved', noSymlinks, async () => {
      fs.outputFileSync(path.join(appDir, 'before/shared/linked.html'), '<p>linked</p>')
      fs.outputFileSync(path.join(appDir, 'before/shared/folder/page.html'), '<my-label label="hi"></my-label><template id="my-label"><b>${label}</b></template>') // eslint-disable-line no-template-curly-in-string
      fs.outputFileSync(path.join(appDir, 'before/shared/folder/deeper/inside.html'), '<p>inside</p>')
      symlink('../shared/linked.html', 'before/views/linked.html')
      symlink('../shared/folder', 'before/views/folder')
      await roosevelt({ ...appConfig, appDir: path.join(appDir, 'before'), viewsPath: 'views', viewEngine: 'html: teddy' }).initServer()

      fs.renameSync(path.join(appDir, 'before'), path.join(appDir, 'after'))
      const copied = file => fs.readFileSync(path.join(appDir, 'after/.build/preprocessed_views', file), 'utf8')
      assert.strictEqual(copied('linked.html'), '<p>linked</p>')
      assert.ok(copied('folder/page.html').includes('data-enhanced'))
      assert.strictEqual(copied('folder/deeper/inside.html'), '<p>inside</p>')
    })

    // minifies html attributes and nothing else
    const minifying = { ...appConfig, mode: 'development', viewEngine: 'html: teddy', minifyHtmlAttributes: { enable: 'development' }, css: { compiler: { enable: true, module: 'sass' } } }
    const readBuilt = file => fs.readFileSync(path.join(appDir, file), 'utf8')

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
      assert.strictEqual(heard.some(message => message.includes('~static-pages')), false, 'the temporary file should not be named')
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
      assert.ok(fs.existsSync(path.join(appDir, 'public/css/old.css')))

      fs.removeSync(path.join(appDir, 'statics/css/old.scss'))
      fs.removeSync(path.join(appDir, 'statics/js/old.js'))
      await roosevelt(config).initServer()

      assert.strictEqual(fs.existsSync(path.join(appDir, 'public/css/old.css')), false, 'the css built from a deleted stylesheet should be gone')
      assert.strictEqual(fs.existsSync(path.join(appDir, '.build/preprocessed_statics/js/old.js')), false)
      assert.ok(readBuilt('public/css/keep.css').includes('1.2.3'), 'the version file roosevelt writes should not be taken for a deleted one')
    })

    it('should log what minify-html-attributes could not rename', async () => {
      fs.outputFileSync(path.join(appDir, 'mvc/views/index.html'), '<html><body><p class="a-very-long-class-name">hi</p></body></html>')
      fs.outputFileSync(path.join(appDir, 'statics/css/styles.css'), '.a-very-long-class-name { color: red; }')
      fs.outputFileSync(path.join(appDir, 'statics/js/broken.js'), 'const a = (((\n')

      const captured = await captureInit({
        ...appConfig,
        mode: 'development',
        viewEngine: 'html: teddy',
        logging: { methods: { http: false, info: false, warn: true, error: false, verbose: false } },
        minifyHtmlAttributes: { enable: 'development' }
      })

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
      await roosevelt(config).initServer()

      assert.ok(fs.lstatSync(path.join(appDir, 'public/images')).isSymbolicLink())
    })

    // windows makes hard links instead of symlinks to files
    it('should skip making a hard link that already exists', async () => {
      const file = path.join(appDir, 'statics/logo.txt')
      fs.outputFileSync(file, 'a logo')
      fs.ensureDirSync(path.join(appDir, 'public'))
      fs.linkSync(file, path.join(appDir, 'public/logo.txt'))

      const captured = await captureInit({
        ...appConfig,
        logging: { methods: { http: false, info: false, warn: false, verbose: false } },
        symlinks: [{ source: 'statics/logo.txt', dest: 'public/logo.txt' }]
      })

      assert.strictEqual(captured, '')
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

    describe('that an app gets by default', () => {
      const image = path.join(appDir, 'statics/images/logo.png')
      const isLink = name => fs.lstatSync(path.join(appDir, 'public', name)).isSymbolicLink()
      const init = params => captureInit({ ...appConfig, viewEngine: 'html: teddy', logging: { methods: { http: false, info: false } }, ...params })

      beforeEach(() => fs.outputFileSync(image, 'not really a png'))

      it('should be the images and fonts folders, if the app has them', async () => {
        assert.strictEqual(await init(), '')
        assert.deepStrictEqual(fs.readdirSync(path.join(appDir, 'public')), ['images'])
        assert.ok(isLink('images'))

        fs.outputFileSync(path.join(appDir, 'statics/fonts/a.woff2'), 'not really a font')
        assert.strictEqual(await init(), '')
        assert.ok(isLink('images') && isLink('fonts'))
      })

      it('should give way to anything else that is put there', async () => {
        fs.outputFileSync(path.join(appDir, 'statics/fonts/a.woff2'), 'not really a font')
        fs.outputFileSync(path.join(appDir, 'public/fonts/b.woff2'), 'made by something else')
        fs.outputFileSync(path.join(appDir, 'other/photo.jpg'), 'not really a jpg')

        for (let i = 0; i < 2; i++) {
          assert.strictEqual(await init({ copy: [{ source: 'other/photo.jpg', dest: 'public/images/photo.jpg' }] }), '')
          assert.deepStrictEqual(fs.readdirSync(path.join(appDir, 'public/images')), ['photo.jpg'])
          assert.deepStrictEqual(fs.readdirSync(path.join(appDir, 'public/fonts')), ['b.woff2'])
          assert.deepStrictEqual(fs.readdirSync(path.join(appDir, 'statics/images')), ['logo.png'])
        }
      })

      it('should take over from a copy that is no longer listed', async () => {
        await init({ copy: ['images'] })
        assert.strictEqual(isLink('images'), false)
        await init()
        assert.ok(isLink('images'))
        assert.ok(fs.existsSync(image))
      })

      it('should not be made for an app that lists its own', async () => {
        await init({ symlinks: [] })
        assert.deepStrictEqual(fs.readdirSync(path.join(appDir, 'public')), [])
      })
    })

    it('should link and copy paths from the statics folder and packages to the public folder when they are strings', async () => {
      fs.outputFileSync(path.join(appDir, 'package.json'), '{ "version": "1.2.3" }')
      for (const file of ['images/favicon.ico', 'downloads/a.pdf', 'fonts/a.woff2']) fs.outputFileSync(path.join(appDir, 'statics', file), file)
      fs.outputFileSync(path.join(appDir, 'node_modules/some-package/dist/some.css'), 'from a package')

      await roosevelt({ ...appConfig, versionedPublic: true, symlinks: ['downloads', 'images/favicon.ico:favicon.ico', 'node_modules/some-package/dist/some.css'], copy: ['fonts', 'images:pictures/large', 'node_modules/some-package/dist:lib/some-package'] }).initServer()

      const publicFolder = path.join(appDir, 'public/1.2.3')
      assert.deepStrictEqual(fs.readdirSync(publicFolder).sort(), ['downloads', 'favicon.ico', 'fonts', 'lib', 'pictures', 'some.css'])
      for (const name of ['some.css', 'lib/some-package/some.css']) assert.strictEqual(fs.readFileSync(path.join(publicFolder, name), 'utf8'), 'from a package')
      for (const [name, contents] of [['downloads/a.pdf', 'downloads/a.pdf'], ['favicon.ico', 'images/favicon.ico'], ['fonts/a.woff2', 'fonts/a.woff2'], ['pictures/large/favicon.ico', 'images/favicon.ico']]) assert.strictEqual(fs.readFileSync(path.join(publicFolder, name), 'utf8'), contents)
      assert.strictEqual(fs.lstatSync(path.join(publicFolder, 'fonts')).isSymbolicLink(), false)
      assert.ok(fs.lstatSync(path.join(publicFolder, 'downloads')).isSymbolicLink())
    })

    it('should log an error when a symlink that is a string leads nowhere', async () => {
      const captured = await captureInit({ ...appConfig, logging: { methods: { http: false, info: false } }, symlinks: ['images'] })
      assert.match(captured, /Symlink source ".*statics.images" does not exist/)
    })

    it('should remove broken symlinks from the public folder', async () => {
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
      await assert.rejects(httpRequest('http://localhost:30141/'), 'nothing should be listening on the port it would have used')

      assert.strictEqual(app.expressApp.get('httpServer').listening, false)
    })

    it('should build and stop there when buildOnly is set, which is what the --build flag sets', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<p>a static site</p>')

      const app = roosevelt({
        ...appConfig,
        makeBuildArtifacts: 'staticsOnly',
        buildOnly: true,
        viewEngine: 'html: teddy',
        http: { enable: true, port: 30141 }
      })
      await app.startServer()

      assert.ok(fs.readFileSync(path.join(appDir, 'public/index.html'), 'utf8').includes('a static site'), 'the site should have been built')
      await assert.rejects(httpRequest('http://localhost:30141/'), 'startServer should not have listened')
      assert.strictEqual(app.expressApp.get('httpServer').listening, false)
    })

    it('should serve a static site that has not asked for a build only run', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/pages/index.html'), '<p>a static site</p>')

      const app = roosevelt({
        ...appConfig,
        makeBuildArtifacts: 'staticsOnly',
        viewEngine: 'html: teddy',
        http: { enable: true, port: 30141 }
      })
      await app.startServer()
      const res = await httpRequest('http://localhost:30141/')
      await app.stopServer({ persistProcess: true })

      assert.strictEqual(res.status, 200)
      assert.ok(res.data.includes('a static site'))
    })

    it('should build an app that is not a static site without starting a server either', async () => {
      fs.outputFileSync(path.join(appDir, 'statics/css/main.scss'), 'p { color: red; }')

      const app = roosevelt({
        ...appConfig,
        viewEngine: 'html: teddy',
        css: { compiler: { enable: true, module: 'sass' } },
        http: { enable: true, port: 30141 }
      })
      await app.init()

      assert.ok(fs.readFileSync(path.join(appDir, 'public/css/main.css'), 'utf8').match(/color: ?red/), 'the build should have run')
      await assert.rejects(httpRequest('http://localhost:30141/'), 'nothing should be listening on the port it would have used')
      assert.strictEqual(app.expressApp.get('httpServer').listening, false)
    })
  })
})
