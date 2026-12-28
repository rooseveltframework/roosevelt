const path = require('path')
const { version } = require('express/package.json')

module.exports = router => {
  // express 4 has another way to write a catch-all route
  router.route(version.startsWith('4.') ? '*' : '*all').all((req, res) => {
    res.status(404).sendFile(path.join(__dirname, '../views/404test.html'))
  })
}
