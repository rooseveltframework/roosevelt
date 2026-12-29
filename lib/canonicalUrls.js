// gives each page one address, by redirecting the others to it. express ignores capitals and a slash on the end, so a route for /about also answers /About and /about/, which search engines count as pages of their own
const path = require('path')
const { unescape } = require('querystring')
const { isFolder, isInside } = require('./tools/files')
const wildcardMatch = require('./tools/wildcardMatch')

// servePublicFolder is the middleware that serves the public folder, if there is one
module.exports = (app, servePublicFolder) => {
  const { canonicalUrls, routePrefix, unversionedPublic } = app.get('params')
  const { lowercase, keepCapitals = [] } = Object(canonicalUrls)

  // whether all of an address should be in lowercase. a wildcard does not match a name that starts with a dot, so those dots are replaced before the two are compared
  const simplify = address => address.toLowerCase().replaceAll('/.', '/_').replace(/\/+$/, '')
  const kept = ['/.well-known/**'].concat(keepCapitals).map(simplify) // the addresses in /.well-known are made up by other programs
  const isLowercase = address => lowercase && !wildcardMatch(simplify(address), kept)

  // puts an address in lowercase if it should be, apart from its escapes, such as %2F
  const lower = address => isLowercase(address) ? address.replace(/%..|[A-Z]/g, part => part.startsWith('%') ? part : part.toLowerCase()) : address

  // writes an address the way its route is written. what the route's parameters match is left as it is, including a slash on the end if a wildcard could have matched it
  //
  // mount is the start of the address, if it belongs to a router that the route is in. returns null if the route is a regular expression, or undefined if it is a catch-all route, such as the 404 page
  function respell (route, mount, address) {
    const asked = address.slice(mount.length) || '/'
    const bare = asked.replace(/(?<=.)\/+$/, '')
    if (mount.toLowerCase() === routePrefix.toLowerCase()) mount = routePrefix
    for (const written of [].concat(route.path)) {
      if (written instanceof RegExp) return null
      if (!written.startsWith('/')) continue

      // compare the two one part at a time, up to a part that is optional or a wildcard, since that can match any number of them
      const names = bare.split('/')
      const parts = written.replace(/(?<=.)\/$/, '').split(/\/|(?={)/)
      const open = parts.findIndex(part => /[*?+(){}[\]!\\]/.test(part))
      if (open === -1 && parts.length !== names.length) continue
      for (const [i, part] of parts.entries()) {
        if (i === open) break
        if (!part.includes(':')) names[i] = part
      }
      const own = names.join('/')
      if (own.toLowerCase() !== bare.toLowerCase()) continue // the route has more than one path, and this is not the one that matched

      let end = written.length > 1 && written.endsWith('/') ? '/' : ''
      if (/[*(]/.test(written) && !isLowercase(address)) end = asked.slice(bare.length)
      return own === '/' && mount && mount !== routePrefix ? mount : mount + own + end // the home page of a router has no slash on the end, apart from that of the whole app, which is at /prefix/ if there is a routePrefix
    }
  }

  // finds the route that answers an address, and returns the address the way it is written. returns null if something else could answer it, such as a folder or another app that the app serves itself, since those can have rules of their own
  function find (stack, address, mount = '') {
    for (const layer of stack) {
      const match = layer.match(address.slice(mount.length) || '/')
      if (!match || layer.handle === servePublicFolder) continue
      let own
      if (layer.route) {
        if (layer.route.methods.get || layer.route.methods._all) own = respell(layer.route, mount, address)
      } else {
        const matched = (match.path ?? layer.path).replace(/\/$/, '') // express 4 puts it in the layer
        if (layer.handle.stack) own = find(layer.handle.stack, address, mount + matched)
        else if (matched || layer.name === 'serveStatic') return null
      }
      if (own !== undefined) return own
    }
  }

  // more than one slash at the start of an address would lead to another site
  const oneSlash = address => address.replace(/^[/\\]+/, '/')

  // redirects a request to the page's own address, if it was made to another one
  function redirect (req, res, next) {
    if (!['GET', 'HEAD'].includes(req.method) || !req.originalUrl.endsWith(req.url)) return next()
    const { stack } = app._router || app.router // express 4 and 5
    const address = oneSlash(find(stack, lower(req.path)) ?? '')
    if (!address || address === req.path) return next()

    // the public folder redirects a folder in it to the address with a slash on the end, so redirecting that back would never end
    const folder = path.join(unversionedPublic, path.posix.relative(routePrefix || '/', unescape(address)))
    if (!address.endsWith('/') && isInside(folder, unversionedPublic) && isFolder(folder)) return next()

    const start = req.originalUrl.slice(0, -req.url.length) // what the app took off the address before this, such as a language, or the path that another express app serves this one at
    res.set('Cache-Control', 'no-store') // browsers keep a 301 for good otherwise, and would go in circles if the route was later written the other way
    res.redirect(301, oneSlash(start + address) + req.url.replace(/^[^?]*/, ''))
  }

  // gets the own address of the page a route is showing. asked is the path that the request was made to
  function ownAddress (req, asked) {
    return (req.route && respell(req.route, req.baseUrl, lower(asked))) ?? asked
  }

  return { ownAddress, redirect }
}
