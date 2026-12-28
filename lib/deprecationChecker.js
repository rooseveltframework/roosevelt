// logs what an app has to change if its code or config was written for an older version of roosevelt
const fs = require('fs')
const path = require('path')
const { isSet } = require('util/types')
const Logger = require('roosevelt-logger')
const ref = require('./tools/configRef')
const { forwardSlashes, isInside, readJson } = require('./tools/files')
const walkFiles = require('./tools/walkFiles')

const logger = new Logger()

module.exports = (options, params) => {
  const { appDir } = params

  // the checks that look for a missing dependency are skipped if package.json cannot be read
  let manifest = null
  try {
    manifest = readJson(path.join(appDir, 'package.json'))
  } catch {}
  const isMissing = dependency => manifest && !manifest.dependencies?.[dependency]

  const configFileName = ['roosevelt.config.js', 'rooseveltConfig.js'].find(name => fs.existsSync(path.join(appDir, name)))
  let configFile = {}
  try {
    if (configFileName) configFile = require(path.join(appDir, configFileName)) || {}
  } catch {} // sourceParams.js already logged the error

  // gets the value the app set a param to in its constructor or in its config file
  const supplied = name => [options, configFile].map(source => name.split('.').reduce((value, key) => value?.[key], source)).find(value => value !== undefined)

  const isFlagSupplied = flag => process.argv.some(arg => arg === flag || arg.startsWith(`${flag}=`))

  // each check returns what the app has to change, or something falsy if there is nothing
  const checks = [
    () => {
      const file = path.join(path.resolve(appDir, params.secretsPath || 'secrets'), 'csrfSecret.json')
      return fs.existsSync(file) && `The \`${forwardSlashes(path.relative(appDir, file))}\` file is no longer needed. You can delete it.`
    },
    () => supplied('generateFolderStructure') && 'The `generateFolderStructure` param renamed to `makeBuildArtifacts`. You will need to update your Roosevelt config.',
    () => supplied('htmlMinifier') && 'The `htmlMinifier` param renamed and expanded to `html`. You will need to update your Roosevelt config.',
    () => supplied('cores') && 'The `cores` feature was removed in 0.23.0 since is largely redundant now thanks to the widespread popularity of tools like pm2.',
    () => ['ttl', 'max'].some(name => supplied(`expressSessionStore.presetOptions.${name}`) !== undefined) && 'The `expressSessionStore.presetOptions.ttl` and `expressSessionStore.presetOptions.max` params were removed in 0.32.0. They never had any effect on the session store Roosevelt ships, so you can delete them. Use `expressSessionStore.maxInactivity` to say how long an abandoned session is kept.',
    () => supplied('toobusy') && 'The `toobusy` feature was removed in 0.23.2 since it is temperamental and the dependency is no longer maintained.',
    () => supplied('clientViews') && typeof supplied('clientViews.enable') !== 'boolean' && !ref.isRef(supplied('clientViews.enable')) && 'You need to add an `enable` param to `clientViews`.',
    () => supplied('onReqAfterRoute') && 'The `onReqAfterRoute` method was removed in 0.24.0. Use Express middleware instead.',
    () => supplied('onReqBeforeRoute') && 'The `onReqBeforeRoute` method was removed in 0.24.0. Use Express middleware instead.',
    () => supplied('onReqStart') && 'The `onReqStart` method was removed in 0.24.0. Use Express middleware instead.',
    () => supplied('onStaticAssetsGenerated') && 'The `onStaticAssetsGenerated` method was removed in 0.24.0. Use `onServerInit` instead.',
    () => supplied('isomorphicControllers') && 'Replaced `isomorphicControllers` param with `clientControllers` param and made it function similarly to `clientViews`. See 0.26.1 release notes for migration details: https://github.com/rooseveltframework/roosevelt/releases/tag/0.26.1',
    () => supplied('secretsDir') && 'The `secretsDir` param was renamed to `secretsPath`',
    () => supplied('port') && 'The `port` param was deprecated. See 0.27.0 release notes for migration details: https://github.com/rooseveltframework/roosevelt/releases/tag/0.27.0',
    () => supplied('https.force') && 'The `https.force` param was deprecated. See 0.27.0 release notes for migration details: https://github.com/rooseveltframework/roosevelt/releases/tag/0.27.0',
    () => supplied('https.authInfoPath') && 'The `https.authInfoPath` param was deprecated. See 0.27.0 release notes for migration details: https://github.com/rooseveltframework/roosevelt/releases/tag/0.27.0',

    // js bundlers
    () => supplied('js.webpack.bundles')?.some(({ env }) => ['dev', 'prod'].includes(env)) && 'The `js.webpack.bundles.env` param now only accepts `development` or `production` as values. See 0.27.0 release notes for migration details: https://github.com/rooseveltframework/roosevelt/releases/tag/0.27.0',
    () => supplied('js.webpack.bundles')?.some(({ env }) => env === 'verbose') && 'The `js.webpack.bundles.verbose` param was moved to `js.verbose`. See 0.27.0 release notes for migration details: https://github.com/rooseveltframework/roosevelt/releases/tag/0.27.0',
    () => supplied('js.webpack') && isMissing('webpack') && 'You need to add `webpack` to your dependencies.',
    () => supplied('js.webpack') !== undefined && 'The `js.webpack` param was replaced by `js.bundler`, which names the bundler you want the same way `css.compiler` names your CSS preprocessor. Set `js.bundler` to `{ enable: true, module: \'webpack\' }` and move your bundles up to `js.bundles`. Roosevelt supports webpack, rspack, esbuild, and rollup, none of which it installs for you.',
    () => supplied('js.customBundler') !== undefined && 'The `js.customBundler` param was removed. Supply your bundler function as `js.customBundlerFunction` and put your bundles in `js.bundles`.',
    () => supplied('js.webpack.customBundlerFunction') && 'The `js.webpack.customBundlerFunction` param was removed. There is now one place to supply your own bundler: `js.customBundlerFunction`.',
    () => {
      const packages = { webpack: 'webpack', rspack: '@rspack/core', esbuild: 'esbuild', rollup: 'rollup' }
      const bundler = packages[supplied('js.bundler.module') || 'webpack']
      return supplied('js.bundler.enable') && !supplied('js.customBundlerFunction') && bundler && isMissing(bundler) && 'You have turned on JS bundling with a bundler that is not in your dependencies. Roosevelt does not install bundlers for you, so add the one named in `js.bundler.module` to your `package.json`. It defaults to `webpack` when you do not name one.'
    },
    () => {
      const bundles = supplied('js.bundles') || supplied('js.webpack.bundles') || []
      const configs = bundles.filter(({ config }) => typeof config === 'string').map(({ config }) => path.resolve(appDir, config))
      return isMissing('terser-webpack-plugin') && configs.some(file => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('terser-webpack-plugin')) && 'Your bundler config loads `terser-webpack-plugin`, but it is not in your dependencies. Roosevelt used to load that plugin itself and no longer does, and recent versions of Webpack stopped including it too, so nothing supplies it for you any more. Either add it to your `package.json` or drop it from your config, since Webpack minifies in production without it.'
    },

    // package.json scripts that run roosevelt's scripts by path
    () => {
      const commands = {
        certsGenerator: 'npx roosevelt-generate-certs',
        secretsGenerator: 'npx roosevelt-generate-secrets',
        sessionSecretGenerator: 'npx roosevelt-generate-session-secret'
      }
      const lines = []
      for (const [name, command] of Object.entries(manifest?.scripts || {})) {
        const [isOutdated, script] = String(command).match(/node_modules[\\/]roosevelt[\\/]lib[\\/]scripts[\\/](\w*)/) || []
        if (!isOutdated) continue
        if (script === 'csrfSecretGenerator') lines.push(`  "${name}" runs a script that no longer exists. CSRF secrets were removed in 0.31.0, so this one only needs deleting.`)
        else if (commands[script]) lines.push(`  "${name}" can be replaced with \`${commands[script]}\`.`)
        else lines.push(`  "${name}" reaches into node_modules by hand and should be removed.`)
      }
      return lines.length && `Your \`package.json\` has scripts that run Roosevelt's own scripts by their path inside \`node_modules\`. Roosevelt now ships these as commands that work in any app that depends on it, so these entries can go:\n${lines.join('\n')}`
    },

    // json configs
    () => {
      if (!['rooseveltConfig.json', 'roosevelt.config.json'].some(name => fs.existsSync(path.join(appDir, name)))) return
      if (configFileName) return `Roosevelt is reading your \`${configFileName}\`, but the JSON config it replaced is still sitting next to it. Roosevelt no longer reads the JSON file, so delete it once you are happy with the converted one.`
      return 'Your config is still a JSON file, which Roosevelt no longer reads. Run `npx roosevelt-migrate-config` in your app directory to convert it to `roosevelt.config.js`, then delete the JSON file.'
    },
    () => manifest?.rooseveltConfig && 'Your `package.json` has a `rooseveltConfig` key, which Roosevelt no longer reads, so those params are not being applied. Run `npx roosevelt-migrate-config` in your app directory to convert it to `roosevelt.config.js`, then delete the key.',
    () => {
      // only look inside of arrays and object literals. anything else could be large or refer to itself, such as a session store
      const seen = new WeakSet()
      const hasTemplate = value => {
        if (typeof value === 'string') return /\$\{.*\}/.test(value)
        const isLiteral = Array.isArray(value) || (value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value)))
        if (!isLiteral || seen.has(value)) return false
        seen.add(value)
        return Object.values(value).some(hasTemplate)
      }

      // html.models is the app's own data, which can have ${} in it
      return [options, configFile].some(source => hasTemplate({ ...source, html: { ...source.html, models: null } })) && 'One of your params still uses the old template syntax with a dollar sign and braces. Roosevelt no longer resolves those, so the value is being used as literal text. Replace it with `ref(params => ...)` from `roosevelt/config`, which receives the finished params.'
    },

    // command line flags
    () => isFlagSupplied('--webpack') && '--webpack flag is now --jsbundler',
    () => isFlagSupplied('--wp') && '--wp flag is now --jsb',
    () => isFlagSupplied('--w') && '--w flag is now --j',

    // settings for other modules
    () => supplied('htmlValidator.exceptions.requestHeader') !== undefined && 'The `htmlValidator.exceptions.requestHeader` param was renamed to `htmlValidator.exceptions.header`, which is the name the HTML validator reads. Rename it in your Roosevelt config. Until you do, Roosevelt passes its value along under the new name, unless you have set `header` as well, in which case `header` wins.',
    () => {
      // look for the values helmet 9 throws an error for that helmet 8 accepted. helmet is not used in development mode, so an app would otherwise not start for the first time in production
      const { contentSecurityPolicy, referrerPolicy, ...headers } = Object(params.helmet)
      const changes = []

      for (const name of ['originAgentCluster', 'xContentTypeOptions', 'noSniff', 'xDownloadOptions', 'ieNoOpen', 'xPoweredBy', 'hidePoweredBy', 'xXssProtection', 'xssFilter']) {
        if (![undefined, true, false].includes(headers[name])) changes.push(`\`helmet.${name}\` takes no options, and helmet 8 ignored what you set it to. Set it to \`true\`, or remove it, which does the same.`)
      }

      const policies = [referrerPolicy?.policy].flat()
      if (policies.length && policies.every(policy => policy === '')) changes.push('`helmet.referrerPolicy.policy` is an empty string, which leaves the policy up to the browser. Set `helmet.referrerPolicy` to `false` to go on doing that.')
      else if (policies.includes('')) changes.push('`helmet.referrerPolicy.policy` has an empty string in it, which browsers skip over. Remove it.')

      const longestMaxAge = 36500 * 24 * 60 * 60 // 100 years in seconds
      for (const name of ['strictTransportSecurity', 'hsts']) {
        const maxAge = headers[name]?.maxAge
        if (Number.isFinite(maxAge) && maxAge > longestMaxAge) changes.push(`\`helmet.${name}.maxAge\` is longer than 100 years. Set it to ${longestMaxAge} or less.`)
      }

      for (const [name, values] of Object.entries(contentSecurityPolicy?.directives || {})) {
        if (typeof values === 'object' && !Array.isArray(values) && !isSet(values) && typeof values?.[Symbol.iterator] === 'function') changes.push(`\`helmet.contentSecurityPolicy.directives\` has a value for \`${name}\` that is not a string, an array, or a \`Set\`. Make it an array.`)
      }

      return changes.length && `Your \`helmet\` config has settings that helmet 9 no longer accepts. Your app will not start in production mode until you change them:\n${changes.map(change => `  ${change}`).join('\n')}`
    },

    // express
    () => supplied('expressVersion') !== undefined && 'The `expressVersion` param was removed. Express is now a peer dependency, so your app installs the version it wants directly. Run `npm install express@4` or `npm install express@5` and remove `expressVersion` from your Roosevelt config.',
    () => isMissing('express') && 'You need to add `express` to your dependencies. Express is now a peer dependency, so your app installs it directly rather than getting it through Roosevelt.',

    // a nodemon config that restarts the app whenever its static files change
    () => {
      if (!params.watchStatics?.enable) return
      const file = path.join(appDir, 'nodemon.json')
      const nodemon = manifest?.nodemonConfig || (fs.existsSync(file) && readJson(file))
      if (!nodemon) return

      // whether a list of paths has the statics folder in it, a folder that contains it, or something inside it
      const mentionsStatics = list => [].concat(list || []).some(entry => {
        const file = path.resolve(appDir, String(entry))
        return isInside(file, params.staticsRoot) || isInside(params.staticsRoot, file)
      })
      return (!nodemon.watch || mentionsStatics(nodemon.watch)) && !mentionsStatics(nodemon.ignore) && 'Roosevelt now rebuilds your static files itself as you edit them, but your nodemon config still watches your statics folder, so nodemon restarts your whole app instead and the rebuild never gets to happen. Add your statics folder to nodemon\'s `ignore` list and narrow its `ext` to the server-side files it still needs to watch, such as `"ext": "js json"`. Editing a stylesheet then recompiles just that stylesheet rather than restarting your app. Set `watchStatics.enable` to false if you would rather nodemon keep doing it.'
    },

    // csrf tokens
    () => {
      if (supplied('csrfProtection') === false || supplied('csrfProtection.requireTokens') !== undefined) return
      const usesTokens = [params.controllersPath, params.viewsPath, params.modelsPath].some(folder => walkFiles(folder).some(file => {
        const size = fs.statSync(file, { throwIfNoEntry: false })?.size
        return size < 1024 * 1024 && /csrftoken|_csrf/i.test(fs.readFileSync(file, 'utf8')) // a larger file is not code
      }))
      return usesTokens && 'Your app looks like it uses CSRF tokens, but Roosevelt no longer requires them by default. Set `csrfProtection.requireTokens` to `true` to keep requiring them, or remove the tokens from your app since they are no longer needed. Keep them if anything untrusted is hosted on a subdomain you share.'
    }
  ]

  for (const check of checks) {
    try {
      const message = check()
      if (message) logger.error(message)
    } catch (err) {
      logger.verbose(`A Roosevelt deprecation check could not run: ${err.message}`)
    }
  }
}
