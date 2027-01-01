# Development mode options

These features are only available in development mode.

- `watchStatics` *[Object]*: Settings for rebuilding your static files as you edit the files they are built from, then reloading the browser once that is done.
  - Options:
    - `enable` *[Boolean]*: Whether or not to enable this feature.
    - `additionalPaths` *[Array of Strings]*: Directories to watch on top of the ones Roosevelt already knows your static files are built from. Relative paths are resolved against your app directory. Use this when something outside your statics feeds into a page, such as a folder of content files.
    - `debounce` *[Number]*: How long in milliseconds to wait for a burst of file changes to finish arriving before rebuilding. Saving one file usually reports more than one change, so this stops a single save from starting several rebuilds.

  What gets watched is `staticsRoot` along with the source paths for your HTML, CSS, JS, and views. Your public folder and build folder are skipped, since Roosevelt writes to them itself and watching them would make a build trigger another build.

  Files your app would not commit are skipped too: Roosevelt's own list of things like `node_modules`, `.DS_Store`, and `Thumbs.db`, plus whatever your `.gitignore` names, apart from entries with wildcards. A path such as `docs/output` only covers that one folder, while a name such as `output` covers every file and folder called that. Naming a folder there skips everything inside it, which is worth doing for anything your own build steps generate inside your statics, since editing it would otherwise start another rebuild.

  Controllers and models are not watched. Changing those means restarting the process, which is what Node's built-in [`--watch`](https://nodejs.org/api/cli.html#--watch) mode is for, and Roosevelt cannot reload code it has already loaded. The app generator's development scripts run your app with `node --watch` for this reason. If you use a watcher that watches whole directories alongside this feature, it is worth narrowing it to your server-side files so that editing a stylesheet no longer restarts your whole app.

  Only the static files whose sources actually changed are rebuilt, unless `incrementalBuilds` is disabled. When the edited file is a page, or the model of one, only that page is rendered again. Editing a stylesheet, script, or image renders no pages, while editing anything in your views or in `additionalPaths`, such as a layout or a content file, or a file that the models of your pages require, renders every page, since Roosevelt cannot tell which pages use it. With `minifyHtmlAttributes` enabled in development mode, every page is rendered again whatever you edit.

  If watching a directory fails after it has started, for instance because the directory was deleted, Roosevelt logs a warning and keeps the app running; restart the app to watch it again.

Default: *[Object]*

```javascript
{
  enable: true,
  additionalPaths: [],
  debounce: 100
}
```

- `frontendReload` *[Object]*: Settings to use for the browser reload feature which automatically reloads your browser when your frontend code changes.
  - Options:
    - `enable` *[Boolean]*: Whether or not to enable this feature.
    - `exceptionRoutes` *[Array of Strings]*: List of routes to exclude from this feature. Each one is matched against the path the page was requested at, including the `routePrefix` if there is one and without the query string, and can use wildcards, e.g. `/admin/*`.
    - `expressBrowserReloadParams` *[Object]*: Params to pass to [express-browser-reload](https://rooseveltframework.org/docs/express-browser-reload). This feature will only be active on pages with a `<body>` tag.

Default: *[Object]*

```javascript
{
  enable: true,
  exceptionRoutes: [],
  expressBrowserReloadParams: {
    skipDeletingConnections: true
  }
}
```

- `helperPrograms` *[Array of Objects]*: Other programs to run while you work on your app, such as one that catches the mail it sends. Roosevelt starts them with your app, and stops them when your app stops, even if it crashes. Default: `[]`.
  - `command` *[String]*: The program to run. Either the name of one that is installed on your computer, or the path to one, relative to `cwd`.
  - `args` *[Array of Strings]*: What to give it on its command line. Default: `[]`.
  - `cwd` *[String]*: The folder to run it in, relative to your app directory. Default: your app directory.
  - `env` *[Object]*: Environment variables to give it. Default: `{}`.
    - Other than these, it only gets the ones that any program may need, such as `PATH` and `HOME`, because the rest of your app's can have secrets in them. To give it all of them, set `env` to `process.env`.
  - `envPrefixes` *[Array of Strings]*: The beginnings of your app's other environment variables to give it along with the general ones, such as `["MP_"]`, the settings Mailpit reads. Default: `[]`.
    - `require('roosevelt/helperEnvironment')` gives your own code this same environment, for a program you run as a service of its own instead of listing it here, as on a live server. It takes the prefixes, and the environment to filter, which defaults to your app's.
  - `name` *[String]*: What to call it in the logs. Default: its `command`.
  - `emoji` *[String]*: What to put in front of its lines in the logs, to tell them apart from other programs'. Default: `"🧰"`.
  - `url` *[String]*: An address to print when it starts, if it has a page you can open.
  - `logs` *[Boolean]*: Whether to print everything the program prints. Default: `false`. If the program stops by itself, Roosevelt says so and prints the last of it either way.
  - `neededFor` *[String]*: What your app needs it for, such as `"logging in"`, which is added to that message.
  - `modes` *[Array of Strings]*: Which modes to run it in. Default: `["development"]`. Add `"production"` to have it when you try your app out in production mode on your own computer too. On a live server, run the programs your app needs as services of their own instead.
  - They start after the `onServerInit` event and before `onServerStart`, so anything a program needs to have ready can be done in the first, and anything that needs the program can be done in the second. They stop after `onAppExit`.

Example: *[Array of Objects]*

```javascript
{
  helperPrograms: [
    {
      name: 'Mailpit', // shows the mail your app sends on a page of its own, instead of sending it
      emoji: '📬',
      command: 'mailpit',
      args: ['--smtp', '127.0.0.1:1025', '--listen', '127.0.0.1:8025'],
      url: 'http://localhost:8025',
      neededFor: 'reading the mail your app sends'
    },
    {
      name: 'Meilisearch',
      command: './meilisearch',
      cwd: 'search', // the folder the program is in
      env: { MEILI_MASTER_KEY: process.env.MEILI_MASTER_KEY },
      neededFor: 'searching'
    }
  ]
}
```

- `htmlValidator` *[Object]*: Parameters to send to [express-html-validator](https://rooseveltframework.org/docs/express-html-validator).
  - `enable` *[Boolean]*: Enables or disables the built-in HTML validator.
  - `exceptions` *[Object]*: A set of params that can be used to prevent validation in certain scenarios.
    - `routes` *[Array of Strings]*: List of routes to exclude from validation. Each one is matched against the route the way it is written in your app, e.g. `/users/:id`, including the `routePrefix` if there is one, and can use wildcards: `/admin/*` excludes the routes directly under `/admin`, and `/admin/**` excludes all the routes under it. Static pages are files rather than routes, so they cannot be excluded this way.
    - `header` *[String]*: A custom header that when set will disable the validator on a per request basis.
    - `modelValue` *[String]*: An entry in your data model passed along with a `res.render` that when set will disable validation on the rendered HTML.
  - `validatorConfig` *[Object]*: [html-validate configuration](https://html-validate.org/usage/#configuration) that determines what errors the validator looks for.
    - The full list of available validator rules can be found [here](https://html-validate.org/rules/).
    - This configuration can also be set by a `.htmlValidate.json` file placed in your app root directory.
  - You may also want to override the version of [html-validate](https://www.npmjs.com/package/html-validate) this module ships with by default, since that module has had a history of updating faster than this one does at times. To do so, set this in your app's `package.json`:

```json
"overrides": {
  "html-validate": "x.y.z"
}
```

Where `x.y.z` is your desired version. After doing so, delete your `node_modules` folder and `package-lock.json` then run `npm i` to install the override.

Default: *[Object]*

```javascript
{
  enable: true,
  exceptions: {
    routes: [],
    header: 'Partial',
    modelValue: '_disableValidator'
  },
  validatorConfig: {}
}
```

- `mode` *[String]*: Decides whether your app starts in production mode or development mode by default. Default: `production`.

- `deprecationChecks`: *[String]* or *[Boolean]*: Whether or not to run the deprecation checker in Roosevelt. The deprecation checker is a script that runs when your app starts to determine if you have code targeting an older version of Roosevelt that needs to be refactored. Default: `'development-mode'`, which runs the checks in development mode only. Set to `true` to run them in every mode, or `false` to disable them entirely.
  - Most checks read your Roosevelt config. A few also read your `package.json`, the configs of your JS bundler and nodemon, and your controllers, views, and models, looking for app code written against something that has since changed. Your `node_modules` and build output are never searched.
