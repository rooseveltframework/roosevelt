// adds the script that reloads the page when the app restarts or rebuilds its static files to every html response in development mode
const captureResponseBody = require('./tools/captureResponseBody')
const wildcardMatch = require('./tools/wildcardMatch')

module.exports = app => {
  const { routePrefix, frontendReload } = app.get('params')
  if (app.get('env') !== 'development' || !frontendReload.enable) return
  const script = Buffer.from(`<script src="${routePrefix}${frontendReload.expressBrowserReloadParams?.route || '/express-browser-reload.js'}"></script> <!-- Injected by Roosevelt for frontend reload functionality -->\n`)
  const exceptionRoutes = [].concat(frontendReload.exceptionRoutes).filter(route => typeof route === 'string') // false means there are none

  app.use(captureResponseBody((req, res) => {
    const isHtml = res.getHeader('Content-Type')?.includes('text/html') && !res.getHeader('Content-Encoding') // a body with an encoding is compressed
    if (!isHtml || wildcardMatch(req.originalUrl.split('?')[0], exceptionRoutes)) return
    return body => {
      const end = body.lastIndexOf('</body>')
      return end === -1 ? body : Buffer.concat([body.subarray(0, end), script, body.subarray(end)])
    }
  }))
}
