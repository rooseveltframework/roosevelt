module.exports = router => {
  router.route('/teddyTest').get((req, res) => {
    res.render('teddyTest', require('models/teddyModel'))
  })
}
