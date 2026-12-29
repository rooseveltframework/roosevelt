// makes a sitemap of the site's pages for search engines, and a robots.txt that points to it
//
// the sitemap lists the static pages, the app's routes that the routes file marks true, and what the sitemap.urls param and the functions added with app.get('sitemap').add() return. each entry is a path or url, or an object with a loc and any of lastmod, changefreq, and priority
const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const https = require('https')
const path = require('path')
const { text } = require('stream/consumers')
const canonicalUrls = require('./canonicalUrls')
const staticPages = require('./preprocessStaticPages').pages
const escapeHtml = require('./tools/escapeHtml')
const expressVersion = require('./tools/expressVersion')
const { firstLine, forwardSlashes, readJson, writeFile } = require('./tools/files')
const wildcardMatch = require('./tools/wildcardMatch')

const maxUrlsPerFile = 50000 // the limit of the sitemap protocol
const maxCachedBaseUrls = 10 // without the baseUrl param, a request can choose the base url with its host header, so there has to be a limit

const sha1 = text => crypto.createHash('sha1').update(text).digest('hex')

// gets the path a request is for, without its query string. a path can start with two slashes, which would make it a host if it were resolved as it is
function requestPath (req) {
  return new URL(req.originalUrl.startsWith('/') ? `http://localhost${req.originalUrl}` : req.originalUrl, 'http://localhost').pathname
}

// writes the xml of a sitemap, or of an index of sitemaps
function toXml (root, element, entries) {
  const elements = entries.map(entry => `  <${element}>\n${Object.entries(entry).map(([name, value]) => `    <${name}>${escapeHtml(value)}</${name}>\n`).join('')}  </${element}>\n`)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${elements.join('')}</${root}>\n`
}

module.exports = app => {
  const { sitemap: params, routePrefix, buildFolder, makeBuildArtifacts } = app.get('params')
  const logger = app.get('logger')
  const appName = app.get('appName')
  const appDir = app.get('appDir')
  const publicFolder = app.get('publicFolder')
  const fsr = require('./tools/fsr')(app)
  const { ownAddress } = canonicalUrls(app)
  const isDevelopment = app.get('env') === 'development'
  const routesFile = path.join(appDir, params.routesFile)
  const sources = [] // the functions added with add()
  const cache = new Map() // the files made for each base url

  // tell search engines not to list the routes that the routes file marks false. this is added before the app's controllers so that they can replace the header
  if (params.enable && params.noindexExcluded) {
    const simplify = routePath => routePath.toLowerCase().replace(/(?<=.)\/$/, '')
    let verdicts
    let simplified
    app.use((req, res, next) => {
      if (['GET', 'HEAD'].includes(req.method)) {
        // read the file again on every request in development mode, since it can be edited at any time
        if (!verdicts || isDevelopment) {
          verdicts = readVerdicts()

          // express ignores capitals and a slash at the end of a path, so look for the route without them too. if two entries only differ by those, false wins
          simplified = {}
          for (const [key, value] of Object.entries(verdicts)) if (simplified[simplify(key)] !== false) simplified[simplify(key)] = value
        }
        const routePath = requestPath(req)
        if ((Object.hasOwn(verdicts, routePath) ? verdicts[routePath] : verdict(simplified, simplify(routePath))) === false) res.set('X-Robots-Tag', 'noindex')
      }
      next()
    })
  }

  // gets the address the urls start with: the baseUrl param, or the one the request was made to
  function baseUrl (req) {
    if (params.baseUrl) return params.baseUrl.replace(/\/+$/, '')
    return req ? `${req.protocol}://${req.get('host')}` : null
  }

  function absolute (loc, base) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(loc)) return loc
    return base + (loc.startsWith('/') ? loc : `/${loc}`)
  }

  // the path of one of the files the sitemap is split into when it has too many urls for one, such as /sitemap-1.xml
  function partPath (n) {
    const { dir, name, ext } = path.posix.parse(params.path)
    return path.posix.join(dir, `${name}-${n}${ext}`)
  }

  // lists the paths of the app's routes that could be pages: ones for GET requests, with no parameters or wildcards, that are not files other than html
  function discoveredRoutes () {
    const appRouter = expressVersion(appDir) >= 5 ? app.router : app._router // has the routes added with app.get()
    const found = new Set()
    for (const [router, prefix] of [[app.get('router'), routePrefix], [appRouter, '']]) {
      for (const { route } of router?.stack || []) {
        if (!route?.methods.get && !route?.methods._all) continue
        for (const routePath of [].concat(route.path)) {
          if (typeof routePath !== 'string' || /[:*?+(){}[\]]/.test(routePath) || [params.path, '/robots.txt'].includes(routePath) || !['', '.html'].includes(path.posix.extname(routePath))) continue
          found.add(prefix + routePath)
        }
      }
    }
    return [...found]
  }

  // reads the routes file, which says whether the sitemap lists each route: true, false, or null if nobody has decided yet. a key can be a pattern, such as /admin/**
  function readVerdicts () {
    if (!fs.existsSync(routesFile)) return {}
    try {
      return readJson(routesFile)
    } catch (err) {
      throw new Error(`${appName} could not read ${params.routesFile}, which says which routes the sitemap lists: ${err.message}`)
    }
  }

  function isPattern (key) {
    return /[*?[\]{}]/.test(key)
  }

  // gets what the routes file says about a route: its own entry if it has one, or the entries of the patterns it matches, of which false wins over true, and true over null. it is undefined if there are none
  function verdict (verdicts, routePath) {
    if (Object.hasOwn(verdicts, routePath)) return verdicts[routePath]
    const matching = Object.keys(verdicts).filter(key => isPattern(key) && wildcardMatch(routePath, key)).map(key => verdicts[key])
    return [false, true, null].find(value => matching.includes(value))
  }

  // warns about routes nobody has decided on. in development mode, it also adds them to the routes file as null, and removes the ones that are gone
  function review () {
    if (!params.enable) return
    const discovered = discoveredRoutes()
    const verdicts = readVerdicts()

    if (isDevelopment) {
      const kept = Object.keys(verdicts).filter(key => isPattern(key) || discovered.includes(key))
      const added = discovered.filter(routePath => verdict(verdicts, routePath) === undefined)
      const reviewed = Object.fromEntries([...kept, ...added].sort().map(key => [key, verdicts[key] ?? null]))
      if (JSON.stringify(reviewed) !== JSON.stringify(verdicts)) fsr.writeFileSync(routesFile, `${JSON.stringify(reviewed, null, 2)}\n`, `${appName} updating ${routesFile} with the routes the sitemap has to be told about`)
    }

    const pending = discovered.filter(routePath => (verdict(verdicts, routePath) ?? null) === null)
    if (!pending.length) return
    const [plural, them] = pending.length === 1 ? ['', 'it'] : ['s', 'them']
    if (isDevelopment) logger.warn(`${appName} has ${pending.length} route${plural} waiting for you to decide whether the sitemap lists ${them}: ${pending.join(', ')}. Set each one in ${params.routesFile} to true to list it, or to false to leave it out. Until you do, it is left out. The sitemap is public, so list only pages meant for anyone to find.`)
    else logger.warn(`${appName} is leaving ${pending.length} route${plural} out of the sitemap because ${params.routesFile} does not say whether to list ${them}: ${pending.join(', ')}. Review them in development mode and commit the file.`)
  }

  // lists every url in the sitemap once, as objects with an absolute loc, without the ones the exclude param leaves out
  async function entries (req) {
    const verdicts = readVerdicts()
    let found = discoveredRoutes().filter(routePath => verdict(verdicts, routePath) === true)

    // the index page of each folder is listed at the folder
    if (params.staticPages) {
      const pages = staticPages(app).map(({ output }) => `${routePrefix}/${forwardSlashes(path.relative(publicFolder, output)).replace(/(^|\/)index\.html$/, '$1')}`)
      found = [...pages.sort((a, b) => a.localeCompare(b)), ...found]
    }

    for (const source of [params.urls, ...sources]) {
      const urls = typeof source === 'function' && await source(app, req)
      if (Array.isArray(urls)) found = found.concat(urls)
    }

    const base = baseUrl(req)
    const listed = new Map()
    for (const entry of found) {
      const { loc, lastmod, changefreq, priority } = typeof entry === 'string' ? { loc: entry } : entry || {}
      if (!loc || typeof loc !== 'string') continue
      const url = absolute(loc, base)
      if (listed.has(url) || (params.exclude?.length && wildcardMatch(new URL(url).pathname, params.exclude))) continue
      const normalized = { loc: url }
      if (lastmod && !isNaN(new Date(lastmod))) normalized.lastmod = new Date(lastmod).toISOString()
      if (changefreq) normalized.changefreq = changefreq
      if (priority !== undefined) normalized.priority = priority
      listed.set(url, normalized)
    }
    return [...listed.values()]
  }

  // makes the sitemap's xml files, keyed by path
  async function files (req) {
    const base = baseUrl(req)
    const cached = cache.get(base)
    const maxAge = params.cacheSeconds ?? (isDevelopment ? 0 : 3600)
    if (cached && Date.now() - cached.made < maxAge * 1000) return cached.files

    const listed = await entries(req)
    const made = {}
    if (listed.length > maxUrlsPerFile) {
      for (let i = 0; i < listed.length; i += maxUrlsPerFile) made[partPath(i / maxUrlsPerFile + 1)] = toXml('urlset', 'url', listed.slice(i, i + maxUrlsPerFile))
      made[params.path] = toXml('sitemapindex', 'sitemap', Object.keys(made).map(part => ({ loc: absolute(routePrefix + part, base) })))
    } else made[params.path] = toXml('urlset', 'url', listed)

    // a map is in the order its entries were added, so the first one is the oldest
    cache.delete(base)
    cache.set(base, { files: made, made: Date.now() })
    if (cache.size > maxCachedBaseUrls) cache.delete(cache.keys().next().value)
    return made
  }

  // makes the line of robots.txt that points to the sitemap
  function robotsLine (req) {
    return `Sitemap: ${absolute(routePrefix + params.path, baseUrl(req))}`
  }

  // makes robots.txt from the file the robotsTxt param names, or one that allows everything, with the line that points to the sitemap added
  async function robotsTxt (req) {
    const robots = typeof params.robotsTxt === 'string' ? await fs.promises.readFile(path.join(appDir, params.robotsTxt), 'utf8') : 'User-agent: *\nDisallow:\n'
    const line = robotsLine(req)
    return robots.includes(line) ? robots : `${robots.trimEnd()}\n\n${line}\n`
  }

  // adds the routes for the sitemap and robots.txt
  function route (router) {
    if (!params.enable) return
    const serve = (routePath, type, makeContents) => router.get(routePath, async (req, res, next) => {
      try {
        const contents = await makeContents(req)
        if (contents === undefined) next()
        else res.type(type).send(contents)
      } catch (err) {
        next(err)
      }
    })
    serve(params.path, 'application/xml', async req => (await files(req))[params.path])
    serve(partPath(':n'), 'application/xml', async req => (await files(req))[partPath(req.params.n)])
    if (params.robotsTxt) serve('/robots.txt', 'text/plain', robotsTxt)
  }

  // writes the sitemap and robots.txt to the public folder
  async function write () {
    if (!params.enable || !params.file || !makeBuildArtifacts) return
    if (!params.baseUrl) {
      logger.warn(`${appName} did not write a sitemap file because the \`sitemap.baseUrl\` param is not set, and a sitemap has to list full urls.`)
      return
    }

    const made = await files()
    for (const [file, xml] of Object.entries(made)) fsr.writeFileSync(path.join(publicFolder, file), xml, `${appName} writing new sitemap file ${path.join(publicFolder, file)}`)

    // delete the parts left over from a build that listed more urls. every file made apart from the sitemap itself is a part
    for (let n = Object.keys(made).length; fs.existsSync(path.join(publicFolder, partPath(n))); n++) {
      fs.rmSync(path.join(publicFolder, partPath(n)))
      logger.info('🗑️', logger.style('yellow', `${appName} removing ${path.join(publicFolder, partPath(n))}, which is a sitemap part this build no longer has`))
    }

    // leave robots.txt alone if it is the app's own, which is any that does not have the same hash as the last one written here
    if (!params.robotsTxt) return
    const robots = path.join(publicFolder, 'robots.txt')
    const hashFile = path.join(buildFolder, 'robotsTxt.sha1')
    const existing = fs.existsSync(robots) ? fs.readFileSync(robots, 'utf8') : null
    if (existing === null || sha1(existing) === firstLine(hashFile)) {
      const contents = await robotsTxt()
      if (fsr.writeFileSync(robots, contents, `${appName} writing new robots.txt file ${robots}`)) writeFile(hashFile, sha1(contents))
    } else if (!existing.includes(robotsLine())) logger.warn(`${appName} left your robots.txt as it is, which does not point to the sitemap. Add this line to it: ${robotsLine()}`)
  }

  // makes the canonical url of the page a request is for, or of another page if its path or url is given
  function canonical (req, loc) {
    const base = baseUrl(req)
    return base && absolute(loc ?? ownAddress(req, requestPath(req)), base)
  }

  // requests every url in the sitemap and returns { checked, problems }, where each problem is the { loc, problem } of a page that does not load, redirects, says not to list it, or names another page as canonical
  //
  // origin is the address to request them from if it is not the one they are listed at. request is a function to use to make the requests, which is given a url and returns { status, headers, body }
  async function verify ({ origin, request, rejectUnauthorized = true, concurrency = 10 } = {}) {
    if (!params.baseUrl && !origin) throw new Error(`${appName} cannot verify the sitemap without the \`sitemap.baseUrl\` param or an origin to request its urls from, since a sitemap has to list full urls.`)

    // connections are not kept open, since that would stop the app from shutting down
    request ??= url => new Promise((resolve, reject) => {
      const client = url.startsWith('https:') ? https : http
      client.get(url, { agent: false, rejectUnauthorized }, response => {
        text(response).then(body => resolve({ status: response.statusCode, headers: response.headers, body }), reject)
      }).on('error', reject)
    })

    // without a baseUrl, the urls are listed as they would be for a request made to the origin
    let originRequest
    if (!params.baseUrl) {
      const { protocol, host } = new URL(origin)
      originRequest = { protocol: protocol.slice(0, -1), headers: { host }, get: name => name.toLowerCase() === 'host' ? host : undefined }
    }

    const listed = await entries(originRequest)
    const problems = []
    for (let i = 0; i < listed.length; i += concurrency) {
      const checked = await Promise.all(listed.slice(i, i + concurrency).map(async ({ loc }) => {
        const { pathname, search } = new URL(loc)
        let response
        try {
          response = await request(origin ? origin.replace(/\/+$/, '') + pathname + search : loc)
        } catch (err) {
          return { loc, found: [`could not be requested: ${err.message}`] }
        }
        const headers = Object.fromEntries(Object.entries(response.headers || {}).map(([name, value]) => [name.toLowerCase(), value]))
        if (response.status >= 300 && response.status < 400) return { loc, found: [`redirects to ${headers.location}`] }
        if (response.status !== 200) return { loc, found: [`returned ${response.status}`] }

        const found = []
        const body = String(response.body || '')
        if (/noindex/i.test(headers['x-robots-tag'] || '') || /<meta\s[^>]*name=["']?robots["']?[^>]*content=["']?[^"'>]*noindex/i.test(body)) found.push('says not to list it')
        const [, named] = body.match(/<link\s[^>]*rel=["']?canonical["']?[^>]*href=["']?([^"' >]+)/i) || body.match(/<link\s[^>]*href=["']?([^"' >]+)["']?[^>]*rel=["']?canonical/i) || []
        if (named && named !== loc) found.push(`names ${named} as canonical`)
        return { loc, found }
      }))
      for (const { loc, found } of checked) for (const problem of found) problems.push({ loc, problem })
    }
    return { checked: listed.length, problems }
  }

  return {
    // adds a function that returns more urls, which is called with the app, and with the request if there is one
    add (source) {
      if (typeof source !== 'function') throw new TypeError('A sitemap source has to be a function that returns an array of urls.')
      sources.push(source)
      cache.clear()
    },

    // makes the sitemap again the next time it is needed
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

module.exports.maxCachedBaseUrls = maxCachedBaseUrls
