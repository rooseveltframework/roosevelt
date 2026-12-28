// sends one of the default error pages
//
// text is html, and extra is html to show below it in development mode
const { STATUS_CODES } = require('http')
const escapeHtml = require('../lib/tools/escapeHtml')

module.exports = (req, res, { status, heading, text, extra = '' }) => {
  const title = `${status} ${STATUS_CODES[status] || (status < 500 ? 'Client Error' : 'Server Error')}`
  const footer = [req.headers['x-forwarded-host'] || req.headers.host, req.app.get('appVersion')].filter(Boolean).join(' ')
  res.status(status).send(`<!DOCTYPE html>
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
      <h1>${heading || title}</h1>
    </header>
    <p>${text}</p>
    <footer>
      <address>${escapeHtml(footer)}</address>
    ${req.app.get('env') === 'development' ? extra : ''}${res.locals.debugMarkup || ''}</footer>
  </main>
</body>
</html>`)
}
