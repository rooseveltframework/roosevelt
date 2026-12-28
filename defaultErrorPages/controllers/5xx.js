const errorStatus = require('../../lib/tools/errorStatus')
const escapeHtml = require('../../lib/tools/escapeHtml')
const sendErrorPage = require('../sendErrorPage')

module.exports = (app, err, req, res) => {
  const status = errorStatus(err)
  const url = escapeHtml(req.url)
  sendErrorPage(req, res, { status, text: status < 500 ? `The request for the URL ${url} could not be completed.` : `The requested URL ${url} is temporarily unavailable at this time.` })
}
