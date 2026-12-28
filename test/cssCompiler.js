const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const CleanCSS = require('clean-css')
const less = require('less')
const path = require('path')
const sass = require('sass')
const stylus = require('stylus')
const { SourceMap } = require('module')
const captureLogs = require('./util/captureLogs')
const fs = require('./util/fs')
const roosevelt = require('../roosevelt')

// stylesheets written for each preprocessor, and how to compile one without roosevelt
const preprocessors = {
  less: {
    ext: '.less',
    compile: async source => (await less.render(source)).css,
    styles: '@size: 25px;\n\n\nbody {\n  font-size: @size;\n}\n\n.second {\n  margin: 1px;\n}\n',
    shared: '@shared: #123456;\n.shared { margin: 1px; }\n',
    partial: '@partial: #abcdef;\n.partial { margin: 2px; }\n',
    importer: "@import 'shared';\n@import 'partial';\na { color: @shared; background: @partial; }\n",
    pathsOption: 'paths',
    versionCode: "@appVersion: '0.3.1'"
  },
  sass: {
    ext: '.scss',
    compile: source => sass.compileString(source).css,
    styles: '$size: 25px;\n\n\nbody {\n  font-size: $size;\n}\n\n.second {\n  margin: 1px;\n}\n',
    shared: '$shared: #123456;\n.shared { margin: 1px; }\n',
    partial: '$partial: #abcdef;\n.partial { margin: 2px; }\n',
    importer: "@use 'shared' as *;\n@use 'partial' as *;\na { color: $shared; background: $partial; }\n",
    pathsOption: 'loadPaths',
    versionCode: "$appVersion: '0.3.1'"
  },
  stylus: {
    ext: '.styl',
    compile: source => stylus.render(source),
    styles: 'size = 25px\n\n\nbody\n  font-size size\n\n.second\n  margin 1px\n',
    shared: 'shared = #123456\n.shared\n  margin 1px\n',
    partial: 'partial = #abcdef\n.partial\n  margin 2px\n',
    importer: "@import 'shared'\n@import 'partial'\na\n  color shared\n  background partial\n",
    pathsOption: 'paths',
    versionCode: "appVersion = '0.3.1'"
  }
}

describe('css preprocessors', () => {
  const appDir = path.join(__dirname, 'app/css with a space')
  const exists = file => fs.existsSync(path.join(appDir, file))
  const read = file => fs.readFileSync(path.join(appDir, file), 'utf8')
  const write = (file, contents) => fs.outputFileSync(path.join(appDir, file), contents)

  // builds the app's css with one of the preprocessors, and returns what was logged
  async function build (module, css, params) {
    captureLogs.start()
    await roosevelt({
      appDir,
      mode: 'production',
      makeBuildArtifacts: true,
      deprecationChecks: false,
      csrfProtection: false,
      expressSession: false,
      htmlValidator: { enable: false },
      logging: { methods: { info: false, warn: false } },
      css: { compiler: { enable: true, module }, minifier: { enable: false }, ...css },
      ...params
    }).initServer()
    return captureLogs.stop()
  }

  beforeEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
    fs.outputJsonSync(path.join(appDir, 'package.json'), { version: '0.3.1' })
  })

  afterEach(() => {
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  describe('general', () => {
    const file1 = 'body {\n  height: 100%;\n}\nh1 {\n  font-size: 10px;\n}\n'
    const file2 = '#selector {\n  height: 100%;\n}\nh1 {\n  font-size: 10px;\n}\n'
    const file3 = '.body {\n  height: 100%;\n}\nh1 {\n  font-size: 10px;\n}\n'

    beforeEach(() => {
      write('statics/css/file1.less', file1)
      write('statics/css/file2.less', file2)
      write('statics/css/import/file3.less', file3)
    })

    it('should compile all static css files including subdirectories', async () => {
      await build('less')

      assert.strictEqual(read('public/css/file1.css'), file1)
      assert.strictEqual(read('public/css/file2.css'), file2)
      assert.strictEqual(read('public/css/import/file3.css'), file3)
    })

    it('should only compile static css files in the allowlist', async () => {
      await build('less', { allowlist: ['file1.less', 'import/file3.less'] })

      assert.ok(exists('public/css/file1.css'))
      assert.ok(!exists('public/css/file2.css'))
      assert.ok(exists('public/css/import/file3.css'))
    })

    it('should compile css files in the allowlist with alt destinations set', async () => {
      await build('less', { allowlist: ['file1.less:compile/main.css', 'import/file3.less:styles.css'] })

      assert.strictEqual(read('public/css/compile/main.css'), file1)
      assert.strictEqual(read('public/css/styles.css'), file3)
    })

    it('should report an allowlisted file that does not exist and still compile the rest', async () => {
      assert.match(await build('less', { allowlist: ['file1.less', 'missing.less'] }), /missing\.less.*does not exist/)
      assert.ok(exists('public/css/file1.css'))
    })

    it('should report a file that cannot be compiled once, and still compile the rest', async () => {
      write('statics/css/broken.less', 'body {')

      const captured = await build('less')
      assert.strictEqual(captured.match(/failed to parse .*broken\.less/g).length, 1)
      assert.strictEqual(captured.match(/LessError/g).length, 1, `the reason should be given once, got: ${captured}`)
      assert.ok(exists('public/css/file1.css'))
    })

    it('should empty the compiled css of a stylesheet that now compiles to nothing', async () => {
      await build('less')
      assert.strictEqual(read('public/css/file1.css'), file1)

      write('statics/css/file1.less', '')
      await build('less')
      assert.strictEqual(read('public/css/file1.css'), '')
    })

    it('should minify css in production mode when enabled', async () => {
      await build('less', { minifier: { enable: true } })

      assert.strictEqual(read('public/css/file1.css'), new CleanCSS().minify(file1).styles)
      assert.strictEqual(read('public/css/import/file3.css'), new CleanCSS().minify(file3).styles)
    })

    it('should not minify css in development mode', async () => {
      await build('less', { minifier: { enable: true } }, { mode: 'development' })

      assert.strictEqual(read('public/css/file1.css'), `${file1}/*# sourceMappingURL=file1.map */`)
    })

    it('should not minify css when the minify param is off', async () => {
      await build('less', { minifier: { enable: true } }, { minify: false })

      assert.strictEqual(read('public/css/file1.css'), file1)
    })

    it('should use a custom css compiler method', async () => {
      await build(undefined, { versionFile: { fileName: '_version.less', varName: 'appVersion' } }, {
        cssCompiler: app => {
          app.set('version', '0.2.0')
          return {
            versionCode: app => `@coolAppVersion: ${app.get('version')}`,
            parse: (app, file) => ({ css: file })
          }
        }
      })

      assert.ok(read('statics/css/_version.less').includes('@coolAppVersion: 0.2.0'))
      for (const name of ['file1', 'file2', 'import/file3']) assert.strictEqual(read(`public/css/${name}.css`), path.join(appDir, `statics/css/${name}.less`))
    })

    it('should default to sass when a preprocessor is enabled without naming one', () => {
      const params = roosevelt({ appDir, makeBuildArtifacts: false, css: { compiler: { enable: true } } }).expressApp.get('params')

      assert.strictEqual(params.css.compiler.module, 'sass')
    })

    it('should say which preprocessors there are when the module param names something else', async () => {
      const versionFile = { fileName: '_version.less', varName: 'appVersion' }

      assert.match(await build('clean-css', { versionFile }), /does not have built in support for the "clean-css" CSS preprocessor.* sass, less, stylus/)
      assert.match(await build('scss', { versionFile }), /Did you mean: sass\?/)
      assert.ok(!exists('public/css/file1.css'))
    })
  })

  for (const [module, { ext, compile, styles, shared, partial, importer, pathsOption, versionCode }] of Object.entries(preprocessors)) {
    describe(module, () => {
      beforeEach(() => write(`statics/css/styles${ext}`, styles))

      it('should compile a source file', async () => {
        await build(module)

        assert.strictEqual(read('public/css/styles.css'), await compile(styles))
      })

      it('should compile when css.compiler.options is null', async () => {
        await build(module, { compiler: { enable: true, module, options: null } })

        assert.strictEqual(read('public/css/styles.css'), await compile(styles))
      })

      for (const form of ['an array', 'a single path']) {
        it(`should import files from the paths in css.compiler.options, given as ${form}, and from the css folder`, async () => {
          const folder = path.join(appDir, 'sharedStyles')
          write(`sharedStyles/shared${ext}`, shared)
          write(`statics/css/partial${ext}`, partial)
          write(`statics/css/styles${ext}`, importer)

          await build(module, { compiler: { enable: true, module, options: { [pathsOption]: form === 'an array' ? [folder] : folder } }, allowlist: [`styles${ext}`] })

          assert.match(read('public/css/styles.css'), /#123456/, 'a file on the given path was not found')
          assert.match(read('public/css/styles.css'), /#abcdef/, 'a file in the css folder was not found')
        })
      }

      it('should import files from the folder that the stylesheet is in', async () => {
        for (const [name, contents] of Object.entries({ shared, partial, styles: importer })) write(`statics/css/nested/${name}${ext}`, contents)

        await build(module, { allowlist: [`nested/styles${ext}`] }, { mode: 'development' })

        assert.match(read('public/css/nested/styles.css'), /#123456[^]*#abcdef/)
        assert.deepStrictEqual(JSON.parse(read('public/css/nested/styles.map')).sources.sort(), ['partial', 'shared', 'styles'].map(name => `/css/nested/${name}${ext}`))
      })

      it('should import a file that was moved since the last build', async () => {
        const styles = folder => importer.replace(/(shared|partial)'/g, `${folder}/$1'`)
        write(`statics/css/before/shared${ext}`, shared)
        write(`statics/css/before/partial${ext}`, partial)
        write(`statics/css/styles${ext}`, styles('before'))
        await build(module, { allowlist: [`styles${ext}`] }, { mode: 'development' })

        fs.renameSync(path.join(appDir, 'statics/css/before'), path.join(appDir, 'statics/css/after'))
        write(`statics/css/styles${ext}`, styles('after'))
        assert.strictEqual(await build(module, { allowlist: [`styles${ext}`] }, { mode: 'development' }), '')

        assert.deepStrictEqual(JSON.parse(read('public/css/styles.map')).sources.sort(), [`/css/after/partial${ext}`, `/css/after/shared${ext}`, `/css/styles${ext}`])
      })

      for (const [description, file, css, params] of [
        ['in development mode', 'public/css/styles.css', {}, { mode: 'development' }],
        ['in production mode with prodSourceMaps', 'public/css/styles.css', {}, { prodSourceMaps: true }],
        ['that is minified', 'public/css/styles.css', { minifier: { enable: true } }, { prodSourceMaps: true }],
        ['with an alternate destination', 'public/css/other/app.css', { allowlist: [`styles${ext}:other/app.css`] }, { mode: 'development' }],
        ['in a versioned public folder', 'public/0.3.1/css/styles.css', {}, { mode: 'development', versionedPublic: true }]
      ]) {
        it(`should link to a source map from css ${description}`, async () => {
          await build(module, css, params)

          const lines = read(file).split('\n')
          const link = lines.pop().match(/^\/\*# sourceMappingURL=(\S+) \*\/$/)[1]
          const map = JSON.parse(read(path.join(path.dirname(file), link)))
          assert.deepStrictEqual(map.sources, [`/css/styles${ext}`])
          assert.deepStrictEqual(map.sourcesContent, [styles])

          // find where the source map says a rule came from
          const line = lines.findIndex(line => line.includes('.second'))
          const { originalLine } = new SourceMap(map).findEntry(line, lines[line].indexOf('.second'))
          assert.strictEqual(originalLine, styles.split('\n').indexOf(styles.split('\n').find(line => line.includes('.second'))))
        })
      }

      it('should not write a source map in production mode without prodSourceMaps', async () => {
        await build(module)

        assert.ok(!exists('public/css/styles.map'))
        assert.ok(!read('public/css/styles.css').includes('sourceMappingURL'))
      })

      it('should update the source map after an edit that does not change the css', async () => {
        await build(module, {}, { mode: 'development' })
        const css = read('public/css/styles.css')

        write(`statics/css/styles${ext}`, `// a comment\n${styles}`)
        await build(module, {}, { mode: 'development' })

        assert.strictEqual(read('public/css/styles.css'), css)
        assert.deepStrictEqual(JSON.parse(read('public/css/styles.map')).sourcesContent, [`// a comment\n${styles}`])
      })

      it('should write a version file when enabled', async () => {
        await build(module, { versionFile: { fileName: `_version${ext}`, varName: 'appVersion' } })

        assert.ok(read(`statics/css/_version${ext}`).includes(versionCode))
      })
    })
  }

  it('should pass css.compiler.options to the preprocessor', async () => {
    write('statics/css/styles.scss', preprocessors.sass.styles)
    await build('sass', { compiler: { enable: true, module: 'sass', options: { style: 'compressed' } } })

    assert.strictEqual(read('public/css/styles.css'), sass.compileString(preprocessors.sass.styles, { style: 'compressed' }).css)
  })

  it('should compile the indented syntax of sass', async () => {
    write('statics/css/styles.sass', 'a\n  color: red\n')
    await build('sass', {}, { mode: 'development' })

    assert.match(read('public/css/styles.css'), /color: red[^]*\/\*# sourceMappingURL=styles\.map \*\/$/)
  })
})
