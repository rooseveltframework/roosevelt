# App behavior options


- `bodyParser` *[Object]*: Parameters to supply to the [body-parser](https://github.com/expressjs/body-parser) module which handles POST requests.
  - `urlEncoded` *[Object]*: Parameters to supply to [body-parser.urlencoded](https://github.com/expressjs/body-parser#bodyparserurlencodedoptions).
  - `json` *[Object]*: Parameters to supply to [body-parser.json](https://github.com/expressjs/body-parser#bodyparserjsonoptions).

Default: *[Object]*

```javascript
{
  urlEncoded: {
    extended: true
  },
  json: {}
}
```

- `canonicalUrls` *[Boolean or Object]*: Give each page one address, and redirect the others to it. Express ignores capitals and a slash on the end of an address, so a route for `/about` also answers `/About` and `/about/`, and search engines treat each of those as a page of its own. Default: `true`.
  - A page's address is the way you write its route. If it should end with a slash, such as because the page has relative links in it, write the route with one, such as `/docs/`.
  - What a route's parameters and wildcards match is left as it is, so `/Profile/Jo` leads to `/profile/Jo`, not to `/profile/jo`.
  - This covers the routes in your controllers. Addresses that something else could answer are left alone, such as those of a folder or another Express app that you add with `app.use()`.
  - Set it to `false` if something else already decides how your addresses are written, such as a web server in front of your app that adds a slash to the end of each one. Otherwise the two could redirect to each other forever.
  - To configure it, supply an object:
    - `lowercase` *[Boolean]*: Do the same with what parameters and wildcards match: put it in lowercase, without a slash on the end. Use this if every page on your site has a lowercase address. Default: `false`.
    - `keepCapitals` *[Array of Strings]*: Addresses that `lowercase` leaves alone. Supports wildcard matching. Default: `[]`.

Example for a site with lowercase addresses, apart from the usernames in them: *[Object]*

```javascript
{
  canonicalUrls: {
    lowercase: true, // /Articles/My-Trip/ leads to /articles/my-trip
    keepCapitals: ['/profile/*'] // /Profile/Jo/ leads to /profile/Jo
  }
}
```

- `cleanText` *[Boolean]*: Clean up the text in each request before your app gets it. Default: `true`.
  - Line breaks in forms become `\n`. Browsers send each one as `\r\n`, which is two characters, so text that fits a textarea's `maxlength` could be too long by the time your app checks it.
    - This is not done to JSON, or on the routes in `csrfProtection.exemptions`, since other servers post to those, and some of them sign exactly what they send.
  - NUL characters (`\0`) are taken out of `req.body`, and an address with one in it gets a 400 error. Nobody types them, and some databases, such as PostgreSQL, fail on them.
  - This does not make text safe to put in HTML or in a database query, so you still have to escape it there.

- `csrfProtection` *[Boolean or Object]*: Whether to enable [Cross-Site Request Forgery](https://en.wikipedia.org/wiki/Cross-site_request_forgery) protection. Roosevelt asks the browser where each request came from and refuses any request that changes data unless the browser says it came from your own site, which browsers [report themselves](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site) and page scripts cannot forge. Default: `true`.
  - To disable the feature entirely, set it to false. To configure it, supply an object.
  - In the object:
    - `blockCrossSiteRequests` *[Boolean]*: Whether to ask the browser where each request came from and refuse any request that changes data unless the browser says it came from your own site. Default: `true`.
      - Requests that arrive without the browser saying where they came from are also refused. Anything that is not a browser, such as a mobile app or another server, does not send that information, so add those routes to `exemptions`.
      - Another subdomain of your site counts as another site, since someone else could be running it, and so does another port on the same host. If you expect requests from one, such as a form at `https://www.example.com` that submits to `https://example.com`, add it to `trustedOrigins`.
      - Setting this param to `false` leaves your app protected only by whatever `requireTokens` is set to.
    - `requireTokens` *[Boolean or String]*: Whether requests that change data must carry a CSRF token. Default: `false`.
      - `false`: no token is needed, which is fine for most apps. Note that `req.csrfToken()` is not available when set to `false`, since there are no tokens to generate.
      - `true`: always require a token, instead of asking the browser where the request came from. See the [coding apps](./CODING-APPS.md#example-post-route-with-csrf-tokens) section for examples.
      - `"whenHeaderMissing"`: require a token only from browsers too old to report where a request came from, since they are otherwise refused. A request the browser reports as coming from another site still needs a token, so cross-site requests stay protected even if `blockCrossSiteRequests` is set to `false`. `req.csrfToken()` is available on every request in this mode, so pages can hand out tokens to every browser. To let older browsers in without a token instead, add your own site to `trustedOrigins`.
    - `trustedOrigins` *[Array of Strings]*: Other sites you expect requests from, such as a payment provider posting back to your app, or another subdomain of your own site. Default: `[]`.
      - Example: `["https://accounts.someplace.somedomain"]`. Matched against the request's `Origin` header.
      - This only helps callers that send an `Origin` header, which means browsers. Use `exemptions` for anything else.
      - If the other site is also a Roosevelt app, set `helmet: { referrerPolicy: { policy: 'strict-origin-when-cross-origin' } }` in that one, since helmet's default has browsers send `null` in the `Origin` header when a form is submitted.
      - Add your own site as well to let in browsers too old to report where a request came from, such as Safari before 16.4, since they do send an `Origin` header. There is an example of this below.
    - `exemptions` *[Array of Strings]*: Routes to skip all of these checks on. Supports wildcard matching. Use this for routes called by anything that is not a browser, such as a mobile app or another server.
      - Matched against the request's path without its query string, so `'/webhook'` also exempts `/webhook?signature=abc`.
      - Use this for a login provider as well if its pages send `null` as their `Origin`, as some do, since `trustedOrigins` cannot tell those from anyone else's.

Example of exemptions list: *[Object]*

```javascript
{
  exemptions: [
    '/api/**', // used by the mobile app, which is not a browser
    '/webhooks/*', // posted to by other servers, such as a payment provider's
    '/login/callback' // posted to from the login provider's site
  ]
}
```

Example that lets older browsers submit forms: *[Object]*

```javascript
{
  csrfProtection: {
    // the site itself, for browsers that do not send Sec-Fetch-Site, such as Safari before 16.4
    trustedOrigins: [ref(params => process.env.SITE_URL || `https://localhost:${params.https.port}`)]
  },
  helmet: {
    referrerPolicy: { policy: 'same-origin' } // sends the origin with the site's forms, for trustedOrigins
  }
}
```

Here `SITE_URL` is an environment variable you set on the live server to your site's address, with no slash on the end, such as `https://example.com`. The `helmet` setting is needed because helmet's default has browsers send `null` in the `Origin` header when a form is submitted. [`ref`](./CONFIGURATION.md#referring-to-other-params-in-your-params) is how one param refers to another.

- `expressSession` *[Boolean or Object]*: Parameters to pass to the [express-session](https://github.com/expressjs/session) module. Default: `true`.

Default if `expressSession` is set to `true`: *[Object]*

```javascript
{
  secret, // an auto-generated secret, read from your secrets folder
  resave: false, // usually a bad idea to set to true
  saveUninitialized: false, // usually a bad idea to set to true
  cookie: {
    secure: 'auto', // marks the cookie HTTPS only on any request that reached your app over HTTPS, whether the app served it or a web server in front did
    sameSite: 'strict', // adds same site enforcement
    maxAge: 347126472000 // sets expiration very far in the future (~11 years) to basically never expire
  },
  store // the expressSessionStore.instance Roosevelt param
}
```

If you supply your own config, anything you leave out keeps its default. For example, this keeps users logged in until they close their browser, and changes nothing else:

```javascript
{
  cookie: {
    maxAge: null // null means until the browser is closed
  }
}
```

Setting `cookie.sameSite` to `"strict"` tells the browser not to send the session cookie along with any request that came from another site. A forged request from another site therefore arrives with nobody logged in, which is one of the protections that stops another site from making requests as your logged in users. It does not stop requests from another subdomain of your own site, because browsers send cookies along with those. `csrfProtection` does that.

One side effect of `"strict"` is that a user following a link to your app from somewhere else, such as an email or a chat message, arrives without their session on that first page load and appears logged out. Reloading the page or clicking any link within your app restores it, since those requests come from your own site.

If that matters for your app, set `cookie.sameSite` to `"lax"` instead. The browser will then send the session cookie when a user navigates to your app from elsewhere, while still withholding it from a form or script on another site that tries to change data:

```javascript
{
  cookie: {
    sameSite: 'lax' // lax so that following a link from an email, a cross-site request, sees the session
  }
}
```

Whichever you choose, `csrfProtection.blockCrossSiteRequests` still refuses requests that change data unless the browser says they came from your own site, so relaxing this setting does not give up your CSRF protection.

**Give users a new session when they log in.** This applies to any app with logins, whichever session store it uses. A visitor usually has a session before they log in, from browsing your site. If your app logs them in by adding who they are to that same session, anyone who already knew its ID now has a logged-in session as that user. Someone could have learned or set the ID beforehand, for example on a shared computer, or by planting a cookie from another subdomain of your site. This is called session fixation. To prevent it, call `req.session.regenerate()` when a user logs in, which replaces their session with a new one under a new ID, and put who they are in the new one:

```javascript
req.session.regenerate(err => {
  if (err) return next(err)
  req.session.userId = user.id
  req.session.save(err => err ? next(err) : res.redirect('/'))
})
```

- `expressSessionStore` *[Object]*: Define a custom session store to use with `express-session` instead of the default one provided by Roosevelt. Roosevelt's default store keeps sessions in a file on the server running the app, so you need this if you run your app on more than one server. See [storing sessions somewhere every server can reach](./DEPLOYMENT.md#store-sessions-somewhere-every-server-can-reach).
  - `filename` *[String]*: Name of the session file.
  - `instance`: *[Object]* A store instance. See [this list](https://expressjs.com/en/resources/middleware/session.html#compatible-session-stores) for compatible stores.
  - `preset` *[String]*: Available presets provided by Roosevelt. Only used if `instance` is not provided.
    - Available options:
      - `"default"`: Use Roosevelt's default session store, which keeps sessions in a SQLite file on the server the app runs on, named by `filename`. It began as a hard fork of [better-sqlite3-session-store](https://github.com/attestate/better-sqlite3-session-store), which is no longer maintained, and now shares its code with the `postgres`, `mysql`, and `mariadb` presets below, so each of them expires sessions the same way.
      - `"postgres"`: Keep sessions in PostgreSQL. They are kept in the database given as `presetOptions.client`, or in `app.get('db')` if you set one in the `onBeforeMiddleware` event. They are kept in a `sessions` table Roosevelt makes the first time it is used. The database can be anything with a `query(sql, params)` method, such as a [pg](https://node-postgres.com) `Pool`.
        
        - Example, with a pool of its own:
          ```javascript
          expressSessionStore: {
            preset: 'postgres',
            presetOptions: {
              client: new (require('pg').Pool)({ connectionString: process.env.DATABASE_URL }) // a pool does not connect until it is first used
            }
          }
          ```
        - Example, with your app's own database, set in `onBeforeMiddleware`, and closed in `onAppExit`:
          ```javascript
          expressSessionStore: { preset: 'postgres' },
          onBeforeMiddleware: async app => app.set('db', await connectToMyDatabase()),
          onAppExit: app => app.get('db').end()
          ```
      - `"mysql"`: Keep sessions in MySQL, the same way as the `postgres` preset. The database can be anything with a `query(sql, params)` method, such as a [mysql2](https://sidorares.github.io/node-mysql2/) pool or a [mariadb](https://github.com/mariadb-corporation/mariadb-connector-nodejs) pool, whichever way it hands back its results.
      - `"mariadb"`: The same as `"mysql"`, for MariaDB. It clears out expired sessions and ones past `maxInactivity` the same way as the default store.
      - `"express-session-default"`: Use `express-session`'s own default store, which keeps sessions in memory. Not recommended: every session is lost when the process restarts, so a deploy signs everyone out, and memory use grows without bound. `express-session` itself advises against it outside development.
  - `presetOptions`  *[Object]*: Options to pass to the preset session store if one is selected. Only used if `instance` is not provided.
    - `checkPeriod` *[Number]*: How often, in milliseconds, Roosevelt clears sessions that have gone past `maxInactivity` out of the session store.
    - `client` *[Object]*: For the `postgres`, `mysql`, and `mariadb` presets, the database to keep sessions in: anything with a `query(sql, params)` method, such as a connection pool from [pg](https://node-postgres.com), [mysql2](https://sidorares.github.io/node-mysql2/), or [mariadb](https://github.com/mariadb-corporation/mariadb-connector-nodejs). Without it, the preset uses `app.get('db')`, if your app sets it in its `onBeforeMiddleware` event.
    - `table` *[String]*: For the `postgres`, `mysql`, and `mariadb` presets, the table to keep sessions in. Default: `"sessions"`.
  - Either `instance` or `preset` must be set for this param to work properly.
  - `maxInactivity` *[Number]*: How long, in milliseconds, a session may go unused before Roosevelt deletes it from the session store. Default: `7889238000` (about 3 months). Applies to every preset except `"express-session-default"`, and not to an `instance` of your own.
    - This is separate from `expressSession.cookie.maxAge`, which decides how long a user stays logged in. Roosevelt sets that very far in the future by default so that active users are never logged out, which would otherwise mean abandoned sessions sat in the session store for just as long. `maxInactivity` lets you keep long-lived logins while still clearing out sessions nobody has come back to.
    - The clock resets every time a session is used, so a session belonging to an active user is never deleted no matter how old it is.
    - Sessions are swept on the interval set by `presetOptions.checkPeriod`. When a browser turns up with a cookie for a session that has since been deleted, Roosevelt clears that cookie so it does not linger until its own far off expiry.
    - If you prefer or your app depends on sessions pretty much never expiring, set this to `347126472000` (about 11 years) to match the `expressSession.cookie.maxAge` default.

Default: *[Object]*

```javascript
{
  filename: 'sessions.sqlite',
  instance: null,
  preset: 'default',
  presetOptions: {
    checkPeriod: 86400000 // one day
  },
  maxInactivity: 7889238000 // three months
}
```

- `formidable`: Parameters to pass to [formidable](https://github.com/felixge/node-formidable) using [formidable's API](https://github.com/felixge/node-formidable#api) for multipart form processing (file uploads). Access files uploaded in your controllers by examining the `req.files` object. Roosevelt will remove any files uploaded to the upload directory when the request ends automatically. To keep any, be sure to move them before the request ends.

Default: *[Object]*

```javascript
{
  multiples: true // enables multiple files to be uploaded simultaneously
}
```

To disable multipart forms entirely, set `formidable` to `false`.

- `helmet` *[Object]*: Parameters to pass to the [helmet](https://github.com/helmetjs/helmet) module. This module helps secure Express apps by setting HTTP response headers.
  - The default options are specified in the [helmet docs](https://helmetjs.github.io/), with the following exceptions that Roosevelt makes to the default `Content-Security-Policy` settings:
    - The `upgrade-insecure-requests` directive is only sent with pages requested over HTTPS. On a page requested over plain HTTP, it would have browsers load the page's CSS, JS, and images over HTTPS, which fails if your app does not serve HTTPS. This change prevents [this bug](https://github.com/rooseveltframework/roosevelt/issues/964).
    - The `script-src` directive has `cspNonce` added to it, instead of `'unsafe-inline'`. This allows only the inline scripts that carry the response's nonce, and stops a script someone manages to inject into one of your pages, such as through text a visitor typed. External scripts are unaffected: `'self'` still allows the files on your own site. To use a different policy, set `contentSecurityPolicy` yourself, as below.
    - The `form-action` directive has been removed. This makes it possible to submit forms to other domains, and to redirect to another domain after a form is submitted, such as to pay or to sign in.
    - Setting `contentSecurityPolicy` yourself reverses the changes to `script-src` and `form-action`. The change to `upgrade-insecure-requests` applies to your policy as well, unless you set that directive in it: `[]` sends it with every page, and `null` sends it with none.
    - Set `contentSecurityPolicy` to `true` to use helmet's own default policy, with none of these changes.
  - Helmet also sends a [`Strict-Transport-Security`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security) header, which tells browsers to only use HTTPS for your site and its subdomains for the next year. Roosevelt leaves it out on `localhost`, since it covers every port, so browsers would also use HTTPS for everything else you run on your own computer.
    - If one of your subdomains does not have HTTPS, leave them out: `strictTransportSecurity: { includeSubDomains: false }`
  - Helmet is not used in development mode.
  - To disable helmet entirely, set the param to `false`.

### The nonce

A [nonce](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP#nonces) is a code that Roosevelt makes up for each response: 16 random bytes, written as base64url. Roosevelt gives it to every template as `cspNonce`, and helmet calls the `cspNonce` function from `roosevelt/config` for each response to put `'nonce-<code>'` in the `Content-Security-Policy` header. A browser runs an inline script only when its `nonce` attribute matches the header, so a script that someone injects into a page, without knowing the code for that response, is refused. The code changes on every response, so a script copied from one page does not work on another.

To allow an inline script, add the nonce to it. Every template is given it as `cspNonce`, and controllers can get it from `res.locals.cspNonce`:

```html
<script nonce="{cspNonce}">
  document.documentElement.classList.add('js')
</script>
```

In Teddy 3, its `<inline>` tag can have one too, such as `<inline js="myScript" nonce="{cspNonce}"></inline>` for a script that is in the model. Inline styles can be allowed the same way, by adding `cspNonce` to `style-src`.

**Example: the layout of every generated app.** The app generator's layouts include an inline script that listens, before any CSS loads, for stylesheet files that fail to load, so that [check-if-css-is-disabled](https://rooseveltframework.org/docs/check-if-css-is-disabled) can tell when CSS is disabled or broken. It has to run even when CSS fails, so it cannot wait for a deferred external file. With the old `'unsafe-inline'` default it ran anyway; with a nonce it runs only because it carries one:

```html
<!--! this inline script makes it possible for check-if-CSS-is-disabled to listen for any CSS files that fail to load -->
<script nonce="{cspNonce}">window.addEventListener('error', (event) => { if (event.target?.matches?.('link[rel~=stylesheet i]:not([rel~=alternate i])')) { window.linkTagError = true } }, true)</script>
```

Generated apps do not set `helmet.contentSecurityPolicy`, so Roosevelt's default above applies. The one exception is an app with no view engine, whose homepage is sent as a file and so cannot carry a per-response nonce; those keep an explicit `'unsafe-inline'` policy. Static sites set no `helmet` at all, since whatever serves their built pages sets the headers.

- Helmet is not used in development mode, so start your app in production mode to try your policy out. The browser's console lists any script it refuses to run.
- Attributes that run code, such as `onclick`, cannot have a nonce, and helmet's default policy does not allow them. Use `addEventListener` in a script instead.
- Pages made by the static page generator are the same for everyone, so they cannot have a nonce. Put their scripts in files instead.
- Browsers can still reuse a page they already have. Roosevelt leaves the nonce out when it checks whether the page has changed.
- Do not let a proxy or a CDN keep copies of pages that have a nonce. Every visitor would get the same one, so someone could look it up and use it in a script of their own.

- `logging`: Parameters to pass to [roosevelt-logger](https://rooseveltframework.org/docs/roosevelt-logger). See [roosevelt-logger parameters documentation](https://rooseveltframework.org/docs/roosevelt-logger/latest/configuration.html) for configuration options.

Default: *[Object]*

```javascript
{
  quieterStartup: false,
  methods: {
    http: true,
    info: true,
    warn: true,
    error: true,
    verbose: false
  }
}
```

- `logging.quieterStartup` *[Boolean]*: Show notices that repeat on every start at most once a day instead of every time. Default: `false`.
  - Some notices simply restate how the app is configured, such as which folder is being hosted or that build artifacts are switched off. Nothing is wrong, so seeing them on every restart while developing gets noisy.
  - Only those repeating notices are held back. Anything reporting an actual problem, such as a missing favicon or a file that failed to compile, always prints.
  - Roosevelt remembers which notices it has shown in your system's temp directory, so restarting the app does not bring them all back. Rebooting, or waiting a day, does.
  - Can also be set with the `--quieter-startup` or `-q` command line flags, or the `QUIETER_STARTUP` environment variable.
- `makeBuildArtifacts` *[Boolean or String]*: When enabled Roosevelt will generate user-specified directories, CSS/JS bundles, etc.
  - Defaults to `false` for apps created manually.
  - Will be set to `true` in apps generated with the app generator.
  - Can also accept a value of `"staticsOnly"` which will allow Roosevelt to create static files but skip the creation of the MVC directories.
- `buildOnly` *[Boolean]*: When enabled `startServer` builds the app and stops there rather than listening for requests. Use it for a build step in CI or a deploy, which has to finish and exit rather than sit on a port. Default: `false`.
  - Set by the `--build` and `-b` command line flags, which also set `makeBuildArtifacts` to `"staticsOnly"`.
  - Calling `initServer` (`init`) instead of `startServer` has the same effect, and is the better fit when your build script drives Roosevelt directly rather than being handed command line flags.
- `incrementalBuilds` *[Boolean]*: When enabled Roosevelt will skip regenerating a static file if none of the source files it was built from have changed since the last build. This applies to files declared in the `copy` param too, which are left alone when neither the source nor the copy has changed. It also lets Roosevelt remove files it built or copied whose source has since been deleted, such as the page of a deleted page template; files Roosevelt did not write, or that were changed since, are never removed. Default: `true`.
  - Set to `false` to disable the feature and rebuild everything on every start. Deleting your `buildFolder` has the same one-time effect.
- `routePrefix` *[String]*: A prefix prepended to your application's routes. Applies to all routes and static files. Default: `null`.
  - Example: When set to `"foo"` a route bound to `/` will be instead be bound to `/foo/`.
  - This prefix is exposed via the `routePrefix` Express variable which should be used for resolving the absolute paths to statics programmatically.
    - Example: An image located at `/images/teddy.jpg` can be resolved in a prefix-agnostic way via `${app.get('routePrefix')}/images/teddy.jpg`.
- `sitemap` *[Object]*: Serve a [sitemap](https://www.sitemaps.org) that lists your site's pages for search engines, and a `robots.txt` that points them to it.
  - `enable` *[Boolean]*: Whether to serve the sitemap. Default: `false`.
  - `baseUrl` *[String]*: The address your site is served at, which the paths in the sitemap are added to, since a sitemap has to list full URLs. When it is not set, the address the sitemap was requested at is used. Default: `null`.
  - `path` *[String]*: Where the sitemap is served. Default: `"/sitemap.xml"`.
  - `staticPages` *[Boolean]*: List the pages built by the static page generator automatically, at the URLs it writes them to. Default: `true`.
  - `routesFile` *[String]*: The file that says which of your app's routes the sitemap will list. Generated automatically in development mode. Set any route you want exposed to true, and any you want kept out of both the sitemap and search results to false (see `noindexExcluded`). Review the contents to ensure nothing sensitive is exposed and commit this file to your repo. Default: `"sitemap-routes.json"`.
    - Example:
      ```json
      {
        "/": true,
        "/about": true,
        "/account": false,
        "/admin/**": false
      }
      ```
    - Keys can be patterns: `*` matches one part of a path and `**` matches any number of them, so `"/admin/**"` covers everything under `/admin`, while `"/admin/*"` would miss `/admin/users/new`.
  - `noindexExcluded` *[Boolean]*: Tell search engines not to list the pages at routes the routes file marks `false`, such as `/account` or `/admin/**`, by sending them with an `X-Robots-Tag: noindex` header, so that a route left out of the sitemap is also kept out of search results. A route marked `false` is always one someone decided on, since a route nobody has reviewed yet is `null`, and gets no header. If `canonicalUrls` is off, the header is also sent at the other addresses Express serves the same route at: with different capitalization, or with a slash on the end. To leave a route out of the sitemap without keeping it out of search results, set this to `false`. A controller can also send an `X-Robots-Tag` header of its own, which replaces this one. Default: `true`.
  - `urls` *[Function]*: A function that returns more URLs to list, for pages your app makes itself that `routesFile` cannot cover, such as the pages behind a route with parameters, built from a database. Default: `null`.
    - Example: `urls: async app => (await getArticles()).map(article => ({ loc: article.route, lastmod: article.updated }))`
    - Each URL can be a path or a full URL, or an object with a `loc` and a `lastmod`. Give a `lastmod` only when you know when the page last changed, since search engines stop trusting one that is always the time the sitemap was made. An object can also have a `changefreq` and a `priority`, but Google ignores both, so there is little point.
    - Code that is not in your config file, such as a controller, can add URLs the same way with the `sitemap` Express variable.
  - `exclude` *[Array of Strings]*: Paths to leave out of the sitemap wherever they come from, which may use wildcards, such as `["/drafts/*"]`. The routes file already decides for your routes, so this is for static pages and for URLs from `urls` and `add()`. Default: `[]`.
  - `cacheSeconds` *[Number]*: How long to keep the sitemap before making it again. Call `app.get('sitemap').refresh()` to make it again sooner, such as after adding a page. Default: `null`, which is an hour in production mode and every request in development mode.
  - `robotsTxt` *[Boolean or String]*: Serve a `robots.txt` that points to the sitemap. When `true`, it allows everything. When a path to a file, relative to your app's folder, such as `"mvc/views/robots.txt"`, it is that file, with the line pointing to the sitemap added unless the file has it already. It is read on every request, so edits to it show up right away. An app with a `robots.txt` route or public file of its own keeps it, and can add the line pointing to the sitemap with `app.get('sitemap').robotsLine()`. Apps made with the app generator have such a route in `mvc/controllers/robots.txt.js`, so delete that file to have Roosevelt serve your `robots.txt` instead. Default: `true`.
  - `file` *[Boolean]*: Also write the sitemap, and the `robots.txt` above, into the public folder when the app builds, for a static site whose web server serves its files without Roosevelt. The `robots.txt` is written again on later builds, so edits to the file `robotsTxt` names reach it, unless it has been edited in the public folder since, or the app put one of its own there, which is left as it is. Default: `false`.
  - A sitemap only helps when the pages it lists agree with it: each should load without a redirect, not ask to be kept out of search results, and not name another page as its canonical URL.
    - A page's canonical URL is the one address search engines should list it at. The same page can often be reached at more than one address, such as with a query string or without one, or over `http` or `https`, and search engines treat each address as a page of its own unless the page says which one it is. It says so with a `<link rel="canonical" href="https://example.com/page">` tag in its `<head>`, and search engines then list that address, and count links to the others as links to it. A sitemap that lists a different address than the one a page names as canonical is contradicting it, and search engines may ignore the sitemap's URL.
  - The `sitemap` Express variable has two methods to keep the pages and the sitemap agreeing:
    - `app.get('sitemap').canonical(req, loc)` makes a page's canonical URL for the `<link rel="canonical">` tag. It is written the way the page's route is, whichever address the request was made to.
    - `app.get('sitemap').verify(options)` can be used to verify the sitemap is well-formed in automated tests. It requests every URL the sitemap lists and resolves to `{ checked, problems }`, where each problem is a `{ loc, problem }` for a URL that does not load, redirects, says not to list it, or names another page as canonical. `options.origin` is where to request them from instead of the address they are listed at, such as `"http://localhost:8080"`. `options.request` is a function of your own for making each request, which is given the URL and returns `{ status, headers, body }`. `options.rejectUnauthorized` can be set to `false` to accept a certificate made for testing. `options.concurrency` is how many requests to make at once, which is 10 by default.

Example for a site with articles in a database: *[Object]*

```javascript
{
  sitemap: {
    enable: true, // served at /sitemap.xml. sitemap-routes.json says which of the app's routes it lists
    // the live site's address. anywhere else, the sitemap uses the address it was requested at
    baseUrl: process.env.SITE_URL || null,
    robotsTxt: 'mvc/views/robots.txt' // served at /robots.txt with the line pointing to the sitemap added
  }
}
```

Here `SITE_URL` is an environment variable you set on the live server, such as to `https://example.com`. Other params can use the address too, such as `trustedOrigins: [ref(params => params.sitemap.baseUrl)]` in `csrfProtection`. [`ref`](./CONFIGURATION.md#referring-to-other-params-in-your-params) is how one param refers to another.

The controller for the articles can then add them to the sitemap, and give each one its canonical URL:

```javascript
// articles.js
const getArticles = require('models/getArticles')

module.exports = (router, app) => {
  router.route('/articles/:slug').get(async (req, res, next) => {
    const article = (await getArticles()).find(article => article.slug === req.params.slug)
    if (!article) return next() // shows the 404 page
    res.render('article', {
      article,
      canonical: app.get('sitemap').canonical(req) // the address the sitemap lists this page at
    })
  })

  // list every article in the sitemap
  app.get('sitemap').add(async () => {
    const articles = await getArticles()
    return articles.map(article => ({ loc: `/articles/${article.slug}`, lastmod: article.updated }))
  })
}
```

The article's template puts that in its `<head>`:

```html
<link rel="canonical" href="{canonical}">
```

- `viewEngine` *[String]*: What templating engine to use, formatted as `"fileExtension: nodeModule"`.
  
  - Defaults to `"none"` for apps created manually.
  - Will be set to `"html: teddy"` in apps generated with the app generator.
  - Also by default when using the app generator, the [teddy](https://rooseveltframework.org/docs/teddy) module is marked as a dependency in `package.json`.
  - To use multiple templating systems, supply an array of engines to use in the same string format. Each engine you use must also be marked as a dependency in your app's `package.json`. Whichever engine you supply first with this parameter will be considered the default.
  - Express gives templates all of your app's settings in a variable named `settings`. Roosevelt cuts it down to the ones view engines use, which are `views`, `view engine`, `view cache`, and `view options`, so that a page cannot show your app's configuration by mistake. To let every template use another one, add it to `app.locals`, such as `app.locals.version = app.get('appVersion')`.

Example configuration using multiple templating systems: *[Object]*

```javascript
{
  viewEngine: [
    'html: teddy',
    'php: php',
    'ejs: ejs'
  ]
}
```
