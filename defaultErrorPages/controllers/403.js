const docsUrl = require('../../lib/tools/docsUrl')
const sendErrorPage = require('../sendErrorPage')

module.exports = (app, req, res) => {
  // the most likely reason for the error depends on which csrf protections are on
  const { csrfProtection } = req.app.get('params')
  let extra = ''
  if (csrfProtection && req.method === 'POST') {
    if (csrfProtection.requireTokens) extra = `<p><strong>The most common cause of this error is forgetting to include the CSRF token in the request. See <a href="${docsUrl}/coding-apps/#examplepostroutewithcsrftokens">example POST route with CSRF tokens</a> for more information about how to make POST requests.</strong></p>`
    else extra = `<p><strong>The most common cause of this error is that the browser did not say the request came from this site, which is what happens with a request from another site, or from anything that is not a browser. See <a href="${docsUrl}/coding-apps/#examplepostroute">example POST route</a> for more information about how to make POST requests.</strong></p>`
  }

  res.setHeader('Connection', 'close')
  return sendErrorPage(req, res, 403, extra)
}
