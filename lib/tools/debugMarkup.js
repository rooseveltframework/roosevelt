// sets res.locals.debugMarkup for an error page in development mode: the error, the app's routes, and a script that puts parts of the request's err, req, and res objects in the browser's console
//
// only the parts picked here are shown, because the whole objects lead to secrets such as the session store's password and the https server's private key
const escapeHtml = require('./escapeHtml')

// flattens a value into a single level of dotted paths
function flatten (value, parent = '', flat = {}, visited = new WeakSet()) {
  if (value === null || typeof value !== 'object') flat[parent] = value
  else if (visited.has(value)) flat[parent] = '[Circular]'
  else {
    visited.add(value)
    const keys = Object.getOwnPropertyNames(value)
    if (!keys.length) flat[parent] = {}
    for (const key of keys) flatten(value[key], parent ? `${parent}.${key}` : key, flat, visited)
  }
  return flat
}

// copies an object without the keys listed, which are in lowercase
function withoutKeys (obj, keys) {
  return Object.fromEntries(Object.entries(obj || {}).filter(([key]) => !keys.includes(key.toLowerCase())))
}

// writes a value as a javascript literal that is safe inside a <script> element
function scriptLiteral (value) {
  return JSON.stringify(flatten(value), (key, value) => typeof value === 'bigint' ? value.toString() : value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

module.exports = (req, res, err) => {
  if (req.app.get('env') !== 'development') return
  try {
    const request = {}
    for (const key of ['method', 'url', 'originalUrl', 'baseUrl', 'path', 'params', 'query', 'body', 'ip', 'protocol', 'hostname', 'httpVersion']) {
      try {
        request[key] = req[key]
      } catch (error) {
        request[key] = `[could not be read: ${error.message}]`
      }
    }
    request.headers = withoutKeys(req.headers, ['cookie', 'authorization', 'proxy-authorization'])

    const response = {
      statusCode: res.statusCode,
      statusMessage: res.statusMessage,
      headers: withoutKeys(res.getHeaders(), ['set-cookie']),
      locals: withoutKeys(res.locals, ['debugmarkup'])
    }

    let description = ''
    let objects = '<code>req</code> (request) and <code>res</code> (response)'
    let script = `  const req = ${scriptLiteral(request)}\n  const res = ${scriptLiteral(response)}`
    if (err) {
      // anything can be thrown, so this might not be an object
      const error = typeof err === 'object' ? {} : { value: err }
      for (const key of ['name', 'message', 'stack', 'code', 'status', 'statusCode']) if (err[key] !== undefined) error[key] = err[key]
      if (typeof err === 'object') for (const [key, value] of Object.entries(err)) if (value === null || typeof value !== 'object') error[key] = value
      description = `<h2>This request failed because there was an error in the Express server</h2>\n<p>Error message: ${escapeHtml(err.message ?? err)}</p>\n<pre>Stack trace: ${escapeHtml(err.stack)}</pre>\n`
      objects = '<code>err</code> (error), <code>req</code> (request), and <code>res</code> (response)'
      script = `  const err = ${scriptLiteral(error)}\n${script}`
    }

    const routes = req.app.get('routes').map(({ path, methods }) => `<li>${escapeHtml(path)} (${escapeHtml(methods)})</li>`)
    res.locals.debugMarkup = `${description}<p>To debug, you can inspect the context of this request by opening the browser developer tools, then typing code in the JavaScript console to examine the contents of the ${objects} objects.</p>\n<script>\n${script}\n</script>\n<p>Route list:</p><ul>${routes.join('')}</ul>`
  } catch (error) {
    req.app.get('logger')?.error('Could not build the debug markup for an error page:', error)
  }
}
