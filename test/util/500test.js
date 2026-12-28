const path = require('path')

module.exports = (app, err, req, res) => {
  res.status(500).sendFile(path.join(__dirname, '../views/500test.html'))
}
