const escapeHtml = require('../../lib/tools/escapeHtml')
const sendErrorPage = require('../sendErrorPage')

module.exports = (app, req, res) => {
  res.setHeader('Connection', 'close')
  sendErrorPage(req, res, { status: 503, text: `The requested URL ${escapeHtml(req.url)} is temporarily unavailable at this time.` })
}
