const path = require('path')

module.exports = (app, req, res) => {
  res.status(503).sendFile(path.join(__dirname, '../views/503test.html'))
}
