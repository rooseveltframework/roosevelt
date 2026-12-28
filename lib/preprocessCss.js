// compiles and minifies the app's css
const fs = require('fs')
const path = require('path')
const { fileURLToPath } = require('url')
const didYouMean = require('./tools/didYouMean')
const docsUrl = require('./tools/docsUrl')
const { forwardSlashes } = require('./tools/files')
const gitignoreScanner = require('./tools/gitignoreScanner')
const requireFromApp = require('./tools/requireFromApp')
const walk = require('./tools/walkFiles')

// the css preprocessors that css.compiler.module can name, which the app installs
//
// variable writes the code that sets a variable. compile returns the css, its source map with the contents of the sources in it, and every file the css was made from as deps
const preprocessors = {
  sass: {
    variable: (name, value) => `$${name}: '${value}';\n`,
    compile: (sass, file, { options, cssPath, sourceMaps }) => {
      const { css, sourceMap, loadedUrls: deps } = sass.compile(file, {
        ...options,
        loadPaths: [cssPath, ...[].concat(options?.loadPaths || [])],
        sourceMap: sourceMaps,
        sourceMapIncludeSources: true
      })
      return { css, sourceMap, deps }
    }
  },

  less: {
    variable: (name, value) => `@${name}: '${value}';\n`,
    compile: async (less, file, { options, cssPath, sourceMaps }) => {
      const { css, map, imports } = await less.render(fs.readFileSync(file, 'utf8'), {
        ...options,
        paths: [cssPath, ...[].concat(options?.paths || [])],
        filename: file,
        sourceMap: sourceMaps ? { outputSourceFiles: true, sourceMapBasepath: cssPath } : undefined
      })
      return { css, sourceMap: map && JSON.parse(map), deps: [file, ...imports] }
    }
  },

  stylus: {
    variable: (name, value) => `${name} = '${value}';\n`,
    compile: (stylus, file, { options, cssPath, sourceMaps }) => {
      const style = stylus(fs.readFileSync(file, 'utf8'), {
        cache: false, // its cache gives a file that was moved its old path
        ...options,
        paths: [cssPath, ...[].concat(options?.paths || [])],
        filename: file
      })
      if (sourceMaps) style.set('sourcemap', { inline: true, basePath: cssPath }) // stylus only puts the contents of the sources in an inline source map
      return { css: style.render(), sourceMap: style.sourcemap, deps: [file, ...style.deps()] }
    }
  }
}

module.exports = async app => {
  const params = app.get('params')
  const { compiler, minifier, versionFile, allowlist } = params.css
  if (!compiler?.enable) return
  const logger = app.get('logger')
  const appName = app.get('appName')
  const cssPath = app.get('cssPath')
  const cssCompiledOutput = app.get('cssCompiledOutput')
  const fsr = require('./tools/fsr')(app)
  const buildCache = app.get('buildCache')
  const isIgnored = gitignoreScanner(app.get('appDir'))
  const sourceMaps = params.mode === 'development' || params.prodSourceMaps

  // use the app's own preprocessor if it has one, or load the one it names
  let preprocessor
  const custom = typeof params.cssCompiler === 'function' && params.cssCompiler(app)
  if (typeof custom?.versionCode === 'function' && typeof custom.parse === 'function') {
    preprocessor = custom
    logger.info('⚙️', logger.style('bold', `${appName} using your custom CSS preprocessor`))
  } else if (!Object.hasOwn(preprocessors, compiler.module)) logger.error(`${appName} does not have built in support for the "${compiler.module}" CSS preprocessor. The CSS preprocessors it supports are: ${Object.keys(preprocessors).join(', ')}. To use a different one, supply a cssCompiler function instead.${didYouMean(compiler.module, Object.keys(preprocessors))}`)
  else {
    const { variable, compile } = preprocessors[compiler.module]
    try {
      const loaded = requireFromApp(app.get('appDir'), compiler.module, require)
      preprocessor = {
        versionCode: () => variable(versionFile.varName, app.get('appVersion')),
        parse: async (app, file) => {
          const result = await compile(loaded, file, { options: compiler.options, cssPath, sourceMaps })

          // name each source after the url it would have beside the compiled css
          if (result.sourceMap) {
            const cssUrl = path.posix.join('/', forwardSlashes(path.relative(params.publicFolder, cssCompiledOutput)))
            result.sourceMap.sources = result.sourceMap.sources.map(source => {
              const file = source.startsWith('file:') ? fileURLToPath(source) : source.replace(/^\/\/\?\//, '') // on windows, stylus puts //?/ before the path of an imported file
              return path.posix.join(cssUrl, forwardSlashes(path.relative(cssPath, path.resolve(cssPath, file))))
            })
          }
          return result
        }
      }
    } catch (err) {
      logger.error(`${appName} failed to include your CSS preprocessor! Please ensure that ${compiler.module} is declared properly in your package.json and that it has been properly installed to node_modules. ${err.message.split('\n')[0]}`)
    }
  }
  if (!preprocessor) {
    logger.warn('CSS preprocessor has been disabled')
    compiler.enable = false
    return
  }

  fsr.ensureDirSync(cssPath)
  fsr.ensureDirSync(cssCompiledOutput)

  if (allowlist && !Array.isArray(allowlist)) {
    logger.error(`CSS allowlist not configured correctly. Please ensure that it is an array. See ${docsUrl}/config-css for configuration instructions`)
    return
  }

  // write the css file that has the app's version in it
  if (versionFile) {
    const invalid = ['fileName', 'varName'].find(name => !versionFile[name] || typeof versionFile[name] !== 'string')
    const file = path.join(cssPath, versionFile.fileName || '')
    if (invalid) logger.error(`${appName} failed to write versioned CSS file! ${invalid} missing or invalid`)
    else fsr.writeFileSync(file, `/* do not edit; generated automatically by Roosevelt */ ${preprocessor.versionCode(app)}`, `${appName} writing new versioned CSS file to reflect new version ${app.get('appVersion')} to ${file}`)
  }

  // an entry in the allowlist can end with a colon and where to write the file
  const files = allowlist ? allowlist.map(entry => entry.split(':')).map(([name, dest]) => ({ file: path.join(cssPath, name), dest })) : walk(cssPath).map(file => ({ file }))
  const live = [] // the css files that are still wanted

  await Promise.all(files.map(async ({ file, dest }) => {
    if (allowlist && !fs.existsSync(file)) {
      logger.error(`${appName} failed to compile ${file}, which is specified in the CSS allowlist but does not exist. Please ensure file is entered properly.`)
      return
    }
    if (isIgnored(file)) return

    const { dir, name } = path.parse(file)
    const output = path.join(cssCompiledOutput, dest || path.join(path.relative(cssPath, dir), `${name}.css`))
    live.push(output)
    if (buildCache.isFresh(output)) return

    try {
      let { css, sourceMap, deps } = await preprocessor.parse(app, file)
      if (!sourceMaps) sourceMap = null
      if (sourceMap) css = css.replace(/\/\*# sourceMappingURL=[^*]*\*\/\s*$/, '') // the link to the source map is added below
      if (params.minify && minifier.enable) {
        const CleanCSS = require('clean-css')
        const minified = new CleanCSS({ ...minifier.options, sourceMap: !!sourceMap, sourceMapInlineSources: true }).minify(css, sourceMap)
        css = minified.styles
        sourceMap = minified.sourceMap?.toJSON()
        if (sourceMap) sourceMap.sources = sourceMap.sources.map(forwardSlashes) // clean-css writes them with backslashes on windows
      }

      const outputs = [output]
      if (sourceMap) {
        const map = `${output.replace(/\.css$/, '')}.map`
        outputs.push(map)
        css = `${css.trimEnd()}\n/*# sourceMappingURL=${encodeURIComponent(path.basename(map))} */`
        fsr.writeFileSync(map, typeof sourceMap === 'string' ? sourceMap : JSON.stringify(sourceMap), `${appName} writing new CSS source map file ${map}`)
      }
      fsr.writeFileSync(output, css, `${appName} writing new CSS file ${output}`)

      buildCache.removeOutputs(output, outputs, cssCompiledOutput) // a source map that is no longer wanted
      if (deps) buildCache.record(output, { outputs, sources: deps, group: 'css' }) // a custom preprocessor might not say what the css was made from
    } catch (err) {
      buildCache.forget(output)
      logger.error(`${appName} failed to parse ${file}. Please ensure that it is coded correctly.`)
      logger.error(err)
    }
  }))

  // delete the css of files that are gone
  buildCache.prune('css', live, cssCompiledOutput)
}
