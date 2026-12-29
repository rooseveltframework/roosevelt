# JS options

- `js` *[Object]*: How you want Roosevelt to handle module bundling your frontend JS:
  - `sourcePath` *[String]*: Subdirectory within `staticsRoot` where your JS files are located. By default this folder will not be made public, but is instead meant to store unbundled JS source files which will be bundled and written to the `public` folder when the app is started.
  - `bundler` *[Object]*: Which JS bundler (if any) to use.
    - `enable` *[Boolean]*: Whether or not to use a bundler.
    - `module` *[String]*: Node module name of the JS bundler you wish to use.
      - Currently [webpack](https://webpack.js.org/), [rspack](https://rspack.dev/), [esbuild](https://esbuild.github.io/), and [rollup](https://rollupjs.org/) are supported.
      - Your chosen JS bundler module must also be marked as a dependency in your app's `package.json`. Roosevelt does not install one for you, the same as with CSS preprocessors.
      - Rollup needs plugins to use packages from npm, so if you choose it, add `@rollup/plugin-commonjs` and `@rollup/plugin-node-resolve` to your dependencies too.
    - `options` *[Object]*: Options to send to the bundler for each of the `bundles` below that is a string, in whatever format that bundler expects.
  - `bundles`: *[Array of Strings or Objects]* Declare one or more JavaScript bundle files.
    - A string is the path to a file in your `sourcePath` to make a bundle from. Supply a `:` character after it to write the bundle somewhere else.
      - Example array member: `"main.js:main.min.js"` bundles `main.js` into `main.min.js`.
      - To bundle a file from a package, start the path with `node_modules/`.
      - Your JS can load modules from npm, from your `sourcePath`, from the `js` folder in your `buildFolder`, from your app directory, and from your controllers folder, e.g. `require('lib/dates')`.
    - An object is for a bundle that needs a config of its own:
      - `env`: *[String]* Bundle only in development or production mode.
        - Accepted values:
          - `"development"`: Development mode.
          - `"production"`: Production mode, including production-proxy mode.
          - If no value is set, it will bundle in both modes.
      - `config`: *[Object or String]* The config to send to your bundler, in whatever format that bundler expects. Can also be a path to a config file, either absolute or relative to the app directory. Editing the config file, or any file of your app's it requires such as a shared `webpack.common.js`, rebuilds the bundle. A webpack or rspack config can also be an array of configs, and the `output` of a rollup config can be an array of outputs.
  - `output` *[String]*: Subdirectory within `publicFolder` where bundles that are strings are written to.
  - `customBundlerFunction`: *[Function]* An async function to run instead of one of the bundlers above. Supply this if you want to use a bundler Roosevelt does not support natively.
    - Arguments provided:
      - `bundle`: The bundle from your `bundles`. One that is a string is given as an object with the full paths of its `source` and `output`.
      - `config`: The bundle's config, or `bundler.options` for a bundle that is a string.
      - `app`: The Roosevelt app.
    - Return an object with `outputs` and `sources` (arrays of file paths it wrote and read) and Roosevelt will skip the bundle on the next start when none of those files changed. Return nothing and it will bundle every time.
  - `verbose` *[String]*: Enable verbose error handling.
    - Accepted values:
      - `true`: Will print verbose logs to the console.
      - `"file"`: Will print verbose logs to the console and write the error, with its stack trace and any errors the bundler reported, to `jsBundlerError.txt` in the app directory for debugging.

Default when an app is created manually: *[Object]*

```javascript
{
  sourcePath: 'js',
  bundler: {
    enable: false,
    module: 'webpack',
    options: {}
  },
  bundles: [],
  output: 'js',
  customBundlerFunction: null,
  verbose: false
}
```

Will be set to the following in apps generated with the app generator:

```javascript
{
  bundler: {
    enable: true,
    module: 'esbuild'
  },
  bundles: [
    'main.js'
  ]
}
```

Example with more than one bundle: *[Object]*

```javascript
{
  bundler: {
    enable: true,
    module: 'esbuild',
    options: {
      target: ['chrome99', 'firefox97', 'safari15.4'] // the oldest browsers the js has to work in
    }
  },
  bundles: [
    'main.js:main.min.js', // for every page
    'admin.js:admin.min.js', // for admin pages
    'node_modules/prismjs/prism.js:prism.min.js' // for pages with code on them
  ]
}
```

Giving part of your site a bundle of its own, such as its admin pages, means the rest of the site does not have to load it. The last one is a script that is ready to use as it comes from its package, so nothing has to be copied out of `node_modules`.

Example with a config of its own: *[Object]*

```javascript
{
  bundler: {
    enable: true,
    module: 'webpack'
  },
  bundles: [
    {
      config: {
        entry: {
          main: ref(params => `${params.js.sourcePath}/main.js`),
          admin: ref(params => `${params.js.sourcePath}/admin.js`)
        },
        output: {
          path: ref(params => params.js.output),
          filename: '[name].min.js'
        },
        optimization: {
          splitChunks: { chunks: 'all' } // puts what both of them use in a file of its own
        }
      }
    }
  ]
}
```

Such a config is sent to the bundler as it is, so it has to say where everything is. [`ref`](./CONFIGURATION.md#referring-to-other-params-in-your-params) is how one param refers to another.

If you're using webpack or rspack, Roosevelt will also postprocess your config to do the following things:

- If your config does not set `mode`, then Roosevelt will set `mode` to `development` if Roosevelt is in development mode.
- If your config does not set `devtool`, then Roosevelt will set `devtool` to `source-map` if Roosevelt is in development mode.
- If Roosevelt's `prodSourceMaps` feature is enabled, then Roosevelt will set `devtool` to `source-map` if Roosevelt is in production mode.

If you're using esbuild or rollup, Roosevelt will enable source maps in development mode, and enable them in production mode when `prodSourceMaps` is set. It will also switch esbuild's minifier on outside of development mode. Set any of those yourself in your config and Roosevelt will leave your choice alone.

### Which bundlers minify your production build

Minifying is the bundler's job rather than Roosevelt's, and the four supported bundlers do not all handle it the same way:

- **webpack** and **rspack** minify in production without being asked. Roosevelt only sets their `mode` to `development` when your app is in development mode, so in production they fall back to their own default of `production`, which turns their built-in minifier on. You do not need a minifier plugin, and you do not need `terser-webpack-plugin`.
- **esbuild** minifies because Roosevelt switches its `minify` option on outside development mode.
- **rollup** does not minify at all unless you add a plugin, because it has no minifier of its own. Without one your production bundle ships as written. Add [@rollup/plugin-terser](https://www.npmjs.com/package/@rollup/plugin-terser) to your bundle's `plugins` if you want it minified.

In every case, setting the option yourself leaves your choice alone.

## Shipping frontend JS without a bundler

Bundling is off by default, so an app that writes plain JS and loads it with `<script>` tags does not need to switch anything off. It only needs its JS to reach the public folder, which either `symlinks` or `copy` will do:

```javascript
{
  symlinks: ['js', 'images', 'fonts']
}
```

A file at `statics/js/main.js` is then served at `/js/main.js`. Your images and fonts are [linked by default](./CONFIG-STATIC-FILES.md), but only if you do not set `symlinks` yourself, so list them too if you have them. Use `copy` instead of `symlinks` if you would rather have real files:

```javascript
{
  copy: ['js']
}
```

Note that Roosevelt does not minify JS on its own. Minifying JS is the bundler's job, so an app with no bundler ships its JS as written. The `minify` param has nothing to do with JS: it covers HTML, and CSS when a preprocessor is enabled.

