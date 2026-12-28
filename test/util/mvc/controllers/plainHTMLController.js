const path = require('path')

module.exports = router => {
  router.route('/HTMLTest').get((req, res) => {
    res.sendFile(path.join(__dirname, '../views/plainHTMLTest.html'))
  })
}
