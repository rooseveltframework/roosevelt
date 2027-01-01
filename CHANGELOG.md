## 0.36.1

- Added `htmlValidator.exceptions.routes` param, which lists routes to exclude from HTML validation.
- Fixed apps not starting when the `TRUST_PROXY` environment variable is `true` or `false`.
- Fixed crashes in development mode when a response is ended twice or an error is thrown after it is sent.
- Fixed crashes, lost sessions, and corrupted responses in development mode when an app adds middleware that wraps the response, such as `compression` or `express-session`.
- Fixed incorrect `Content-Length` headers in development mode on HTML responses with a `Transfer-Encoding` or `Trailer` header.
- Fixed repeated headers, such as `Set-Cookie`, being dropped in development mode when `res.writeHead` is called with an array of headers.
- Fixed HTML that is not UTF-8 being corrupted in development mode.
- Fixed requests to upgrade the connection, such as those from `curl --http2`, never getting a response in development mode, and crashing the app if the connection is reset.
- Fixed the HTML validator's error page not reloading in development mode once the page is fixed.
- Updated dependencies.

## 0.36.0

- Breaking: Changed the default `Content-Security-Policy` to allow inline scripts only when they carry the response's nonce (`cspNonce`), instead of `'unsafe-inline'`. To migrate, add `nonce="{cspNonce}"` to each inline script in your templates, as the app generator's layouts now do for the script that lets check-if-css-is-disabled listen for CSS files that fail to load. Apps that set `contentSecurityPolicy` themselves are unaffected.
- Added `TRUST_PROXY` as an environment variable for `trustProxy`, ahead of the config file, such as `TRUST_PROXY=loopback` for a test harness that sets visitor addresses with `X-Forwarded-For` from this machine.
- Updated dependencies.

## 0.35.4

- Added support for populating your `.env` if it is not set. It does so from a `.env.example` if the app has one.

## 0.35.3

- Breaking in development mode only: Raised the minimum Node.js version to 22.22.0 or 24.9.0, which `frontendReload` now needs.
- Added `envPrefixes` to `helperPrograms`, which lists the beginnings of your app's other environment variables to give each program along with the general ones, such as `["MP_"]`. Also added `require('roosevelt/helperEnvironment')`, which gives your own code the same environment for the programs you run as services of your own instead, taking the same prefixes and the environment to filter.
- Fixed pages not reloading when the static files are rebuilt in development.
- Updated dependencies.

## 0.35.2

- Breaking: Changed pages to have one address each. Express ignores capitals and a slash on the end of an address, so a route for `/about` also answered `/About` and `/about/`, which search engines treat as pages of their own. Those two now redirect to `/about`, the way the route is written. The new `canonicalUrls` param can turn this off, or do the same with the parts of an address that a route's parameters match. To migrate:
  - If a page's address should end with a slash, such as because the page has relative links in it, write its route with one.
  - If a program that does not follow redirects uses one of your addresses, such as a health check, have it use the address the way its route is written.
  - If something else adds a slash to the end of your addresses, such as a web server in front of your app, set `canonicalUrls` to `false`, or the two will redirect to each other forever.
- Breaking: Changed line breaks in the text from a form to be `\n`, the way a textarea's `maxlength` counts them. Browsers send `\r\n`. NUL characters, which some databases fail on, are now taken out of `req.body`, and an address with one in it gets a 400 error. The new `cleanText` param can turn all of this off. To migrate:
  - Change code that looks for `\r\n` in the text from a form to look for `\n`.
  - If another server posts forms to your app and signs what is in them, list the routes it uses in `csrfProtection.exemptions`, so that the text it signed stays as it is.
- Added `res.redirectLocal`, which works like `res.redirect`, but only leads to addresses on your own site. Use it for an address that comes from a request, such as the page to go back to after someone logs in.
- Fixed `app.get('sitemap').canonical()` naming the address a request was made to, such as `/About/`, rather than the page's own.
- Fixed the error pages for another Express app that is added to the router, such as with `router.use('/blog', blog)`. A page missing from one was a 500 error in Express 5, and stopped the whole app in Express 4.
- Updated dependencies.

## 0.35.1

- Fixed pages that use `cspNonce` being downloaded again on every visit. A browser that already has the page now keeps using it unless something other than the nonce has changed.
- Fixed the pages for requests that `csrfProtection` refuses, or whose body cannot be read, being sent without the security headers from `helmet`.

## 0.35.0

- Breaking: Changed the `settings` variable that Express gives templates to only have the settings that view engines use: `views`, `view engine`, `view cache`, and `view options`. It used to have all of them, including your app's configuration and anything you gave to `app.set()`, such as a database connection, which a page could show by mistake. In Teddy, a visitor could make one do so by typing a tag into text that the page shows without the `|p` flag. If your templates use another setting, add it to `app.locals`, such as `app.locals.version = app.get('appVersion')`, or set `app.locals.settings = app.settings` to have them all again.
- Breaking: Changed `csrfProtection` to refuse requests that change data when they come from another subdomain or port of your own site, since someone else could be running it. Roosevelt used to accept them. To migrate, add any you expect to `csrfProtection.trustedOrigins`, such as `https://www.example.com` if a form there submits to `https://example.com`. You no longer need to set `csrfProtection.requireTokens` to `true` to protect against untrusted subdomains.
- Breaking: Changed `expressSession` to keep the default of every setting your own config leaves out, like other params do. Setting only `cookie.sameSite`, for example, used to turn the rest off, so the cookie was no longer marked HTTPS only or kept once the browser closed, and every visitor was given a session. If your config leaves these out, set them to keep what you had:
  - `cookie.sameSite`, which is now `"strict"`. Set it to `"lax"` if users log in on another site that sends them back to yours, or they will arrive without their session.
  - `cookie.maxAge`, which is now about 11 years. Set it to `null` to end sessions when the browser is closed.
  - `resave` and `saveUninitialized`, which are now `false`.
- Changed Roosevelt to load the environment variables in your app's `.env` file, if it has one, before it reads your config. Variables that are already set are left as they are.
- Changed the default of `symlinks` from none to `['images', 'fonts']`, for apps that have those folders in their statics folder and do not put anything else in the same place. Set it to `[]` if you do not want them to be public.
- Changed `req.body` to be an empty object when a request has no body, as it is in Express 4. Express 5 leaves it `undefined`, so a route that looked for a field in a form that was submitted empty would fail with a 500 error.
- Changed `https.options` to use `cert.pem` and `key.pem` from the secrets folder unless your config says otherwise, so turning on HTTPS is all it takes to have it in development mode. An app that turns on HTTPS without a certificate in production mode now says so and does not start. It used to start a server that no browser could connect to.
- Changed `helmet` to not send the `Strict-Transport-Security` header on `localhost`, where it had browsers use HTTPS for every other app on your computer too.
- Changed the default error pages to say what the status of an error means when a route throws one with a `status` of 403 or 404.
- Added `require('roosevelt/logger')`, which gives any file your app's logger, including ones that are not given the app, such as models.
- Added `helperPrograms` param, which runs other programs while you work on your app, such as one that catches the mail it sends. They stop when your app does, even if it crashes.
- Added `errorPages.view` and `errorPages.model` params, which show Roosevelt's default error pages in a template of your own, so you no longer need a controller for each one to put them in your site's layout.
- Added `cspNonce` to `roosevelt/config`, which lets a content security policy allow the inline scripts in your own templates and no others. Add it to `script-src` in `helmet.contentSecurityPolicy`, and write `<script nonce="{cspNonce}">` in your templates. You no longer need to work out a hash for each script.
- Added support for strings in `js.bundles`, such as `'main.js:main.min.js'`, which work the same way as those in `css.allowlist`. Added `js.bundler.options` and `js.output` params to go with them.
- Added support for strings in `symlinks` and `copy`, such as `'images'` or `'node_modules/some-package/some-file.css:lib/some-file.css'`, which go from the statics folder or a package to the public folder.
- Fixed functions in `roosevelt.config.js`, such as `onServerInit`, not being able to require your app's files by name, such as `require('models/articles')`.
- Updated dependencies.

## 0.34.12

- Added "did you mean?" suggestions for misspelled params, modes, session store presets, JS bundlers, CSS preprocessors, and bundle `env` values.
- Fixed an app's original files being deleted when a folder was moved from `copy` to `symlinks`, or when a `copy` entry whose source is a symlink was removed.
- Fixed bundles with `env` set to `production` not being built in production-proxy mode.
- Fixed an unknown `expressSessionStore.preset` silently keeping sessions in memory.
- Fixed `startServer` serving an app that was still initializing when `initServer` was called without waiting for it.
- Fixed open requests sometimes being cut off during a graceful shutdown when HTTP and HTTPS are both enabled.
- Fixed a path in `.gitignore`, such as `docs/index.html`, applying to every file or folder with that name.
- Fixed static pages being deleted from the public folder when their view engine could not be loaded.
- Fixed pages that were added or edited while the app was running staying in the public folder after they were deleted.
- Fixed `ref` reading params before the mode, environment variables, and command line flags were applied to them.
- Fixed `PORT` and `NODE_PORT` overriding an HTTP port set with a renamed environment variable or a command line flag.
- Fixed `prodSourceMaps` having no effect on CSS when minification is enabled.
- Fixed CSS source maps not loading when `versionedPublic`, `routePrefix`, or an alternate destination in `css.allowlist` is set, and not being updated by edits that leave the CSS the same.
- Fixed Stylus source maps listing the full path of each imported file on Windows.
- Fixed Less stylesheets in subfolders not being able to import files beside them.
- Fixed Stylus stylesheets failing to build after a file they import was moved while the app was running.
- Fixed esbuild bundles that set `absWorkingDir` being built again on every start.
- Fixed `roosevelt-allowlist` comments in views only working when written as HTML comments.
- Fixed `html.models` entries for pages in subfolders not working on Windows.
- Fixed the sitemap failing when it has hundreds of thousands of URLs.
- Fixed public files being cached for a year when `versionedPublic` is enabled but the app has no version.
- Fixed the cookies of expired sessions not being cleared when `expressSession.cookie.domain` is set.
- Fixed catch-all routes being put out of order when an app has more than two.
- Fixed routes added after the controllers, such as in `onServerInit`, always being listed as GET.
- Fixed frontend reload answering each browser twice after the server was stopped and started again.
- Fixed `minifyHtmlAttributes` going by the mode of another app in the same process.
- Fixed PNG favicons being served as `image/x-icon`.
- Fixed `roosevelt-generate-*` commands ignoring misspelled flags.
- Fixed `roosevelt-migrate-config` saying there is nothing to migrate when a JSON config has a syntax error.
- Fixed errors that did not say why a JS bundler, CSS preprocessor, or view engine could not be loaded, why a views or controllers bundle could not be built, or what was thrown when it was not an `Error`.
- Fixed the first CSS error in a build being logged twice.
- Fixed an error on every start about files in `symlinks` that Windows links as hard links.
- Fixed Roosevelt's own logs being colored when `NO_COLOR` is set.
- Updated dependencies.

## 0.34.11

- Fixed apps that set their own `helmet.contentSecurityPolicy` still sending `upgrade-insecure-requests` with pages requested over plain HTTP, even though their policy does not mention it, which stops those pages from loading their CSS, JS, and images when the app has no HTTPS. As with the default policy, it is now only sent with pages requested over HTTPS. To decide it yourself, set the directive in your policy: `[]` sends it with every page, and `null` sends it with none.
- Fixed `roosevelt-migrate-config` turning a value that was only a template variable, such as `"${https.enable}"`, into a string, so that `false` became `'false'`, which counts as true. It now keeps the param's own type, as the old syntax did.
- Fixed CSS and JS that refer to `data-enhanced`, the attribute that marks a web component as progressively enhanced, not matching anything when `minifyHtmlAttributes` is on, because the attribute was renamed in them but not in the HTML. Its name is now kept everywhere.
- Updated the docs, `roosevelt-migrate-config`, and the deprecation checker to import `ref` on its own and write refs as `ref(params => ...)`. Apps that use `rooseveltConfig.ref` work as they are.
- Updated dependencies.

## 0.34.10

- Fixed `require('models/dataModel')` when the app is run with Bun.
- Fixed wildcard rules, such as those in CSRF `exemptions`, matching more in Bun than they do in Node.js: a rule starting with `!` matched every other route, and wildcards matched names starting with a dot and trailing slashes.
- Fixed views that are symlinks, or that are in a symlinked folder, being overwritten with their preprocessed versions, and not being found when the symlink is relative and `viewsPath` is not two folders deep.
- Fixed symlinked folders in the static pages and CSS folders being reported as files that could not be parsed, and symlinks that lead back to a folder they are in stopping apps from starting in Bun.
- Fixed `copy` entries that share a `dest` deleting each other's files.
- Fixed building a copy of an app deleting the original app's built files, which happened when the `.build` folder was copied too, and starting an app through a symlink to its folder deleting the files it had just built.
- Fixed the default `Content-Security-Policy` still including `upgrade-insecure-requests`, which stops pages served over plain HTTP from loading their CSS, JS, and images when the app has no HTTPS. It is now only sent with pages requested over HTTPS.
- Fixed views failing to render when `makeBuildArtifacts` is off and the app was never built, and old versions of them being rendered when they were edited since the last build.
- Fixed static pages not being rendered again when their data changed but none of their files did, such as when a model reads from a database, and when a file in `watchStatics.additionalPaths` or a module that a model requires was edited. Models that are functions now run on every build.
- Fixed `minifyHtmlAttributes` not minifying the attributes in static pages, so that they no longer matched the CSS and JS.
- Fixed `minifyHtmlAttributes` crashing apps that have no CSS or JS folder, not building the CSS and JS of apps that have no views, and still building CSS and JS files after they were deleted.
- Fixed multipart forms failing when a file input was left blank or a file was empty. Blank file inputs are left out of `req.files`, unless the app sets `formidable.allowEmptyFiles` to `true` itself.
- Fixed uploads that go over a formidable limit getting a 500 response instead of a 413, or in some cases no response at all.
- Fixed routes with an array or a regular expression as their path preventing other controllers and the 404 page from loading.
- Fixed HTTPS certs and keys that are symlinks, such as the ones certbot makes, being treated as empty.
- Fixed `startServer` appearing to work when called again after the app failed to initialize, but serving an app with missing routes and middleware. It now fails with the original error again.
- Fixed session cookies being cleared repeatedly when `expressSession.genid` makes IDs with a dot in them.
- Fixed apps with their own `expressSession.secret` failing to start when `secretsPath` is not writable. Roosevelt no longer generates a secret for them.
- Fixed a crash when Roosevelt is loaded with `import` and `appDir` is not set.
- Fixed rollup configs with more than one `output` failing to build.
- Fixed requests for paths starting with `//` getting a 500 response when the sitemap is enabled.
- Fixed `sitemap.noindexExcluded` not covering the other addresses Express serves a route at, such as `/draft/` and `/Draft` for `/draft`.
- Updated dependencies.

## 0.34.9

- Fixed `sitemap.file` writing `robots.txt` into the public folder only once, so that later edits to the file `sitemap.robotsTxt` names, or a new `sitemap.baseUrl`, never reached it. Roosevelt now remembers the `robots.txt` it wrote and writes it again while it is unedited; one the app put there itself, or one edited by hand since, is still left alone. A `robots.txt` written by an earlier version has no such record, so delete it once to have it written again.
- Updated dependencies.

## 0.34.8

- Breaking: Moved the debug markup shown on error pages in development mode from `app.get('debugMarkup')` to `res.locals.debugMarkup`.
- Breaking: Changed `html.minifier.exceptionRoutes` and `frontendReload.exceptionRoutes` entries to be wildcard patterns matched against the requested path, including `routePrefix` and without the query string, like other route lists. Before, `html.minifier.exceptionRoutes` honored only the last entry and treated each one as an unanchored regular expression.
- Breaking: Changed a relative `expressSessionStore.filename` to be resolved against the app's `appDir` instead of the directory the process was started from. An app that was started from somewhere other than its `appDir` will start a new session file, signing its users out once.
- Added `https.caPath` param to choose where the development authority that signs `autoCert` certificates lives, so one can be shared between apps. `npx roosevelt-generate-certs` reads it too.
- Fixed `htmlValidator.exceptions.requestHeader` by renaming it to `htmlValidator.exceptions.header`, which is the name the validator actually reads; the old name never took effect. The old name is still passed along for now, and the deprecation checker warns about it.
- Fixed the debug panel on development mode error pages showing everything the request and response objects reach, including the session store's database credentials, the HTTPS server's private key, the app's settings, and the request's cookies and authorization headers; it now shows only an allowlist of request, response, and error details.
- Fixed `res.locals.debugMarkup` being built for ordinary pages served by routes added after the controllers, such as frontend reload's and any added in `onServerInit`; it is now only built when an error page is shown.
- Fixed the debug panel and the default error pages going by `NODE_ENV` instead of the app's own mode, which another app started in the same process could change.
- Fixed `req.csrfToken()` throwing in routes when `csrfProtection.requireTokens` is `'whenHeaderMissing'` and the browser sends a `Sec-Fetch-Site` header.
- Fixed multipart forms always failing the CSRF token check because they were parsed after it, and because formidable hands back fields as arrays. They are now parsed after the cross-site check and before the token check, so a `_csrf` field works and refused cross-site uploads are never written to disk.
- Fixed multipart forms being ignored when their `Content-Type` header was not lowercase.
- Fixed cross-site POSTs getting through with no CSRF check when `requireTokens` is `'whenHeaderMissing'` and `blockCrossSiteRequests` is `false`.
- Fixed CSRF `exemptions` not matching requests whose URL has a query string, such as `POST /webhook?sig=1`.
- Fixed the postgres, mysql, and mariadb session stores failing every request until a restart when the database could not be reached at startup; they now try to create their table again on the next request.
- Fixed `startServer` never settling and leaving an unhandled rejection when `onServerStart` throws.
- Fixed an HTTPS cert that could not be read exiting the process with a success code, and other unusable HTTPS options logging an error and then crashing with an unrelated one; `initServer` and `startServer` now reject with a clear error.
- Fixed a shutdown that ran out its `shutdownTimeout` skipping the cleanup a graceful one does: closing the file watchers and the session store, and resetting `roosevelt:state`.
- Fixed calling `stopServer` again, or receiving another kill signal, during a shutdown starting a second shutdown instead of waiting on the one already under way.
- Fixed a graceful shutdown continuing to accept new connections until the last open one closed; it now stops listening right away and lets requests already in flight finish.
- Fixed frontend reload's injected script ignoring `routePrefix`, so it could not load on apps that set one.
- Fixed `watchStatics` skipping the page re-render when a file in the views folder or in `watchStatics.additionalPaths` was edited.
- Fixed `watchStatics` crashing the dev server when a file watcher reported an error, such as EPERM on Windows when a watched folder is deleted.
- Fixed the static page generator rejecting model files that export an object, json model files, and async model functions.
- Fixed the static page generator failing the build and leaving the process in the pages folder when a file vanished mid-build, such as an editor's temp file.
- Fixed an emptied stylesheet or static page keeping its old compiled output.
- Fixed a missing file in `css.allowlist` crashing the CSS build instead of reporting it by name.
- Fixed sass source map paths when the app path contains spaces or is on Windows, for `.sass` files, and a duplicate, wrong sourceMappingURL comment from less.
- Fixed the sitemap cache growing without limit when requests arrived with many different Host headers and no `sitemap.baseUrl` was set.
- Fixed `clientViews` and `clientControllers` allowlist comments being added into the allowlist param, which duplicated them across rebuilds, kept removed ones, and crashed when a bundle was given as a single glob string.
- Fixed pug templates being HTML-minified in client view bundles.
- Fixed client view names keeping their extension on Windows, and names that merely end in the view engine's letters (such as `.xhtml`) being truncated.
- Fixed `html.allowlist` and `html.blocklist` never matching nested pages on Windows.
- Fixed config file errors being silently ignored when the config required a package that is not installed.
- Fixed a relative `appDir` silently skipping the app's `package.json` and config file.
- Fixed the `PORT` env var being given to both servers when HTTPS and HTTP are both enabled, which made the app fail to start with `EADDRINUSE`.
- Fixed `PORT` and `NODE_PORT` not moving to the HTTP server when `DISABLE_HTTPS` or `SWAP_HTTPS_TO_HTTP` switched HTTPS off.
- Fixed the `QUIETER_STARTUP` env var overriding the `--quieter-startup` / `-q` flags, and added it to the documented env vars.
- Fixed the deprecation checker never warning about the old `--webpack`, `--wp` and `--w` flags.
- Fixed the generated TLS key, development authority key and session secret being readable by other users. They are now always written owner-only (0600).
- Fixed `npx roosevelt-generate-certs --secretsPath` only creating the development authority and never the certificate. The secret commands now also print what they did, and resolve a relative `--secretsPath` against the app directory.
- Fixed a certificate generated with `npx roosevelt-generate-certs --caPath` being replaced the next time the app started in development mode.
- Fixed loading Roosevelt running the `roosevelt.config.js` of whatever directory the process was started from.
- Fixed Roosevelt leaving copied files, static pages, compiled CSS, generated client models, and preprocessed views in place after their source was deleted; it now removes only files it wrote itself that are unchanged since it wrote them.
- Fixed the sitemap file writer leaving `sitemap-N.xml` parts behind when a later build needed fewer parts.
- Fixed `js.verbose: 'file'` writing `{}` (or crashing) instead of the error, and writing `jsBundlerError.txt` to the working directory instead of the app directory.
- Fixed the webpack/rspack bundler crashing on array configs and on configs without `output.path`, and an error thrown while reading the bundler's results escaping as an uncaught exception.
- Fixed bundles not rebuilding when a file required by the bundle's config file (such as `webpack.common.js`) was edited, and absolute config file paths being mangled.
- Fixed the incremental build cache key for JS bundles depending on the directory the process was started from.
- Fixed the error page always being titled "Internal Server Error" and calling the URL "temporarily unavailable" for errors with a 4xx status, such as a request body that was too large. It is now titled with the actual status, such as "413 Payload Too Large", and client errors are logged as a single warning line rather than a stack trace.
- Fixed the error handler trying to render an error page over a response whose headers were already sent, and using a status that was not a valid error status, such as `'abc'`.
- Fixed `localhostOnly` refusing connections from a web server proxying to 127.0.0.1 when `localhost` resolved to `::1`. The app now listens on 127.0.0.1.
- Fixed asynchronous work in `onAppExit` being cut off by the process exiting before it finished. The shutdown now waits for it, up to `shutdownTimeout`, and logs an `onAppExit` that fails instead of crashing.
- Fixed every server error after startup being logged as "Another process is using port …".
- Fixed the cookie that clears a stale session being marked Secure, so browsers ignored it, when `expressSession.cookie.secure` was `'auto'` and the request came over plain HTTP.
- Fixed a `secret` or `store` set in a custom `expressSession` config being silently replaced by the generated secret or the `expressSessionStore` preset.
- Fixed `Content-Length` being reported as 0 on HEAD requests in development mode.
- Fixed the SQLite database the default session store opens being left open after the app stopped, which kept the file locked on Windows; it is now closed when the app stops and opened again if the app is started again.
- Fixed the deprecation checker ignoring a whole block of the config file when the constructor set a different key in that block, such as `js: { verbose: true }`.
- Fixed the deprecation checker naming the wrong replacement command for an npm script that runs another `.js` file before Roosevelt's own script.
- Fixed the deprecation checker missing old `${...}` template syntax when a param held a live object that refers to itself, such as a session store instance, and flagging `${` inside `html.models`.
- Fixed the deprecation checker telling apps to add an `enable` param to `clientViews` when it was set with `rooseveltConfig.ref`.
- Fixed the deprecation checker looking for the old `csrfSecret.json` in `secrets/` instead of the app's `secretsPath`.
- Fixed the deprecation checker treating a folder such as `staticsOld` as the statics folder in nodemon config, and missing a nodemon config that watches the whole app directory.
- Fixed `roosevelt-migrate-config` writing a `roosevelt.config.js` that would not load when a string value contained a newline or other control character, or an invalid or wrong ref when a templated value contained a backtick, backslash or stray `${`.
- Fixed `roosevelt-migrate-config` writing a `roosevelt.config.js` beside an existing `rooseveltConfig.js`, which silently stopped the existing config from being read. It now refuses instead.
- Fixed the `html.minifier.options` docs listing a `removeComments: true` default that Roosevelt does not set.
- Fixed the debug markup writing the error message, the stack trace, and the route list into the page without escaping them, and writing the request's details into its inline script in a way that a `</script>` anywhere in them, such as in the URL, could end early.
- Fixed the default error pages writing the URL and the host they were requested at into the page without escaping them.
- Fixed the default error pages mangling debug markup that contained `$'`, `` $` ``, or `$&`, which a string replacement treats as special.
- Updated dependencies.

## 0.34.7

- Fixed `minifyHtmlAttributes` throwing away the markup `progressively-enhance-web-components` writes for web components.
- Fixed static pages failing to include a template from the app's views, such as `<include src="layouts/main">` in Teddy, when they were built before any request had been served.
- Updated dependencies.

## 0.34.6

- Fixed errors and crashes that could be caused by using Roosevelt from within Electron.
- Updated dependencies.

## 0.34.5

- Fixed static pages not being rebuilt when a view they include changed, such as a layout template.
- Updated dependencies.

## 0.34.4

- Added `postgres`, `mysql`, and `mariadb` presets to the `expressSessionStore` param, which keep sessions in that database, in one passed as `presetOptions.client`, such as a connection pool, or the app's own, set as `app.get('db')` in its `onBeforeMiddleware` event, so that an app can run on more than one server.
- Added a `Cache-Control: public, max-age=31536000, immutable` header to the files in the versioned public folder when Roosevelt serves the public folder itself outside development mode, since they change address with each version.
- Added an index on the expiry column of the default session store's table, which speeds up clearing out expired sessions. Session files made by earlier versions keep their sessions.
- Changed the warning that sessions are kept on one server to only show for the default session store.
- Fixed a `mode` param passed to Roosevelt's constructor being overridden by the `NODE_ENV` environment variable, including when Roosevelt had set `NODE_ENV` itself while starting another app earlier in the same process. The constructor's `mode` now takes precedence over `NODE_ENV`, which still takes precedence over a `mode` in the config file. The mode command line flags still take precedence over both.
- Updated dependencies.

## 0.34.3

- Added `app.get('sitemap').canonical(req, loc)`, which makes a page's canonical URL for the `<link rel="canonical">` tag.
- Added `app.get('sitemap').verify(options)`, which can be used to verify the sitemap is well-formed in automated tests.
- Added `sitemap.noindexExcluded` param, on by default, which ensures a `X-Robots-Tag: noindex` header is sent to routes marked `false` in the sitemap, so that they are kept out of search results as well as out of the public sitemap. Routes waiting for review, which are `null`, are unaffected.
- Updated dependencies.

## 0.34.2

- Added `sitemap` param, off by default.
- Fixed `stopServer` never resolving when a connection was still open as the app began shutting down, which was most noticeable on Windows.
- Fixed a shutdown that timed out starting over as the connections it forcibly closed finished closing, which closed the servers again and could call `process.exit` again.
- Fixed a statics rebuild the watcher had already scheduled still running after the app stopped. It could race whatever the process did next, such as another app starting, and leave the process in the wrong working directory.
- Updated dependencies.

## 0.34.1

- Fixed a bug that caused every option supplied in `css.compiler.options` to be silently ignored when using Sass. Roosevelt was reading `css.compiler.params`, which is not a param, so options such as `style` never reached the compiler. The other preprocessors were unaffected.
- Fixed the import paths supplied in `css.compiler.options` being replaced by the app's CSS folder, which is `loadPaths` for Sass and `paths` for Less and Stylus. The CSS folder is now added to them instead.
- Fixed Roosevelt loading its own copy of a package the app is supposed to supply, instead of the app's, whenever Roosevelt has a copy of its own. That covers Express, the view engine, the CSS preprocessor, and the JS bundler. An ordinary install was unaffected, but a Roosevelt linked to a clone, copied in by `devSync.js`, or installed by a package manager that keeps each package's dependencies apart, such as pnpm, would quietly run its development copies rather than the versions the app installed. They are now loaded from the app, with Roosevelt's own copy as the fallback.
- Fixed a failed render being sent to the visitor as JSON, stack trace included, instead of going to the app's error page, whenever HTML minification was enabled, which it is by default in production. A failed render with a callback also no longer tries to minify HTML that was never produced, and `res.render(view, callback)` with no options is now minified like any other render.
- Fixed `roosevelt-generate-certs` and `roosevelt-generate-session-secret` looking for the app four directories up from Roosevelt's own files when not given `--appDir`. They now use the directory the command was run from, the same as `roosevelt-migrate-config`.
- Updated dependencies.

## 0.34.0

- Breaking: Changed the default ports to 11637 for HTTP and 11437 for HTTPS, from 43763 and 43711. The old ones sat inside the range operating systems hand out for outbound connections, so any process on the machine could borrow one first and leave your app failing to start with a message about a port nothing appears to be listening on. Linux hands out 32768-60999 and macOS and Windows 49152-65535, so both new ports are below all of them. An app that names its ports is unaffected; one that relies on the defaults now serves on the new ones.
- Added support for the `PORT` environment variable, which is the name most hosting platforms and local HTTPS proxies set. It applies to the HTTPS port when HTTPS is enabled and to the HTTP port when it is not. `NODE_PORT`, `HTTP_PORT`, and `HTTPS_PORT` all outrank it, since `PORT` is a common enough name to already mean something else in an app's environment.
- Added support for signing development certificates with mkcert when it is installed. When mkcert is on your PATH, Roosevelt signs with it and the certificate is trusted by your operating system, Chrome, Firefox, and Safari; when it is not, Roosevelt signs with an authority of its own as before. An app already carrying a Roosevelt signed certificate moves onto mkcert on its next start, and Roosevelt says which authority signed whenever it writes one.
- Added a startup warning for when the certificate your app serves is signed by an authority this machine does not trust, which is the state that makes a browser complain about it. It names the commands to install mkcert for the platform you are on, says to run `mkcert -install`, and says to restart your browser and your app afterwards. Set `https.autoCertWarning` to `false` to suppress this warning or set `logging.quieterStartup` to hold the warning back to once a day rather than silencing it.
- Added `clientModels` param. When enabled, Roosevelt writes a frontend counterpart for each of your models, so an isomorphic controller can `require` the same model name on both sides without your app needing a hand-written frontend equivalent for every model. You can also specify the default behavior of frontend models as well, which will be shared across any frontend model you do not manually define.
- Altered `autoCert` to replace a certificate it signed once that certificate is within thirty days of expiring, or is signed by an authority that is no longer there. Certificates used to be generated only when absent, so one that expired left the app failing to start with nothing to explain why. A certificate you supply yourself is never touched, expired or not.
- Fixed the error shown when the HTTPS cert is missing telling you to run `npm run generate-secrets`, which is not a script generated apps have anymore. It now names `npx roosevelt-generate-certs`, which is the command that exists and the one the deprecation checker already pointed at.
- Fixed the development certificate `autoCert` generates being issued for `example.org` with no subject alternative name, which is the placeholder the library it uses fills in when it is not told what to issue for. Browsers stopped reading the common name for hostname matching years ago and go by the subject alternative name instead, so those certificates were refused for the wrong host whether or not they had been trusted, and no amount of adding them to a trust store would have helped. They are now issued for `localhost` with `localhost`, `*.localhost`, `127.0.0.1`, and `::1` named, along with the key usage and extended key usage extensions that supplying an extensions list had been replacing rather than adding to. Delete your existing `cert.pem` and `key.pem` to get a new one.
- Updated dependencies.

## 0.33.2

- Fixed the statics watcher rebuilding for files your app would not commit.
- Updated dependencies.

## 0.33.1

- Fixed the `--build` and `-b` command line flags starting a server instead of only running the build. Serving a static site was added in 0.33.0 by keying off `makeBuildArtifacts` being `staticsOnly`, which is also what `--build` sets, so the two behaviors could not be told apart and `--build` began serving the app it had just built.
- Added `buildOnly` param, which is what `--build` and `-b` set now. What gets built and whether the app then serves it are separate questions, so they are separate params. Calling `initServer` (`init`) rather than `startServer` does the same thing and is the better fit for a build script that drives Roosevelt directly.
- Updated dependencies.

## 0.33.0

- Breaking: Added `watchStatics` param, defaulted to true. In development mode Roosevelt now rebuilds your static files as you edit the files they are built from, then tells the browser to reload. To migrate:
  - If you use a process watcher, narrow it to your server-side files: add your statics folder to its ignore list and set its extensions to `js json`. Otherwise it restarts your whole app the moment a static file changes and wins the race, so the rebuild never gets to happen and you keep paying for a full restart.
  - If you use Teddy for templating, you need to upgrade to 1.2.0 for this feature to work.
  - Set `watchStatics.enable` to false to prefer the old behavior.
  - Added `onStaticsRebuilt` event, fired after a rebuild and before the browser reloads, for build work of your own that Roosevelt knows nothing about.
  - A rebuild renders only the static pages the files you edited affect. Editing a page renders that page, editing a page's model renders the page beside it, editing a template that is not a page of its own renders every page, and editing something no page is built from renders none. Mark the templates your pages include with a `roosevelt-blocklist` comment on their first line, which is also what keeps them from being served as pages.
  `onBeforeStatics` now also fires before each rebuild performed by the `watchStatics` feature.
- Altered `startServer` when `makeBuildArtifacts` is set to `staticsOnly` so that it will serve a static site the same as any other app.
- Fixed `onBeforeStatics` firing after the `copy` and `symlinks`.
- Fixed the static page generator only working with view engines that return their markup directly. It now renders through the Express engine contract, `engine(path, options, callback)`, so any engine Express itself would accept can build a page.
- Fixed a page's model being loaded once and then reused for the rest of the process, so an edited model had no effect on a later build.
- Fixed a JS bundler config supplied as a file path being loaded once and then reused, so an edited config had no effect on a later build.
- Updated dependencies.

## 0.32.0

- Breaking: Raised the minimum supported Node.js version to 22.20. A specific patch release is named because several of the Node.js APIs Roosevelt uses in place of third party packages were not marked stable until partway through the Node.js 22 line, so claiming support for anything earlier would mean claiming support for versions where those APIs are experimental or absent.
- Breaking: Made Express a peer dependency rather than something Roosevelt bundles. Your app will need to install Express itself, which lets you pick and upgrade the exact version you want without waiting on a Roosevelt release or reaching for npm overrides. Roosevelt supports Express 4 and Express 5, and its test suite runs against both. To migrate:
  - Add Express to your app's dependencies.
  - Remove the `expressVersion` param from your Roosevelt config if it is present.
- Breaking: Moved the Roosevelt config from JSON to JavaScript. Your config now lives in `rooseveltConfig.js` rather than `rooseveltConfig.json`, which means it can hold comments, real numbers and booleans instead of strings that get converted, and code, which matters because some config options might need to contain things JSON cannot express which before could only be done by overriding the config in your app in Roosevelt's constructor. To migrate, run `npx roosevelt-migrate-config` in your app directory, then delete the old file.
- Breaking: Disabled CSRF tokens by default. This was done because CSRF protection no longer requires tokens by default in most circumstances due to a new feature that has been added: Roosevelt now asks the browser where each request came from and refuses any request that changes data unless the browser says it came from your own site, which newer browsers report themselves and page scripts cannot forge.
  - To migrate to the new API: Either remove CSRF tokens from your app since they are no longer needed in most circumstances or if you want to keep sending CSRF tokens, set `csrfProtection.requireTokens` to `true` to keep them working.
  - When you might still need CSRF tokens: Keep `requireTokens` set to `true` if anything untrusted is hosted on a subdomain you share. That is the only way to stop an untrusted request coming from another subdomain of your own site, because browsers report those the same way they report your own pages.
  - Consider new exemptions: Requests that arrive without the browser saying where they came from are now refused. Anything that is not a browser, such as a mobile app or another server, does not send that information, so add those routes to `csrfProtection.exemptions`.
  - Set `csrfProtection.requireTokens` to `"whenHeaderMissing"` if you need to support browsers too old to report where a request came from, since they are otherwise refused.
  - Set `csrfProtection.trustedOrigins` to allow another site you expect requests from, such as a payment provider posting back to your app.
  - Asking the browser where each request came from is controlled by `csrfProtection.blockCrossSiteRequests`, which defaults to `true`. Set it to `false` to stop asking, which leaves your app protected only by whatever `requireTokens` is set to.
  - Added a warning at startup when a supplied `expressSession` config does not set `cookie.sameSite`, since that setting is one of the protections against another site making requests as your logged in users.
- Breaking: Reworked the JS bundler so it names the bundler you want the same way the CSS preprocessor names your preprocessor, and added native support for more of them. Roosevelt now drives [webpack](https://webpack.js.org/), [rspack](https://rspack.dev/), [esbuild](https://esbuild.github.io/), and [rollup](https://rollupjs.org/), and installs none of them: you add the one you want to your own dependencies, exactly as you already did for webpack and for CSS preprocessors. To migrate:
  - Replace `js.webpack` with `js.bundler`, which takes `enable` and `module`. For example `"bundler": { "enable": true, "module": "webpack" }`.
  - Move your bundles from `js.webpack.bundles` or `js.customBundler.bundles` up to `js.bundles`.
  - Replace `js.webpack.customBundlerFunction` or `js.customBundler.customBundlerFunction` with `js.customBundlerFunction`. There is now one place to supply your own bundler rather than two.
  - The `js.customBundler` param was removed. Choosing a bundler and supplying your own are no longer separate settings.
  - Your own bundler function can now return an object with `outputs` and `sources` listing the files it wrote and read. Do that and Roosevelt will skip the bundle on the next start when none of those files changed, which previously only worked with webpack.
- Breaking: Stopped shipping `terser-webpack-plugin`. If you want to use it, you will need to add it as a dependency if your app.
- Breaking: Upgraded `better-sqlite3` to 13.x. That release no longer ships prebuilt binaries, so it is compiled when you install it, which needs Python and a C++ compiler whatever you develop on. See getting started docs for info on how to install that on your system.
- Breaking: Removed `!` support from wildcard rules, such as the ones in `csrfProtection.exemptions` and `frontendReload.exceptionRoutes`. They no longer read a leading `!` as meaning "everything except this." A rule written that way now matches nothing instead of nearly everything, so any route that was being skipped because of one will start being checked again.
- Breaking: Fixed unused sessions piling up in the session store. This was accomplished by making sessions expire after 3 months of inactivity, which is now configurable via `expressSessionStore.maxInactivity`. This will probably be seen more as a bug fix than a breaking change for most apps, but if you prefer or your app depends on sessions pretty much never expiring, you may want to set `expressSessionStore.maxInactivity` to 11 years to restore the old behavior and to match the `expressSession.cookie.maxAge` default.
- Breaking: Removed `expressSessionStore.presetOptions.ttl` and `expressSessionStore.presetOptions.max`. Neither was ever read by the session store Roosevelt ships, so removing them changes no behavior; delete them from your config. Use `expressSessionStore.maxInactivity` to say how long an abandoned session is kept.
- Breaking: Changed the default CSS preprocessor from Less to Sass, so that enabling the preprocessor without naming one gives you the same preprocessor the app generator scaffolds. If your app enabled `css.compiler` without setting `css.compiler.module`, set it to `"less"` to keep what you had.
- Fixed `clientControllers.defaultBundle` defaulting to `views.js`, which is the same filename the views bundler defaults to, so an app that turned on `exposeAll` for both without naming its bundles had them written to the same file. It now defaults to `controllers.js`, as the documentation always said.
- Fixed params like `logging`, `formidable`, and `bodyParser.urlEncoded` losing their other defaults when an app supplied only part of one. Setting `logging.methods.info` to `false` used to leave `logging.methods.http` unset, which switched off HTTP logging for an app that never asked for that. Roosevelt now fills in whatever you left out, matching how params such as `css` and `http` already behaved, and options it knows nothing about are still passed through untouched.
- Added `trustProxy` param, which tells Roosevelt how many web servers sit in front of your app so it can work out who is really calling. It defaults to `"auto"`, which means Roosevelt picks: `1` in `production-proxy` mode, which is the mode that says a web server sits in front of your app, and `false` everywhere else. With it set, `req.ip` is the visitor rather than your own web server, and Roosevelt can tell that a visitor arrived over HTTPS even though the app itself was handed a plain HTTP request.
- Session cookies are now marked HTTPS only whenever the visitor is actually on HTTPS, worked out per request rather than decided once at startup. Previously it was decided solely by whether the app itself was serving HTTPS, so an app that let the web server in front handle the encryption for it left the cookie unmarked even though visitors reached it over HTTPS. Apps running HTTP everywhere, including behind a web server that does not serve HTTPS, keep working as before and now get a warning explaining the risk.
- Added command line tools that work in any app depending on Roosevelt, without needing a `scripts` entry in your `package.json`: `npx roosevelt-generate-certs`, `npx roosevelt-generate-secrets`, `npx roosevelt-generate-session-secret`, and `npx roosevelt-migrate-config`. You can delete the matching `scripts` entries from your app.
- Added `logging.quieterStartup` param which shows notices that repeat on every start at most once a day rather than every time, to cut down on console noise while developing. Off by default. Notices that report an actual problem always print. Can also be set with the `--quieter-startup` or `-q` command line flags or the `QUIETER_STARTUP` environment variable.
- Added feature to skip regenerating a static file when none of the source files it was built from have changed. To disable this, set  `incrementalBuilds` param. Set to `false` to rebuild everything on every start.
- Improved HTML validation of static pages. When a page fails validation, Roosevelt now lists each error along with the line and column it occurred on, instead of only reporting that the file failed and suggesting you upload it elsewhere.
- Fixed a bug that caused the `expired.clear` option of the SQLite session store to be ignored, making it impossible to switch off the clearing of expired sessions.
- Fixed a crash when bundling with newer versions of Webpack. Webpack stopped listing `terser-webpack-plugin` among its own dependencies, and Roosevelt was loading that plugin directly to configure minification. Roosevelt no longer loads it at all, because Webpack minifies in production on its own.
- Fixed a bug that caused Roosevelt to claim your file system does not support symlinks when it does. The check that tests whether symlinks can be made wrote to a fixed file name in the current working directory, so two apps started from the same directory would delete that file out from under each other and one of them would report the failure. The check now runs inside the app's own build folder, which also stops it leaving a `testIfSymlinksWork` file behind in your project.
- Fixed a bug that caused the JS bundler to report writing a file every time the app started, even when the bundler had left the file untouched.
- Fixed a bug that made it impossible to use your own JS bundler. Roosevelt took the Webpack path no matter how bundling was configured, so a bundler you supplied yourself never ran. Supplying your own now works, and is configured with `js.customBundlerFunction`.
- Fixed a bug that caused Roosevelt to crash rather than warn when the `html.folderPerPage` param was set to an improperly formatted string, or to a value that is neither a boolean nor a string. Such values now fall back to the default destination.
- Fixed the feature that lets you override Roosevelt's recognized command line flags, which had been non-functional for several releases.
- Fixed a bug that caused an environment variable that is present but empty to be sourced as an empty value instead of being treated as unset.
- Fixed a bug that caused an empty `NODE_PORT` environment variable to blank out the configured HTTP port.
- Fixed a bug that caused a memory leak when starting and stopping multiple Roosevelt apps from within a parent process.
- Fixed a bug that caused the test suite to leave build artifacts behind in the test directory.
- Fixed the default 404 page not being served on Express 4, because Roosevelt registered its catch-all route using the Express 5 spelling.
- Fixed the deprecation checker incorrectly running in production mode.
- Fixed the deprecation checker silently stopping at the first check that fails.
- Improved performance of test suite considerably.
- Expanded test coverage considerably.
- Updated dependencies.

## 0.31.8

- Simplified dependency tree.
- Updated dependencies.

## 0.31.7

- Added more helpful error when user starts app without valid HTTPS certs.
- Updated dependencies.

## 0.31.6

- Fixed hardcoded express 4 dependency mistakenly set to express 5.
- Updated dependencies.

## 0.31.5

- Added `SWAP_HTTPS_TO_HTTP` env var which switches from https to http.
- Added `DISABLE_HTTP` env var which disables http.
- Updated dependencies.

## 0.31.4

- Fixed a bug in the CSRF handler.
- Updated dependencies.

## 0.31.3

- Added warning to the debug markup on 403 "forbidden" POST error pages instructing the user to include the CSRF token in their request.
- Fixed a bug that could cause `undefined` to print on error pages in certain circumstances.
- Updated dependencies.

## 0.31.2

- Fixed bug that caused cookie parser to not load under certain circumstances.
- Updated dependencies.

## 0.31.1

- Changed `expressSession` default to `true` so that `csrfProtection`'s default being `true` will actually function.
- Updated dependencies.

## 0.31.0

- Breaking: `npm run generate-csrf-secret` script removed, as it is no longer necessary due to an internal switch of Roosevelt's CSRF dependency from `csrf-csrf` to `csrf-sync`. You should delete any `csrfSecret.json` files in your `secrets` directory after upgrading Roosevelt, as the file is no longer needed. You should also remove the `npm run generate-csrf-secret` from your package.json.
- Added `expressVersion` param which lets you decide which version of [Express](https://expressjs.com) to use. Choose between either `4` or `5`. This option exists because there are [significant differences](https://expressjs.com/en/guide/migrating-5.html) between Express 4 and Express 5. Default: `5`.
- Added glob pattern support to CSRF route exemption param.
- Removed `enableCLIFlags` param which has been obsolete for some time and didn't actually do anything.
- Changed the deprecation checker to only run in development mode and added a new param `deprecationChecks` that will let you disable it entirely.
- Updated dependencies.

## 0.30.7

- Added new `onBeforeControllers` event.
- Added new `html.folderPerPage` param.
- Made it easier to debug HTML validation errors on static sites.
- Fixed bugs associated with the `stopServer()` method.
- Fixed bugs associated with using a `roosevelt.config.json` file in your app.
- Fixed a bug that could cause middleware errors not to flow through the middleware stack correctly.
- Copyedited documentation significantly.
- Updated dependencies.

## 0.30.6

- Added `onBeforeStatics` event.
- Altered `makeBuildArtifacts` log to be a warning.
- Fixed writing JS file log to be properly classified as `info` instead of `log`.
- Fixed a bug that could cause the static site generator to not write new files even if the file has changed.
- Updated dependencies.

## 0.30.5

- Added error handling for if you supply Roosevelt constructor params to `initServer` or `startServer`.
- Fixed bugs that could cause `initServer`, `startServer`, and `stopServer` to not be properly awaitable.
- Fixed bug that would cause `undefined` to print on error pages in Roosevelt apps without a package.json version defined.
- Updated dependencies.

## 0.30.4

- Fixed bugs that prevented CSS source maps from working correctly.
- Updated dependencies.

## 0.30.3

- Fixed model overriding precedent in static site generator.

## 0.30.2

- Fixed a crash associated with the default catch-all route.

## 0.30.1

- Fixed a bug that caused two catch-all routes to appear in the router stack.
- Updated dependencies.

## 0.30.0

- Breaking: Upgraded to Express 5.x.
  - To migrate:
    - Most Roosevelt apps probably only need to change `*` routes to `*all`.
    - Apps that use more complex routing may need other changes.
    - Full list of considerations for migrating to Express 5: https://expressjs.com/en/guide/migrating-5.html
- Added `expressSessionStore` Express variable, which is the session store instance used by express-session module Roosevelt uses internally.
- Added support for catch-all `*` in static site generator model definitions.
- Updated dependencies.

## 0.29.5

- Added new `copy` param that will copy files from a source location to a destination location.
- Added new feature to integrated webpack bundler to disable LICENSE.txt generation by default. This can be overridden by supplying your own `optimization` param to your webpack config.
- Improved docs.
- Updated dependencies.

## 0.29.4

- Added first-line comment blocklist support to the static site generator.
- Added static site generator folder to the `require` module path.
- Added async/await support for static site models.
- Updated dependencies.

## 0.29.3

- Fixed a bug that could cause some routes not to load.
- Fixed a bug that could cause more than one `*` route to end up in the router stack.
- Updated dependencies.

## 0.29.2

- Fixed a bug that would cause `MAKE_BUILD_ARTIFACTS` to supersede the `--build` CLI flag.
- Fixed a bug that would cause an error to falsely print about not being able to create symlinks.
- Updated dependencies.

## 0.29.1

- Fixed bugs associated with `MAKE_BUILD_ARTIFACTS` sometimes not working properly.
- Updated dependencies.

## 0.29.0

- Breaking: Moved default output location for `clientControllers` and `clientViews` to the `.build` folder.
  - To migrate your app, you will likely need to change `js.webpack.bundles.config.resolve.modules` to replace any entry that has `"${publicFolder}/js"` with `"${buildFolder}/js"`.
- Breaking: Changed default of `preprocessedViewsPath` param from `".build/.preprocessed_views"` to `".build/preprocessed_views"` and changed default of `preprocessedStaticsPath` param from `".build/.preprocessed_statics"` to `".build/preprocessed_statics"`.
- Added `buildFolder` param to customize the name of the `.build` folder.
- Altered output of `controllersBundler` and `viewsBundler` feature to produce files that are easier to read.
- Updated dependencies.

## 0.28.1

- Fixed a bug where HTTPS certs wouldn't always automatically generate when they should.
- Updated various dependencies.

## 0.28.0

- Breaking: Removed config auditor feature.
- Added more checks to the deprecation checker.
- Updated dependencies.

## 0.27.0

- Breaking: Changed `http/s` param structure:
  - Changed `port` param to `http.port` and changed the default to `43763`.
  - Changed `https.port` param default to `43711`.
  - Removed `https.force` param. Non-secure `http` can now be disabled via `http.enable` being set to false.
  - Removed `authInfoPath`, `passphrase`, `caCert`, `requestCert`, and `rejectUnauthorized` params. Replaced them with `options` where you can pass any [native option](https://nodejs.org/api/tls.html#tlscreatesecurecontextoptions).
    - The `ca`, `cert`, `key`, and `pfx` params can take file paths relative to your `secretsDir` in addition to everything else natively supported (strings, buffers, and arrays of strings or buffers).
    - The file paths get resolved within arrays if you pass arrays to any of those as well.
  - These collective changes mean most Roosevelt apps will need to alter their Roosevelt configs from something that looks like:

    ```
    "port": 19679,
    "https": {
      "enable": true,
      "port": 19679,
      "force": true,
      "authInfoPath": {
        "authCertAndKey": {
          "cert": "cert.pem",
          "key": "key.pem"
        }
      }
    },
    ```
  - To be something like this instead:

    ```
    "http": {
      "enable": false
    },
    "https": {
      "enable": true,
      "port": 19679,
      "options": {
        "cert": "cert.pem",
        "key": "key.pem"
      }
    },
    ```
- Breaking: Changed behavior of `NODE_PORT` environment variable to now set `https` port when `https` is enabled and fall back to `http` if `https` is disabled.
- Breaking: Moved the versioning of webpack from Roosevelt itself to the app. You will need to declare webpack as a dependency in your app if you intend to use the JS bundler feature in Roosevelt.
- Breaking: Changed `js.webpack.bundles.env` param to require values `development` or `production` instead of `dev` or `prod`.
- Breaking: Changed `js.webpack.bundles.verbose` param to `js.verbose`.
- Breaking: Changed `--webpack`, `--wp`, and `--w` CLI flags to `--jsbundler`, `--jsb`, and `--j` respectively.
- Breaking: Changed default of `preprocessedViewsPath` param from `'mvc/.preprocessed_views'` to `'.build/.preprocessed_views'` and changed default of `preprocessedStaticsPath` param from `'.preprocessed_statics'` to `'.build/.preprocessed_statics'`. Collectively these changes mean most Roosevelt apps should remove `.preprocessed_views` and `.preprocessed_statics` from `.gitignore` and add `.build` instead.
- Added new param `js.customBundler` that will let you define a custom JS bundler.
- Added new param `js[bundler].customBundlerFunction` that will let you define custom behavior for default supported JS bundlers like Webpack.
- Updated dependencies.

## 0.26.1

- Added new Express variable `debugMarkup` that contains HTML you can add to your custom error pages if you define any that will print server errors if any exist, display the route list, add some inline JavaScript that will serialize the request's `err`, `req`, and `res` objects so you can interactively examine them in the browser's developer tools. Only available in development mode.
- Added the aforementioned debug markup to the default error pages in development mode as well.
- Added `routes` Express variable which will list all routes in the app.
- Added new recognized environment variable: `MAKE_BUILD_ARTIFACTS` will allow you to set Roosevelt's `makeBuildArtifacts` config.
- Added new param `minifyHtmlAttributes`: Settings to pass to [minify-html-attributes](https://github.com/rooseveltframework/minify-html-attributes).
  - Options:
    - `enable`: Whether or not to enable `minify-html-attributes`.
      - Default: *[Boolean]* `false`.
      - Available options:
        - `'production'`: Enable only in production mode.
        - `'development'`: Enable in all modes.
        - `true`: Will be taken to mean `'production'`.
    - `minifyHtmlAttributesParams`: Params to pass to [minify-html-attributes](https://github.com/rooseveltframework/minify-html-attributes).
      - Default: *[Object]* `{}`
  - Default: *[Object]*

    ```json
    {
      "enable": true,
      "minifyHtmlAttributesParams": {}
    }
    ```
  - Note: Roosevelt will always override 3 params from [minify-html-attributes](https://github.com/rooseveltframework/minify-html-attributes):
    - `htmlDir` will always be set to Roosevelt's `preprocessedViewsPath`.
    - `cssDir` will always be set to Roosevelt's `preprocessedStaticsPath`.
    - `jsDir` will always be set to Roosevelt's `preprocessedStaticsPath`.
- Added new param `preprocessedStaticsPath`: Relative path on filesystem to where your preprocessed static files will be written to. Preprocessed static files are view files that have been preprocessed by the [minify-html-attributes](https://github.com/rooseveltframework/minify-html-attributes) module, if you have `minifyHtmlAttributes` enabled.
  - Default: *[String]* `".preprocessed_statics"`.
  - This feature will only be active if `minifyHtmlAttributes` is enabled.
- Replaced `isomorphicControllers` param with `clientControllers` param and made it function similarly to `clientViews`.
- Fixed a bug with displaying app version on default error pages.
- Fixed a bug that could lead to a counter-intuitive error if your template rendered an empty response in dev mode.
- Updated various dependencies.

## 0.26.0

- Breaking: Added new param `preprocessedViewsPath`: Relative path on filesystem to where your preprocessed view files will be written to. Preprocessed view files are view files that have had their uses of web components progressively enhanced using the [progressively-enhance-web-components](https://github.com/rooseveltframework/progressively-enhance-web-components) module.
  - Default: *[String]* `"mvc/.preprocessed_views"`.
  - To disable this feature, set the value to `false`.
  - This is breaking because if you leave it enabled by default (recommended), you will need to add `.preprocessed_views` to your `.gitignore`.
- Breaking: Switched to external source maps for the CSS preprocessor. This necessitated changing the custom CSS preprocessor API to require returning an object instead of a string.
  - If you have written a custom CSS preprocessor, the new return value is:

    ```javascript
    return {
      css: 'write code to output css here',
      sourceMap: 'write code to output source map here (optional)'
    }
    ```
- Added new param `prodSourceMaps` to allow source maps to be generated in prod mode for both CSS and JS.
- Added IP address to the output when the server starts.
- Added new CLI script `secretsGenerator.js` that allows you to combine `certsGenerator.js`, `csrfSecretGenerator.js`, and `sessionSecretGenerator.js` into one command.
- Added feature to override `appDir` and `secretsPath` for the CLI scripts using `--appDir somewhere` and `--secretsPath somewhere` CLI flags.
- Added `exceptionRoutes` option to the `frontendReload` param.
- Added a check for broken symlinks in the public folder, which will be purged if any exist.
- Added support for placing your Roosevelt config in a `roosevelt.config.json` file in addition to the previous options.
- Added better error when attempting to start a Roosevelt app on a file system that does not support symlinks.
- Changed source maps from inline to external.
- Fixed a bug that caused the JS bundler to not log when it was writing JS files.
- Fixed a bug that caused a `statics/pages` directory being created when it isn't needed.
- Fixed a bug that could cause the public folder and statics folder to be created even when `makeBuildArtifacts` is disabled.
- Fixed a bug that caused the views bundler and isomorphic controllers finder to write a new views bundle to disk even when it wasn't needed.
- Fixed `frontendReload` not working in Firefox with the default HTTPS config.
- Updated various dependencies.

## 0.25.0

- Breaking: Supplying an `allowlist` to the views bundler will now implicitly disable `exposeAll`.
- Breaking: Renamed `secretsDir` param to `secretsPath`.
- Updated all file path express variables to include full absolute paths.
- Fixed various bugs in the views bundler feature.
- Fixed a rare bug where CSRF and session secrets could be written to the wrong directory.
- Fixed a bug where HTTPS certs could be automatically generated when they shouldn't be.
- Updated various dependencies.

## 0.24.0

- Breaking: Altered `startServer` and `initServer` methods to now be async. They now need to be awaited to avoid possible race conditions.
  - As a result, starting the app in a single line needs to be updated to `await (require('roosevelt').startServer())`.
  - Callback arguments have been removed from these methods as well.
- Breaking: Removed `app.get('routes')`, `onReqAfterRoute`, `onReqBeforeRoute`, `onReqStart`, and `onStaticAssetsGenerated`.
- Breaking: Renamed `app.httpServer` to `app.get('httpServer')` and `app.httpsServer` to `app.get('httpsServer')`.
- Breaking: Added `enable` param to `clientViews`. If your app uses the `clientViews` feature, you will need to add this param to continue using the feature.
- Added new method `onBeforeMiddleware`.
- Added `start` and `stop` method shorthands for `startServer` and `stopServer` respectively.
- Refactored various things under the hood to improve code quality, performance, and reduce unnecessary dependencies.
- Updated various dependencies.

## 0.23.2

- Removed `toobusy` feature since it is temperamental and the dependency is no longer maintained.
- Refactored internal `wildcardMatch` to use `minimatch` under the hood.
- Replaced `html-minifier` with `html-minifier-terser` since `html-minifier-terser` is better-maintained.
- Updated various dependencies.

## 0.23.1

- Added feature that scans the router stack to move the 404 route (the `*` route) to the end of the stack every time a new route is added, even if the route is added at runtime so that you can dynamically add routes while the app is running.
- Updated various dependencies.

## 0.23.0

- Removed `cores` feature since it is largely redundant now thanks to the widespread popularity of tools like pm2. Also removed various deprecated cluster module support as well.
- Updated various dependencies.

## 0.22.16

- Made it possible to disable `helmet` by setting the `helmet` param to false.
- Updated various dependencies.

## 0.22.15

- Added option to exempt certain routes from CSRF protection.
- Updated various dependencies.

## 0.22.14

- The JS bundler will now add `mode: "development"` and `devtool: "source-map"` automatically to your Webpack bundles in development mode.
- Updated various dependencies.

## 0.22.13

- Altered helmet's defaults again. The `form-action` directive has been set to `null`. This makes it possible to submit forms to other domains in production mode.

## 0.22.12

- Added `'unsafe-inline'` option to helmet's `Content-Security-Policy`'s `script-src` directive by default in Roosevelt. This will prevent inline scripts from being blocked in production mode.
- Updated various dependencies.

## 0.22.11

- Added `DISABLE_HTTPS` environment variable which when set to `true`, the HTTPS server will be disabled and the app will revert to HTTP regardless of what is set in the `rooseveltConfig`.
- Updated various dependencies.

## 0.22.10

- Enabled WAL in the SQLite instance used for session storage by default.
- Updated various dependencies.

## 0.22.9

- Fixed an issue with cert generation from CLI scripts properly this time.

## 0.22.8

- Fixed an issue with cert generation from CLI scripts.
- Updated various dependencies.

## 0.22.7

- Added a max age to the default express-session configuration.
- Fixed an issue with cert generation in production mode.
- Updated various dependencies.

## 0.22.6

- Fixed a bug that caused self-signed certs to get regenerated every time the app restarted.
- Updated various dependencies.

## 0.22.5

- Certs generator will now run in production mode as well if `https` is enabled and if the files do not already exist. This behavior can be suppressed by setting `https.autoCert` to `false`.
- Fixed bug that prevented the static site generator feature from working in dev mode when the HTML validator was enabled.
- Fixed README formatting typos.
- Updated various dependencies.

## 0.22.4

- Made it possible to set `expressSession` to `true` which will set a sane default config so you don't have to spell one out.

## 0.22.3

- Updated default session store to use SQLite instead of an in-memory database so that sessions are not invalidated when the server restarts.
- Updated various dependencies.

## 0.22.2

- Fixed a bug that caused self-signed certs to get regenerated every time the app restarted.
- Updated various dependencies.

## 0.22.1

- Exposed the `express-session` middleware for use in Roosevelt apps.
- Updated various dependencies.

## 0.22.0

- Breaking: Added a unified `secrets` directory for various app secrets such as HTTPS certs, session secret, CSRF secret, etc. The name of the directory is configurable, but when upgrading an app from the previous version, you may need to alter your rooseveltConfig to remove directories from your `cert` or `key` paths. You must now specify only a file name in those params.
- Added support for `express-session` for session support.
- Added CSRF protection.
- Improved dev sync script for developing Roosevelt significantly.
- Updated various dependencies.

## 0.21.16

- Fixed an issue that could cause the server to start before all the controller routes were loaded.
- Updated various dependencies.

## 0.21.15

- Updated various dependencies.

## 0.21.14

- Updated various dependencies.

## 0.21.13

- Certs will be auto-generated in dev mode now if they don't exist.
- Various dependencies updated.

## 0.21.12

- Fixed isomorphic controllers bundler webpack bug in Windows.
- Various dependencies updated.

## 0.21.11

- Added a new `--build` CLI flag that will instruct Roosevelt to just build the build artifacts but not start the server.
- Added new `onStaticAssetsGenerated` event that is fired when the server finishes init but before the server starts.
- Fixed an issue that would cause the server to start even when `makeBuildArtifacts` is set to `staticsOnly`. This has the side effect of causing `serverStart()` to revert to the behavior of `init()` if `makeBuildArtifacts` is set to `staticsOnly`.
- Fixed a bug that would cause roosevelt-router to produce a false negative when detecting teddy.
- Various dependencies updated.

## 0.21.10

- Added `--webpack=verbose` and `--wp=verbose-file` CLI flags to make it easier to see verbose webpack errors. Available shorthands: `--wp` and `-w`.
- Added detection of undefined template literal variables (e.g. via typo) in rooseveltConfig.
- Added more helpful error if starting an app with broken symlinks.
- Various dependencies updated.

## 0.21.9

- Fixed frontend reload when https is enabled with self-signed certs.
- Removed parent-require dependency.
- Added new `dev_sync.sh` to make writing code for Roosevelt easier. See instructions on how to use it in the README.
- Various dependencies updated.

## 0.21.8

- Added wildcard matching to views bundler feature.
- Fixed bug that could cause build artifact generation to crash starting the app.
- Various dependencies updated.

## 0.21.7

- Fixed CSS preprocessor breaking on Windows when using the default configuration in a newly generated app.
- Various dependencies updated.

## 0.21.6

- The `certs-generator` script's default name has been changed to `generate-certs`. The config auditor will now expect it to be named that.
- The `config-audit` script's default name has been changed to `audit-config`. The config auditor will now expect it to be named that.
- `allowlist` in CSS preprocessor now supports wildcard matching, e.g. `dir/*`.
- Various dependencies updated.

## 0.21.5

- `allowlist` and `blocklist` in static site generator feature now supports wildcard matching, e.g. `dir/*`.
- Various dependencies updated.

## 0.21.4

- Added `allowlist` and `blocklist` to the static site generator feature.
- Fixed bug with the static site generator feature that required absolute paths for including child templates in a main template.
- Various dependencies updated.

## 0.21.3

- When `versionedPublic` is true, Roosevelt will no longer deposit static HTML pages into the versioned directory.
- Various dependencies updated.

## 0.21.2

- Fixed bug where the config auditor would complain about the `makeBuildArtifacts` param being set to string.
- Static site generator will now run the HTML validator against rendered templates in dev mode only.
- Various dependencies updated.

## 0.21.1

- Static site generator can now be supplied models by file instead of by configuration. If model data is not supplied by configuration, Roosevelt will try to automatically load a model from a JS file with the same name alongside the template if it exists instead.
- Static site generator will now run the HTML validator against rendered templates.
- Bumped CI Node versions.

## 0.21.0

- Breaking: `htmlMinifier` param renamed and expanded to `html`. You will need to update your Roosevelt config.
  - Added feature `html.sourcePath`, `html.models`, and `html.output` which lets you generate static HTML pages from the your statics directory by compiling them with a view engine and depositing the output to the public folder at start time.
- Fixed issue with `symlinks` that would cause symlinking to a file rather than a directory to fail in Windows.
- Some error message copyediting.
- Some minor refactoring and documentation fixes.
- Various dependencies updated.

## 0.20.1

- `makeBuildArtifacts` will now accept a new value of `'staticsOnly'` which will allow Roosevelt to create static files but skip the creation of the MVC directories.
- `initServer` can now also be called as `init` instead.
- Various dependencies updated.

## 0.20.0

- Breaking: Renamed `generateFolderStructure` to `makeBuildArtifacts`.
- Various dependencies updated.
  - Breaking: Among them, `formidable` was updated which is a breaking change for any app that takes file uploads as [property names in req.files have been renamed](https://github.com/node-formidable/formidable/blob/master/CHANGELOG.md#200), most notably `file.path` is now `file.filepath` and `file.name` is now `file.originalname`.
- Removed `checkDependencies`.

## 0.19.14

- Fixed bug that required admin permissions to start an app in Windows.

## 0.19.13

- Added script to generate self-signed HTTPS certs:
  - `npm run certs-generator`: Generates self-signed HTTPS certs for your app.
    - Default shorthand:
      - `npm run c`
    - Script is short for: `node ./node_modules/roosevelt/lib/scripts/certsGenerator.js`
- Some refactoring.
- Various dependencies updated.

## 0.19.12

- Various dependencies updated.
  - Migrated colors to @colors/colors.

## 0.19.11

- Fixed bug that caused isoRequire to only work with absolute paths.
- Various dependencies updated.

## 0.19.10

- Added `roosevelt-router` feature to improve support for writing isomorphic code for SPAs.
- Added `isomorphicControllers` config option that will permit Roosevelt to make a list of all your controller files that can be used client-side as well so they can be auto-loaded client-side too.
- Altered `clientViews` such that the template list will lack file extensions if the file extension of the template matches the default view engine's file extension.
- Breaking: Default `clientViews` output bundle changed from bundle.js to views.js.
- Fixed confusing console warning.
- HTML validator frontend scripts moved to `<head>`.
- Various dependencies updated.

## 0.19.9

- Made Webpack errors less verbose.
- Various dependencies updated.

## 0.19.8

- Updated for support for Node 16.x. This required a migraiton from node-sass to dart-sass.
- Dropped official Node 15 support, though it will probably still work. Node 14 remains officially supported.
- Various dependencies updated.

## 0.19.7

- `clientViews` `allowlist` now allows directories.
- Default command line flags and environment variables recognized by Roosevelt can now be overridden via source-configs.
- Various dependencies updated.

## 0.19.6

- Added `onAppExit` event.
- Fixed bug with https feature.
- Various dependencies updated.

## 0.19.5

- Fix for Node 15 / npm 7 regression. Config auditor and deprecation checker will no longer run as postinstall scripts to compensate for INIT_CWD being removed from npm. These checks will be run exclusively on application first run instead (or any time the public folder is removed). (Closes https://github.com/rooseveltframework/roosevelt/issues/975)
- Dropped Node 12 support.
- Various dependencies updated.

## 0.19.4

- Fixed bug that caused Roosevelt to not listen to `NODE_ENV`.
- Moved symlink creation to a separate step and made happen earlier in the app initialization process to maek it easier to work with the various Roosevelt server starting events.
- Various dependencies bumped.

## 0.19.3

- Fixed bug which could cause CSS preprocessor to fail if there are subdirectories in your CSS folder.
- Various dependencies bumped.

## 0.19.2

- Breaking: `clientViews` no longer exports a function, instead exporting a JSON object.
- Breaking: `clientViews` will no longer minify templates by default.
- Fixed bug with `clientViews` `exposeAll` feature that would cause it to scoop up any system files that might be present in your views directories.
- Fixed bug with `clientViews` blocklist mistakenly defaulting to an object instead of an array which could cause crashes in some configurations.
- Fixed bug with CSS preprocessor that would cause it to scoop up any system files that might be present in your CSS directories.
- Various dependencies bumped.

## 0.19.1

- Added ability to configure helmet dependency.
- Fixed bug that caused frontend reload not to work.
- Fixed a bug in the Express `env` variable that would cause it to be incorrectly set at times.
- Updated some out of date into in the README.
- Removed some unnecessary code.
- Various dependencies bumped.

## 0.19.0

- Breaking: Production mode behavior [changed significantly](https://github.com/rooseveltframework/roosevelt/issues/934):
  - `localhostOnly` and `alwaysHostPublic` defaults were flipped to false and true respectively.
  - `alwaysHostPublic` was renamed to `hostPublic`.
  - The `--host-public` command line flag was removed, since it is no logner needed because `hostPublic` defaults to true now.
  - New command line flag added called `production-proxy` to let you opt-in to `localhostOnly` and `alwaysHostPublic` being set to true and false respectively as before.
- Various dependencies bumped.

## 0.18.3

- You can now [use PHP as your templating engine](https://github.com/rooseveltframework/node-php-runner) in a Roosevelt app or any other Express application. PHP should be faster than any JS-based templating engine for complex templates since its parser is written in C rather than JS.
- Breaking: blacklist/whitelist params throughout the API have been renamed to blocklist/allowlist.
- README was copyedited to improve the clarity of the default behaviors of some of the API, remove outdated information, and other small improvements.
- The host-public warning was made more prominent so that production mode default behavior regarding statics is less confusing to people.
- CI improvements.
  - Breaking: Roosevelt is no longer tested on Node 10.x. We didn't do anything to explicitly break older Node versions, but use at your own risk.
- Various dependencies bumped.

## 0.18.2

- Added [helmet](https://github.com/helmetjs/helmet) middleware to improve security by default.
- Replaced `body-parser` middleware with native Express integration.
- Various dependencies bumped.

## 0.18.1

- Changed `passphrase` option from `https.p12.passphrase` to `https.passphrase` so it can be used for certAndKey configurations as well.
- CI improvements.
- Various dependencies bumped.

## 0.18.0

- Replaced the vnu-jar based HTML validator with express-html-validator 🎉.
  - Roosevelt no longer does any background process management as a result.
- Moved all developer facing dependencies to optionalDependencies.
  - They can be omitted from installion when using `npm i --no-optional`.
- Refactored frontend reload implementation.
- check-dependencies now only runs in dev mode.
- API changes:
  - Removed `separateProcess` from `htmlValidator`.
  - Removed `port` from `htmlValidator`.
  - Removed `showWarnings` from `htmlValidator`.
  - Added `validatorConfig` to `htmlValidator` which respresents a set of rules for the validator to check for.
    - Rules can also be set in a `.htmlValidate.json` placed in the app root.
  - Removed `verbose` from `frontendReload`.
    - These logs are now controlled by the general verbose logging param.
  - Removed `ROOSEVELT_VALIDATOR` environment variable.
  - Removed `ROOSEVELT_AUTOKILLER` environment variable.
  - Removed `--attach-validator` and `-a` cli flags.
  - Removed `--background-validator` and `-b` cli flags.
  - Removed `--disable-validator-autokiller`, `--no-autokiller`, and `-n` cli flags.
  - Removed `--enable-validator-autokiller`, `--html-validator-autokiller`, and `-k` cli flags.
- Removed dependencies:
  - execa
  - fkill
  - html-validator
  - prismjs
  - ps-node
  - tamper
  - vnu-jar
- Various dependencies bumped.

## 0.17.1

- Fixed a CSS bug where CSS files were still not being written due to a file existence check.
- Fixed a CSS bug where empty CSS files were being written because their LESS equivalent would never generate CSS in that particular file.
- Various dependencies bumped.

## 0.17.0

- Breaking: Replaced `staticsSymlinksToPublic` with `symlinks`.
- Breaking: Replaced `routers` param with a simplified `routePrefix` param which defines a subfolder to mount the app to.
- Breaking: Renamed `multipart` param to `formidable`.
- Added ability to configure Roosevelt via a rooseveltConfig.json config file placed in app root instead of from a rooseveltConfig object in package.json.
- Added `router` Express variable that opens up access to internally used router instance.
- Added `routePrefix` Express variable that exposes currently used routePrefix or an empty string if not used.
- Fixed bug where changes to CSS files were not being written to the output directory.
- Refactored internal `fsr` module.
- Updated internal usage of formidable API.
- Internal changes to stabilize the automated tests.
- Various dependencies bumped.

## 0.16.2

- Added deprecation check for old compiler sub modules.
- Various dependencies bumped.

## 0.16.1

- Stopped the config auditor from complaining about obsolete scripts.
- Fixed cases where some CLI flags weren't being applied to config.
- Test fixes.
- Various dependencies bumped.

## 0.16.0

- Replaced browserify with webpack. **This has significant breaking API changes. You will need to totally rewrite your JS bundles from browserify bundles to webpack bundles to upgrade to this version of Roosevelt. It is also recommended that you remove all references to old build artifacts such as `.build` and `.bundled` in your application as well from package.json, .gitignore, etc.**
- Eliminated concept of separate JS compilers in favor of declaring this via your webpack config. Note: webpack defaults to minifying JS using terser.
- Eliminated concept of CSS preprocessor middleware modules in favor of built-in support for LESS, Sass, and Stylus. Other CSS preprocessors can be used as well with a bit of extra configuration.
- API changes:
  - Removed `symlinkToPublic`, `compiler`, `output`, `whitelist`, and `blacklist` params from `js`.
  - Replaced `js.bundles` with `js.webpack`.
  - Removed `css.symlinkToPublic`.
  - Replaced `css.compiler.params.cleanCSS` with `css.minifier`.
  - Added `css.compiler.enable`.
  - Replaced `css.compiler.nodeModule` with `css.compiler.module`.
  - Replaced `css.compiler.params` with `css.compiler.options`.
  - `css.output` is now relative to `publicFolder` instead of `staticsRoot`.
  - `clientViews.output` is now relative to `publicFolder` instead of `staticsRoot`.
  - Removed `cleanTimer` (Obsolete in absense of `.build`).
- App cleaner has been removed.
- `source-configs` integration is now more tightly knit.
- Config auditor no longer complains about missing params.
- Auditor now checks config params on a case-by-case basis.
- ES6 style variables can now be used in `rooseveltConfig` referencing other `rooseveltConfig` entries.
- Introduced views bundler: An API that allows you to expose view code to frontend JS for client-side templating.
- Added a button to the validation error page to display the page anyway and another button to disable the validator entirely until the server restarts.
- Fixed bug with frontend reload causing it to inject the script tag in the wrong location in some situations.
- Fixed bug where `router` would cause app routes to fail when no controller files exist.
- Fixed bug where auto build scanner would crash the app when `generateFolderStructure` is false.
- Fixed bug which resulted in a cryptic error if a Roosevelt app was moved to another directory.
- Fixed bug where symlink failed errors would appear when `generateFolderStructure` is false.
- Complete rewrite of HTML validator and related helper scripts.
- Refactored multipart middlware.
- Various dependencies bumped.
- CI improvements.
- Many rewritten tests.

## 0.15.1

- Fixed bug causing apps to crash in dev mode.
- Various dependencies bumped.

## 0.15.0

- Moved CSS minification from [roosevelt-less](https://github.com/rooseveltframework/roosevelt-less) to Roosevelt using `clean-css` as a direct dependency. The `clean-css` library had an update with breaking changes so the `rooseveltConfig` params in `advanced` and `aggressiveMerging` in `cleanCSS` are now outdated.
- New default script `npm run proddev`: Runs the app in production mode, but with the public folder hosted by the Roosevelt app. This is useful for doing development in production mode without having to stage a complex simulation of your production environment, which would likely include hosting static files via another web server better-suited to serving statics like Apache or nginx.
- Roosevelt now sources configs internally using [source-configs](https://github.com/rooseveltframework/source-configs).
- Validator will now be disabled if `HTTP_PROXY` or `HTTPS_PROXY` are set but localhost is not in `NO_PROXY`.
- Fixed a bug where not having `devDependencies` or `dependencies` objects in your app's package.json would throw errors when installing dependencies. Accordingly re-reverted most changes in 0.14.1 to fix buggy behavior with `devDependencies` in npm installs.
- The `check-dependencies` call will now only apply to production dependencies.
- Some internal refactoring to clean things up.
- Various dependencies bumped.

## 0.14.6

- Fixed a bug that caused `devDependencies` of Roosevelt to be removed if `npm i` was run more than once.
- Fixed a bug that caused the automated testing to break if your clone of Roosevelt was not named "roosevelt."
- Various dependencies bumped.

## 0.14.5

- `staticsSymlinksToPublic` will now create missing subdirectories necessary to create a symlink in a target location.
- Fixed a bug which caused Java hs_err_pid error logs to pile up in your app directory under certain conditions.
- Fixed a bug which caused frontend reload to not work on the various error pages.
- Added code comment above frontend reload script tag to explain that it is injected by Roosevelt.
- Did some copyediting on frontend reload logging.
- Various dependencies bumped.

## 0.14.4

- Added automatic browser reloading when your frontend code changes (via [reload](https://github.com/alallier/reload)).
- A console warning will now appear explaining why public static assets don't load in prod mode when alwaysHostPublic is set to false (the default).
- New Express variable added: `routes` containing a list of all routes loaded in the application.
- Various dependencies bumped.
- CI improvements.

## 0.14.3

- Restored move of several things to devDependencies to shrink production builds. Feature is now activated using `ROOSEVELT_DEPLOYMENT` environment variable. There are also new corresponding `npm run` commands `dev-install` and `dev-prune` to manage this. See README for more details.
- Copyediting on several logs to improve clarity.
- Various dependencies bumped.
- CI improvements.

## 0.14.2

- Reverted most changes in 0.14.1 to fix [#713](https://github.com/rooseveltframework/roosevelt/issues/713), but preserved modularization of htmlValidator.js so that if any devDependencies are missing, the app will not crash in production mode.
- Various dependencies bumped.

## 0.14.1

- Moved several things to devDependencies to shrink production builds.
- Various dependencies bumped.

## 0.14.0

- Replaced internal logger with [roosevelt-logger](https://github.com/rooseveltframework/roosevelt-logger). Note: this removes the `winston` Express variable that was previously provided, but it is still indirectly accessible by drilling down through the `logger` Express variable now. See [roosevelt-logger member variable documentation](https://github.com/rooseveltframework/roosevelt-logger#properties-of-roosevelt-logger-module).
- If custom routers are being used, the `res.redirect()` method will now prepend the prefix to redirects that are relative to the hostname. To override this setting pass `true` as the last argument.
- HTML validator `exceptions` param will now accept an array of values instead of just a single string value.
- Various dependencies bumped.
- CI improvements.

## 0.13.0

- Roosevelt will now warn you if your CSS/JS compile directory is getting stale and might need to be cleaned with `npm run clean`. A new `cleanTimer` param has been added to configure or disable this check.
- Added new param `routers` to add support for [Express Routers](https://expressjs.com/en/guide/routing.html#express-router).
- Added new feature to create custom CSS/JS preprocessors on the fly.
- Added environment variable to enable/disable the HTML validator autokiller.
- Added OpenJDK support to the Java HTML Validator.
- Various dependencies bumped.
- CI improvements.

## 0.12.2

- Introduced changelog.
- Autokiller now sends human-readable GET.
- Fixed bug which caused the config auditor to report false errors in the case of third party module params being set to configurations other than the default.
- Fixed bug related to HTTPS cert parsing.
- Disabled option in HTML minifier which removes HTML comments by default.
- Various dependencies bumped.
- CI improvements.

## 0.12.1 and below

[Here be dragons](https://en.wikipedia.org/wiki/Here_be_dragons)...
