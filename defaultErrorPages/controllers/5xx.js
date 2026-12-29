const errorStatus = require('../../lib/tools/errorStatus')
const sendErrorPage = require('../sendErrorPage')

module.exports = (app, err, req, res) => sendErrorPage(req, res, errorStatus(err))
