// writes the bundles of views that are used on the frontend as well
const fs = require('fs')
const path = require('path')
const { forwardSlashes } = require('./tools/files')
const writeBundles = require('./tools/writeBundles')

module.exports = app => {
  const { clientViews, html, onClientViewsProcess } = app.get('params')
  const viewsPath = app.get('viewsPath')
  const viewExtension = `.${app.get('view engine')}`
  const minifyOptions = Object.keys(clientViews.minifyOptions).length ? clientViews.minifyOptions : html.minifier.options

  return writeBundles(app, {
    kind: 'view',
    folder: viewsPath,
    output: app.get('clientViewsBundledOutput'),
    params: clientViews,
    contentsOf: async files => {
      const views = {}
      for (const file of files) {
        let view = fs.readFileSync(path.join(viewsPath, file), 'utf8').trim()

        // fire user-defined onClientViewsProcess event
        if (typeof onClientViewsProcess === 'function') view = onClientViewsProcess(view)

        // pug cannot be minified
        if (clientViews.minify && path.extname(file) !== '.pug') view = await require('html-minifier-terser').minify(view, minifyOptions)

        // views for the default view engine are named without their extension
        const name = forwardSlashes(file)
        views[name.endsWith(viewExtension) ? name.slice(0, -viewExtension.length) : name] = view
      }
      return `module.exports = ${JSON.stringify(views, null, 2)}\n`
    }
  })
}
