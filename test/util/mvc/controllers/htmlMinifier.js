module.exports = router => {
  const model = require('models/teddyModel')

  for (const route of ['/minify', '/anotherRoute']) {
    router.route(route).get((req, res) => {
      res.render('teddyTest', model)
    })
  }

  router.route('/missingView').get((req, res) => {
    res.render('aViewThatDoesNotExist', model)
  })

  router.route('/callbackRoute').get((req, res, next) => {
    res.render('teddyTest', model, (err, html) => err ? next(err) : res.send(html))
  })

  router.route('/callbackWithoutOptions').get((req, res, next) => {
    res.render('teddyTest', (err, html) => err ? next(err) : res.send(html))
  })
}
