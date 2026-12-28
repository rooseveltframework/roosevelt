const escapeHtml = require('../../lib/tools/escapeHtml')
const expressVersion = require('../../lib/tools/expressVersion')
const sendErrorPage = require('../sendErrorPage')

module.exports = (router, app) => {
  router.route(expressVersion(app.get('appDir')) >= 5 ? '*all' : '*').all((req, res) => {
    sendErrorPage(req, res, { status: 404, heading: 'Not Found', text: `The requested URL ${escapeHtml(req.url)} was not found on this server.` })
  })
}
