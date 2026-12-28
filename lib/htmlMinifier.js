// minifies the html that controllers render
const wildcardMatch = require('./tools/wildcardMatch')

module.exports = app => {
  const { minify: isEnabled, html: { minifier } } = app.get('params')
  if (!isEnabled || !minifier.enable) return
  const { minify } = require('html-minifier-terser')
  const exceptionRoutes = [].concat(minifier.exceptionRoutes).filter(route => typeof route === 'string') // false means there are none

  app.use((req, res, next) => {
    if (wildcardMatch(req.originalUrl.split('?')[0], exceptionRoutes)) return next()

    const { render } = res
    res.render = function (view, options, callback) {
      // the options can be left out
      if (typeof options === 'function') {
        callback = options
        options = {}
      }
      callback ??= (err, html) => err ? req.next(err) : res.send(html)
      render.call(this, view, options, async (err, html) => {
        if (err) return callback(err)
        let minified
        try {
          minified = await minify(html, minifier.options)
        } catch (err) {
          return callback(err)
        }
        callback(null, minified)
      })
    }
    next()
  })
}
