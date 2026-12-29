const sendErrorPage = require('../sendErrorPage')

module.exports = (app, req, res) => {
  res.setHeader('Connection', 'close')
  return sendErrorPage(req, res, 503)
}
