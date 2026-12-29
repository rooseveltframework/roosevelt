// bundles the app's js
const fs = require('fs')
const path = require('path')
const { promisify } = require('util')
const didYouMean = require('./tools/didYouMean')
const localModules = require('./tools/localModules')
const requireFromApp = require('./tools/requireFromApp')

// the bundlers that js.bundler.module can name, which the app installs
//
// configFor makes the config for a bundle that the app only gives the name of a file for. folders are where to look for modules besides node_modules
//
// run makes a bundle and returns every file it wrote as outputs and every file it read as sources. written is the outputs that changed, from bundlers that say so
const bundlers = {
  webpack: { package: 'webpack', configFor: webpackConfigFor, run: runWebpack },
  rspack: { package: '@rspack/core', configFor: webpackConfigFor, run: ({ rspack }, config, params) => runWebpack(rspack, config, params) },

  esbuild: {
    package: 'esbuild',
    configFor: ({ source, output, options, folders }) => ({
      bundle: true,
      ...options,
      entryPoints: [source],
      outfile: output,
      nodePaths: [...folders, ...options.nodePaths || []]
    }),
    run: async (esbuild, config, params) => {
      const { metafile } = await esbuild.build({
        ...config,
        minify: config.minify ?? params.mode !== 'development',
        sourcemap: config.sourcemap ?? (params.mode === 'development' || params.prodSourceMaps),
        metafile: true
      })
      const [outputs, sources] = [metafile.outputs, metafile.inputs].map(files => Object.keys(files).map(file => path.resolve(config.absWorkingDir || '', file)))
      return { outputs, sources }
    }
  },

  rollup: {
    package: 'rollup',
    configFor: ({ source, output, options, folders, appDir }) => {
      const { nodeResolve } = requireFromApp(appDir, '@rollup/plugin-node-resolve', require)
      const commonjs = requireFromApp(appDir, '@rollup/plugin-commonjs', require)
      return {
        ...options,
        input: source,
        plugins: [...[].concat(options.plugins || []), nodeResolve({ browser: true, modulePaths: folders }), commonjs()],
        output: { format: 'iife', name: 'app', ...options.output, file: output } // rollup warns about iife bundles with no name
      }
    },
    run: async ({ rollup }, { output = {}, ...input }, params) => {
      const bundle = await rollup(input)
      try {
        const outputs = []

        // output can be a list
        for (const options of [].concat(output)) {
          options.sourcemap ??= params.mode === 'development' || params.prodSourceMaps
          const written = await bundle.write(options)
          outputs.push(...written.output.map(chunk => path.resolve(options.dir || path.dirname(options.file || ''), chunk.fileName)))
        }
        return { outputs, sources: bundle.watchFiles.map(file => path.resolve(file)) }
      } finally {
        await bundle.close()
      }
    }
  }
}

// webpack and rspack take the same config and return the same stats
function webpackConfigFor ({ source, output, options, folders }) {
  return {
    ...options,
    entry: source,
    output: { ...options.output, path: path.dirname(output), filename: path.basename(output) },
    resolve: { ...options.resolve, modules: ['node_modules', ...folders, ...options.resolve?.modules || []] }
  }
}

async function runWebpack (webpack, config, params) {
  // config can be a list
  for (const options of [].concat(config)) {
    if (params.mode === 'development') {
      options.mode ||= 'development'
      options.devtool ||= 'source-map'
    }
    if (params.prodSourceMaps) options.devtool = 'source-map'
  }

  const stats = await promisify(webpack)(config)
  if (stats.hasErrors()) {
    const { errors } = stats.toJson({ all: false, errors: true })
    throw Object.assign(new Error(errors.map(error => error.message ?? error).join('\n\n')), { errors })
  }

  // a list of configs has a list of stats
  const results = stats.stats || [stats]
  const assets = results.flatMap(result => result.toJson({ all: false, assets: true }).assets.map(asset => ({ ...asset, file: path.join(result.compilation.outputOptions.path, asset.name) })))
  return {
    outputs: assets.map(asset => asset.file),
    written: assets.filter(asset => asset.emitted).map(asset => asset.file),
    sources: results.flatMap(result => [...result.compilation.fileDependencies])
  }
}

module.exports = async app => {
  const params = app.get('params')
  const { bundler, customBundlerFunction, sourcePath, verbose } = params.js
  const bundles = [].concat(params.js.bundles)
  const logger = app.get('logger')
  const appDir = app.get('appDir')
  const appName = app.get('appName')
  const buildCache = app.get('buildCache')
  if (!bundler.enable || !bundles.length) return

  // use the app's own bundler function if it has one, or load the bundler it names
  let run
  let configFor = () => bundler.options
  if (typeof customBundlerFunction === 'function') run = (bundle, config) => customBundlerFunction(bundle, config, app)
  else if (!Object.hasOwn(bundlers, bundler.module)) logger.error(`${appName} does not have built in support for the "${bundler.module}" JS bundler. The bundlers it supports are: ${Object.keys(bundlers).join(', ')}. To use a different one, supply a js.customBundlerFunction instead.${didYouMean(bundler.module, Object.keys(bundlers))}`)
  else {
    const supported = bundlers[bundler.module]
    try {
      const loaded = requireFromApp(appDir, supported.package, require)
      run = (bundle, config) => supported.run(loaded, config, params)
      configFor = supported.configFor
    } catch (err) {
      logger.error(`${appName} failed to include your JS bundler! Please ensure that ${supported.package} is declared properly in your package.json and that it has been properly installed to node_modules. ${err.message.split('\n')[0]}`)
    }
  }
  if (!run) {
    logger.warn('JS bundling has been disabled')
    return
  }

  for (let [index, bundle] of bundles.entries()) {
    if (bundle.env && ![params.mode, app.get('env')].includes(bundle.env)) continue // env is production in production-proxy mode
    const key = `js:bundle:${index}`
    try {
      let { config } = bundle
      let configSources = []

      // a bundle can be the path to a file to bundle, which can end with a colon and where to write it
      if (typeof bundle === 'string') {
        const [name, dest] = bundle.split(':')
        const isFromPackage = name.startsWith('node_modules/')
        const source = path.join(isFromPackage ? appDir : sourcePath, name)
        if (!fs.existsSync(source)) throw new Error(`${source}, which is specified in js.bundles, does not exist. Please ensure file is entered properly.`)
        const output = path.join(params.js.output, dest || (isFromPackage ? path.basename(name) : name).replace(/\.\w+$/, '.js'))
        bundle = { source, output }
        config = configFor({ source, output, options: bundler.options, folders: [sourcePath, path.join(params.buildFolder, 'js'), appDir, params.controllersPath], appDir })
      }

      // config can be the path to a file
      if (typeof config === 'string') {
        const file = require.resolve(path.resolve(appDir, config))
        for (const required of localModules(file)) delete require.cache[required] // so that edits to them since the last build are loaded
        config = require(file)
        configSources = localModules(file)
      }

      if (buildCache.isFresh(key)) continue
      const result = await run(bundle, config)
      if (!result?.outputs) continue // a custom bundler function that does not say what it wrote is run on every build
      for (const file of result.written || result.outputs) logger.info('📝', logger.style('green', `${appName} writing new JS file ${file}`))
      buildCache.record(key, { outputs: result.outputs, sources: [...(result.sources || []), ...configSources] })
    } catch (err) {
      buildCache.forget(key)
      if (verbose) {
        logger.error('JS bundling error:')
        logger.error(err)
      } else logger.error(`JS bundling error: ${err?.message ?? err}`)

      // write the error to a file, followed by the file and line of each error the bundler reported
      if (verbose === 'file') {
        const errors = (err?.errors || []).map(({ moduleName, loc, details, stack, message }) => `\n\n${[moduleName, loc].filter(Boolean).join(' ')}\n${details || stack || message || ''}`.trimEnd())
        try {
          fs.writeFileSync(path.join(appDir, 'jsBundlerError.txt'), `${err?.stack || err?.message || err}${errors.join('')}\n`)
        } catch (err) {
          logger.error(err)
        }
      }
    }
  }
}
