// sends one of the default error pages, in the app's own template if errorPages.view names one
//
// extra is html to show below it in development mode
const { STATUS_CODES } = require('http')
const { promisify } = require('util')
const escapeHtml = require('../lib/tools/escapeHtml')

module.exports = async (req, res, status, extra = '') => {
  const { app, originalUrl: url } = req
  const { view, model } = app.get('params').errorPages
  const errorPage = {
    status,
    title: STATUS_CODES[status] || (status < 500 ? 'Client Error' : 'Server Error'),
    message: `The requested URL ${url} is temporarily unavailable at this time.`,
    debugMarkup: app.get('env') === 'development' ? extra + (res.locals.debugMarkup || '') : ''
  }
  if (status === 403) errorPage.message = `You don't have permission to access ${url} on this server.`
  else if (status === 404) errorPage.message = `The requested URL ${url} was not found on this server.`
  else if (status < 500) errorPage.message = `The request for the URL ${url} could not be completed.`
  res.status(status)

  if (view) {
    try {
      const html = await promisify(res.render).call(res, view, { ...await model?.(req, res, errorPage), errorPage })
      if (!res.headersSent) res.send(html)
      return
    } catch (err) {
      app.get('logger').error('Could not show an error page in the template that `errorPages.view` names, so Roosevelt\'s default page was shown instead:', err)
      if (res.headersSent) return
    }
  }

  const title = `${status} ${errorPage.title}`
  const footer = [req.headers['x-forwarded-host'] || req.headers.host, app.get('appVersion')].filter(Boolean).join(' ')
  res.send(`<!DOCTYPE html>
<html lang='en'>
<head>
  <meta charset='utf-8'>
  <meta name='viewport' content='width=device-width,initial-scale=1'>
  <meta name='format-detection' content='telephone=no'>
  <title>${title}</title>
</head>
<body>
  <main>
    <header>
      <h1>${[403, 404].includes(status) ? errorPage.title : title}</h1>
    </header>
    <p>${escapeHtml(errorPage.message)}</p>
    <footer>
      <address>${escapeHtml(footer)}</address>
    ${errorPage.debugMarkup}</footer>
  </main>
</body>
</html>`)
}
