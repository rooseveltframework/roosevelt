// the sitemap: a list of the site's pages for search engines, served as sitemap.xml, and the robots.txt that points them at it
//
// its urls come from four places, in this order:
//   - the pages roosevelt's static page generator builds, which it finds by itself
//   - the app's own routes that serve a page at a fixed path, such as /about, which it also finds by itself, but lists only once they are marked true in the routes file the app commits, so that nothing is published that nobody has looked at
//   - the `sitemap.urls` param, a function that returns more of them
//   - functions the app adds with `app.get('sitemap').add()`, from a controller or an event, for urls only the app knows, such as the pages behind a route with parameters in it, like /profile/:username
//
// each is either a path or url string, or an object with a `loc` and any of `lastmod`, `changefreq`, and `priority`. a path is made into a url with the `sitemap.baseUrl` param, or, when it is not set, with the address the request for the sitemap was made to
//
// the app stays in charge: a route or a file of its own at the sitemap's path, or at /robots.txt, is served instead of roosevelt's, and `app.get('sitemap')` gives it the parts to build its own from
//
// a sitemap is only useful when the pages it lists agree with it, so it also gives the app what it needs to keep them agreeing: canonical() makes a page's canonical url the same way the sitemap makes its urls, verify() requests every url it lists and reports the ones that load wrongly or say something else about themselves, and the routes the routes file marks false are sent with a header telling search engines not to list them
const crypto = require('crypto')
const fs = require('fs-extra')
const path = require('path')
const wildcardMatch = require('./tools/wildcardMatch')

// the hash of a text, for telling whether a file is still the one roosevelt wrote
function sha1 (text) {
  return crypto.createHash('sha1').update(text).digest('hex')
}

// the path a request is for, without its query string
//
// a path is put after the origin rather than resolved against it, because one that starts with two slashes would be taken to start with the name of a host
function requestPath (req) {
  return new URL(req.originalUrl.startsWith('/') ? `http://localhost${req.originalUrl}` : req.originalUrl, 'http://localhost').pathname
}

const maxUrlsPerFile = 50000 // what the sitemap protocol allows in one file

// how many base urls the sitemap keeps a generated copy for at once
//
// with no baseUrl param the base url comes from the request's host header, which whoever sends the request chooses, so a cache keyed by it with no limit would grow with every made up host it was sent. an app is reached at a handful of addresses at most, so a few is plenty, and past that the one made longest ago is dropped
const maxCachedBaseUrls = 10

module.exports = app => {
  const params = app.get('params').sitemap
  const sources = []
  const cache = new Map() // generated files by the base url they were made for: { files, made }

  // a page at a route the routes file marks false is sent with a header telling search engines not to list it, so that leaving a route out of the sitemap also keeps it out of search results. false is always a decision someone made, since a route nobody has reviewed yet is null, and gets no header. the noindexExcluded param turns this off. it is added here, as the sitemap is made, which is before the app's controllers, so that it sees every route, and so that a controller can still send a header of its own in its place
  if (params.enable && params.noindexExcluded) {
    let cached
    app.use((req, res, next) => {
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (app.get('env') === 'development' || !cached) cached = verdictsOnRequests(readVerdicts()) // read again on every request in development mode, where the file changes as routes are reviewed
        if (cached(requestPath(req)) === false) res.set('X-Robots-Tag', 'noindex')
      }
      next()
    })
  }

  // the address the sitemap is made for: the baseUrl param, or failing that, the request's own, or nothing when there is neither
  function baseUrl (req) {
    if (params.baseUrl) return params.baseUrl.replace(/\/+$/, '')
    if (req) return `${req.protocol}://${req.get('host')}`
    return null
  }

  function absolute (loc, base) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(loc)) return loc
    return base + (loc.startsWith('/') ? loc : `/${loc}`)
  }

  // the paths of the pages the static page generator builds, with the index page of each folder at the folder itself
  async function staticPages () {
    if (!params.staticPages) return []
    const prefix = app.get('routePrefix') || ''
    const pages = await require('./preprocessStaticPages').pages(app)
    return pages.map(page => {
      const relative = path.relative(app.get('publicFolder'), page.output).split(path.sep).join('/')
      const url = relative === 'index.html' ? '' : relative.endsWith('/index.html') ? relative.slice(0, -'index.html'.length) : relative
      return { loc: `${prefix}/${url}` }
    }).sort((a, b) => a.loc.localeCompare(b.loc)) // in one order wherever it is made, rather than the order the filesystem lists them in
  }

  // the paths of the app's routes that could serve a page: ones that answer a get request, at a path with nothing in it that varies, and that is not a file other than a web page, such as /robots.txt
  //
  // a route with parameters or wildcards in its path is left for the app to list with add(), since only the app knows the values that fill them in
  //
  // these are only candidates. which of them the sitemap lists is decided by the routes file, since roosevelt cannot tell a public page from one behind a login. see review()
  function discoveredRoutes () {
    const prefix = app.get('routePrefix') || ''
    const ownPaths = [params.path, '/robots.txt']
    const appRouter = require('./tools/expressVersion')(app.get('appDir')) >= 5 ? app.router : app._router // the routes an app adds with app.get() rather than with the router roosevelt gives its controllers
    const stacks = [[app.get('router')?.stack, prefix], [appRouter?.stack, '']]
    const found = []
    for (const [stack, mountedAt] of stacks) {
      for (const layer of stack || []) {
        const route = layer.route
        if (!route || !(route.methods.get || route.methods._all)) continue
        for (const routePath of [].concat(route.path)) {
          if (typeof routePath !== 'string' || /[:*?+(){}[\]]/.test(routePath)) continue // a pattern rather than one path
          if (ownPaths.includes(routePath)) continue
          const extension = path.posix.extname(routePath)
          if (extension && extension !== '.html') continue
          const listedAt = mountedAt + routePath
          if (!found.includes(listedAt)) found.push(listedAt)
        }
      }
    }
    return found
  }

  // the routes file, which the app commits, says for each route whether the sitemap lists it: true to list it, false to leave it out, and null while it waits for someone to decide. a key can also be a pattern, such as /admin/**, for every route under it at any depth, including ones added later. a single * stands for only one part of a path
  function routesFile () {
    return path.join(app.get('appDir'), params.routesFile)
  }

  function readVerdicts () {
    try {
      return JSON.parse(fs.readFileSync(routesFile(), 'utf8'))
    } catch (err) {
      if (err.code === 'ENOENT') return {}
      throw new Error(`${app.get('appName')} could not read ${params.routesFile}, which says which routes the sitemap lists: ${err.message}`)
    }
  }

  function isPattern (key) {
    return /[*?[\]{}]/.test(key)
  }

  // true, false, or null for a route the file mentions, whether by its path or by a pattern, and undefined for one it does not. its own entry decides over a pattern, and a pattern leaving it out decides over one listing it
  function verdict (verdicts, routePath) {
    if (Object.hasOwn(verdicts, routePath)) return verdicts[routePath]
    const matching = Object.keys(verdicts).filter(key => isPattern(key) && wildcardMatch(routePath, key)).map(key => verdicts[key])
    if (matching.includes(false)) return false
    if (matching.includes(true)) return true
    if (matching.includes(null)) return null
    return undefined
  }

  // a function that gives the verdict on whichever route a request's path leads to
  //
  // express serves a route at its path in any mix of capitals, and with a slash on the end of it, all of which are the same page, and a search engine that comes across one of those would list the page at it. so a path that has no entry of its own is looked up without regard to either. entries that only differ in that are usually one page written twice, so one that leaves it out decides over one that lists it
  function verdictsOnRequests (verdicts) {
    const simplify = routePath => routePath.toLowerCase().replace(/(?<=.)\/$/, '')
    const simplified = {}
    for (const [key, value] of Object.entries(verdicts)) if (simplified[simplify(key)] !== false) simplified[simplify(key)] = value
    return routePath => Object.hasOwn(verdicts, routePath) ? verdicts[routePath] : verdict(simplified, simplify(routePath))
  }

  // the routes the sitemap lists: the ones the routes file says true for, and none that are waiting for review or that it does not mention, so that a route nobody has looked at is left out rather than published
  function routes () {
    const verdicts = readVerdicts()
    return discoveredRoutes().filter(routePath => verdict(verdicts, routePath) === true).map(loc => ({ loc }))
  }

  // brings the routes file up to date with the app's routes, as the app starts, once they have all been added
  //
  // in development mode, a new route is added to it as null, which shows up in the app's next diff for someone to decide on, and the entry for a route that is gone is removed. patterns are left as they are. it is never written outside development mode, where the app runs whatever was committed
  //
  // a route waiting for review is warned about. it is left out of the sitemap until it is reviewed, so the worst a forgotten one does is go unlisted
  async function review () {
    if (!params.enable) return
    const logger = app.get('logger')
    const appName = app.get('appName')
    const discovered = discoveredRoutes()
    const verdicts = readVerdicts()

    if (app.get('env') === 'development' && app.get('params').makeBuildArtifacts) {
      const reviewed = {}
      const keys = [...Object.keys(verdicts).filter(key => isPattern(key) || discovered.includes(key)), ...discovered.filter(routePath => verdict(verdicts, routePath) === undefined)]
      for (const key of [...new Set(keys)].sort()) reviewed[key] = Object.hasOwn(verdicts, key) ? verdicts[key] : null
      if (JSON.stringify(reviewed) !== JSON.stringify(verdicts)) {
        const fsr = require('./tools/fsr')(app)
        fsr.writeFileSync(routesFile(), JSON.stringify(reviewed, null, 2) + '\n', ['📝', `${appName} updating ${routesFile()} with the routes the sitemap has to be told about`.green])
      }
    }

    const pending = discovered.filter(routePath => { const v = verdict(verdicts, routePath); return v !== true && v !== false })
    if (!pending.length) return
    const list = pending.join(', ')
    if (app.get('env') === 'development') logger.warn(`${appName} has ${pending.length} route${pending.length === 1 ? '' : 's'} waiting for you to decide whether the sitemap lists ${pending.length === 1 ? 'it' : 'them'}: ${list}. Set each one in ${params.routesFile} to true to list it, or to false to leave it out. Until you do, it is left out. The sitemap is public, so list only pages meant for anyone to find.`)
    else logger.warn(`${appName} is leaving ${pending.length} route${pending.length === 1 ? '' : 's'} out of the sitemap because ${params.routesFile} does not say whether to list ${pending.length === 1 ? 'it' : 'them'}: ${list}. Review them in development mode and commit the file.`)
  }

  // every url the sitemap lists, as objects with an absolute loc, in the order their sources gave them, once each and less any the exclude param leaves out
  async function entries (req) {
    const base = baseUrl(req)
    const found = [...await staticPages(), ...routes()]
    for (const source of [params.urls, ...sources].filter(source => typeof source === 'function')) {
      const urls = await source(app, req)
      if (Array.isArray(urls)) found.push(...urls)
    }
    const seen = new Set()
    const listed = []
    for (const entry of found) {
      const normalized = normalize(entry, base)
      if (!normalized || seen.has(normalized.loc)) continue
      if (params.exclude?.length && wildcardMatch(new URL(normalized.loc).pathname, params.exclude)) continue
      seen.add(normalized.loc)
      listed.push(normalized)
    }
    return listed
  }

  function normalize (entry, base) {
    const object = typeof entry === 'string' ? { loc: entry } : entry
    if (!object || typeof object.loc !== 'string' || !object.loc) return null
    const normalized = { loc: absolute(object.loc, base) }
    if (object.lastmod) {
      const date = object.lastmod instanceof Date ? object.lastmod : new Date(object.lastmod)
      if (!isNaN(date)) normalized.lastmod = date.toISOString()
    }
    if (object.changefreq) normalized.changefreq = object.changefreq
    if (object.priority !== undefined) normalized.priority = object.priority
    return normalized
  }

  // the path of each file after the first, when the urls do not fit in one: /sitemap.xml becomes an index of /sitemap-1.xml, /sitemap-2.xml, and so on
  function partPath (n) {
    const { dir, name, ext } = path.posix.parse(params.path)
    return path.posix.join(dir, `${name}-${n}${ext}`)
  }

  // the files the sitemap is made of, by path
  async function files (req) {
    const base = baseUrl(req)
    const cached = cache.get(base)
    const maxAge = params.cacheSeconds ?? (app.get('env') === 'development' ? 0 : 3600)
    if (cached && Date.now() - cached.made < maxAge * 1000) return cached.files

    const listed = await entries(req)
    const made = {}
    if (listed.length <= maxUrlsPerFile) made[params.path] = urlset(listed)
    else {
      const parts = []
      for (let i = 0; i < listed.length; i += maxUrlsPerFile) parts.push(listed.slice(i, i + maxUrlsPerFile))
      parts.forEach((part, i) => { made[partPath(i + 1)] = urlset(part) })
      made[params.path] = sitemapIndex(parts.map((part, i) => absolute(`${app.get('routePrefix') || ''}${partPath(i + 1)}`, base)))
    }
    cache.delete(base) // a map keeps the order entries were first added in, so this one moves to the end as the newest
    cache.set(base, { files: made, made: Date.now() })
    while (cache.size > maxCachedBaseUrls) cache.delete(cache.keys().next().value)
    return made
  }

  // the robots.txt served when the app has none of its own: the file named by the robotsTxt param, or failing that, one that lets everything be crawled, with the line pointing to the sitemap added to either
  async function robotsTxt (req) {
    let robots = 'User-agent: *\nDisallow:\n'
    if (typeof params.robotsTxt === 'string') robots = await fs.promises.readFile(path.join(app.get('appDir'), params.robotsTxt), 'utf8')
    const line = robotsLine(req)
    return robots.includes(line) ? robots : `${robots.trimEnd()}\n\n${line}\n`
  }

  // the line that points robots.txt at the sitemap, for an app that writes its own robots.txt
  function robotsLine (req) {
    return `Sitemap: ${absolute(`${app.get('routePrefix') || ''}${params.path}`, baseUrl(req))}`
  }

  // the routes that serve the sitemap and robots.txt. they are added after the app's controllers, so a route of the app's own at either path is served instead, and so is a file of the same name in the public folder
  function route (router) {
    if (!params.enable) return
    router.get(params.path, (req, res, next) => serve(req, res, next, params.path))
    router.get(partPath(':n'), (req, res, next) => serve(req, res, next, partPath(req.params.n)))
    if (params.robotsTxt) {
      router.get('/robots.txt', async (req, res, next) => {
        try {
          res.type('text/plain').send(await robotsTxt(req))
        } catch (err) {
          next(err)
        }
      })
    }
  }

  async function serve (req, res, next, file) {
    try {
      const made = await files(req)
      if (!made[file]) return next()
      res.type('application/xml').send(made[file])
    } catch (err) {
      next(err)
    }
  }

  // writes the sitemap, and robots.txt when the app has none of its own, into the public folder, for a site whose web server serves its files without roosevelt
  //
  // this needs the baseUrl param, since there is no request to take an address from
  async function write () {
    if (!params.enable || !params.file || !app.get('params').makeBuildArtifacts) return
    const logger = app.get('logger')
    const appName = app.get('appName')
    if (!params.baseUrl) {
      logger.warn(`${appName} did not write a sitemap file because the \`sitemap.baseUrl\` param is not set, and a sitemap has to list full urls.`)
      return
    }
    const fsr = require('./tools/fsr')(app)
    const publicFolder = app.get('publicFolder')
    const made = await files()
    for (const [file, xml] of Object.entries(made)) {
      const target = path.join(publicFolder, file)
      if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== xml) fsr.writeFileSync(target, xml, ['📝', `${appName} writing new sitemap file ${target}`.green])
    }

    // a part numbered past the ones written this time is left over from a build that listed more urls, and would go on being served, and found by anything that looks for them by number, so it is removed
    //
    // only files named the way the parts are, in the folder they are written to, are looked at
    const { dir, name, ext } = path.posix.parse(params.path)
    const partsFolder = path.join(publicFolder, dir)
    const partCount = Object.keys(made).length - 1 // every file apart from the sitemap itself is a part
    const partName = new RegExp(`^${escapeRegExp(name)}-([1-9][0-9]*)${escapeRegExp(ext)}$`)
    let existing = []
    try {
      existing = fs.readdirSync(partsFolder)
    } catch {
      // no folder means no parts left over in it
    }
    for (const file of existing) {
      const part = file.match(partName)
      if (!part || Number(part[1]) <= partCount) continue
      fs.rmSync(path.join(partsFolder, file), { force: true })
      logger.info('🗑️', `${appName} removing ${path.join(partsFolder, file)}, which is a sitemap part this build no longer has`.yellow)
    }
    // robots.txt is written when the app has none, and written again when the one there is the one roosevelt wrote last time, still as roosevelt left it, so that edits to the file the robotsTxt param names, or a new baseUrl, reach it. a robots.txt of the app's own, or one roosevelt wrote that has been edited since, is left alone
    //
    // the file itself can't say who wrote it, so what roosevelt wrote is remembered by its hash in the build folder
    const robots = path.join(publicFolder, 'robots.txt')
    if (params.robotsTxt) {
      const record = path.join(app.get('params').buildFolder, 'robotsTxt.sha1')
      let written = null
      try {
        written = fs.readFileSync(record, 'utf8').trim()
      } catch {
        // no record means roosevelt has not written the robots.txt that is there, if there is one
      }
      const existing = fs.existsSync(robots) ? fs.readFileSync(robots, 'utf8') : null
      if (existing === null || sha1(existing) === written) {
        const text = await robotsTxt()
        if (text !== existing) {
          fsr.writeFileSync(robots, text, ['📝', `${appName} writing new robots.txt file ${robots}`.green])
          fs.outputFileSync(record, sha1(text))
        }
      } else if (!existing.includes(robotsLine())) logger.warn(`${appName} left your robots.txt as it is, which does not point to the sitemap. Add this line to it: ${robotsLine()}`)
    }
  }

  // the canonical url of a page: the address search engines are told to list it at, made the same way as the urls the sitemap lists, so that the two agree. it is the page's own path, or the path or url given for a page that should be listed at another, such as one of the parts of something that also has a page of its own. a query string is left off, since the sitemap lists pages without one
  function canonical (req, loc) {
    const base = baseUrl(req)
    if (!base) return null
    return absolute(loc ?? requestPath(req), base)
  }

  // requests every url the sitemap lists and reports the ones that would mislead a search engine: any that do not load, that redirect, that say not to list them, or that name another page as canonical
  //
  // the urls are requested from options.origin, such as the address of a copy of the app running locally, in place of the address they are listed at, and each is requested with options.request when it is given, which is called with the url and returns { status, headers, body }. otherwise they are requested on connections of their own that close when they are answered, since connections left open keep the app from stopping. a server with a certificate of its own, such as one made for testing, needs options.rejectUnauthorized set to false
  //
  // returns { checked, problems }, where each problem is { loc, problem }
  async function verify (options = {}) {
    if (!params.baseUrl && !options.origin) throw new Error(`${app.get('appName')} cannot verify the sitemap without the \`sitemap.baseUrl\` param or an origin to request its urls from, since a sitemap has to list full urls.`)
    const listed = await entries(options.origin && !params.baseUrl ? requestFor(options.origin) : undefined) // listed at the origin when there is no baseUrl, the same as when the sitemap is requested there
    const request = options.request || (url => new Promise((resolve, reject) => {
      const client = url.startsWith('https:') ? require('https') : require('http')
      client.get(url, { agent: false, rejectUnauthorized: options.rejectUnauthorized ?? true }, response => {
        let body = ''
        response.on('data', chunk => { body += chunk })
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }))
      }).on('error', reject)
    }))
    const concurrency = options.concurrency || 10
    const problems = []
    const check = async entry => {
      const url = options.origin ? options.origin.replace(/\/+$/, '') + new URL(entry.loc).pathname + new URL(entry.loc).search : entry.loc
      let response
      try {
        response = await request(url)
      } catch (err) {
        return problems.push({ loc: entry.loc, problem: `could not be requested: ${err.message}` })
      }
      const headers = Object.fromEntries(Object.entries(response.headers || {}).map(([name, value]) => [name.toLowerCase(), value]))
      if (response.status >= 300 && response.status < 400) return problems.push({ loc: entry.loc, problem: `redirects to ${headers.location}` })
      if (response.status !== 200) return problems.push({ loc: entry.loc, problem: `returned ${response.status}` })
      const body = String(response.body || '')
      if (/noindex/i.test(headers['x-robots-tag'] || '') || /<meta\s[^>]*name=["']?robots["']?[^>]*content=["']?[^"'>]*noindex/i.test(body)) problems.push({ loc: entry.loc, problem: 'says not to list it' })
      const named = body.match(/<link\s[^>]*rel=["']?canonical["']?[^>]*href=["']?([^"' >]+)/i)?.[1] || body.match(/<link\s[^>]*href=["']?([^"' >]+)["']?[^>]*rel=["']?canonical/i)?.[1]
      if (named && named !== entry.loc) problems.push({ loc: entry.loc, problem: `names ${named} as canonical` })
    }
    for (let i = 0; i < listed.length; i += concurrency) await Promise.all(listed.slice(i, i + concurrency).map(check))
    // in the order the sitemap lists them, rather than the order their requests happened to finish in, which differs from run to run. the sort is stable, so a url with two problems keeps them in the order they were found
    const order = new Map(listed.map((entry, i) => [entry.loc, i]))
    problems.sort((a, b) => order.get(a.loc) - order.get(b.loc))
    return { checked: listed.length, problems }
  }

  return {
    // adds a function that returns more urls, for pages only the app knows about. it is called with the app and, when the sitemap is being served, the request
    add (source) {
      if (typeof source !== 'function') throw new TypeError('A sitemap source has to be a function that returns an array of urls.')
      sources.push(source)
      cache.clear()
    },

    // forgets the sitemap made last, so the next request makes it again, for when the pages it lists have changed
    refresh () {
      cache.clear()
    },

    canonical,
    entries,
    files,
    review,
    robotsLine,
    robotsTxt,
    route,
    verify,
    write
  }
}

// as much of a request as the sitemap reads to make its urls when it has no baseUrl, for making them outside of one, at an origin such as http://localhost:8080
function requestFor (origin) {
  const url = new URL(origin)
  return { protocol: url.protocol.slice(0, -1), get: name => String(name).toLowerCase() === 'host' ? url.host : undefined, headers: { host: url.host } }
}

function escape (text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function urlset (entries) {
  const urls = entries.map(entry => {
    let url = `  <url>\n    <loc>${escape(entry.loc)}</loc>\n`
    if (entry.lastmod) url += `    <lastmod>${escape(entry.lastmod)}</lastmod>\n`
    if (entry.changefreq) url += `    <changefreq>${escape(entry.changefreq)}</changefreq>\n`
    if (entry.priority !== undefined) url += `    <priority>${escape(entry.priority)}</priority>\n`
    return url + '  </url>\n'
  })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('')}</urlset>\n`
}

function sitemapIndex (locs) {
  const sitemaps = locs.map(loc => `  <sitemap>\n    <loc>${escape(loc)}</loc>\n  </sitemap>\n`)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemaps.join('')}</sitemapindex>\n`
}

module.exports.maxCachedBaseUrls = maxCachedBaseUrls // exported so the test suite can send one more host than this without restating the number

function escapeRegExp (string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
