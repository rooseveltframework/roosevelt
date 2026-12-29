const expressVersion = require('../../lib/tools/expressVersion')
const sendErrorPage = require('../sendErrorPage')

module.exports = (router, app) => {
  router.route(expressVersion(app.get('appDir')) >= 5 ? '*all' : '*').all((req, res) => sendErrorPage(req, res, 404))
}
