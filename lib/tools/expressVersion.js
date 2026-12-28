// gets the major version of express that the app installed
const requireFromApp = require('./requireFromApp')

module.exports = appDir => parseInt(requireFromApp(appDir, 'express/package.json', require).version)
