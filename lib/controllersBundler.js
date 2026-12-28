// writes the bundles of controllers that are used on the frontend as well
const writeBundles = require('./tools/writeBundles')

module.exports = app => writeBundles(app, {
  kind: 'controller',
  folder: app.get('controllersPath'),
  output: app.get('clientControllersBundledOutput'),
  params: app.get('params').clientControllers,
  contentsOf: files => `module.exports = (router, app) => {
  app = app || router
${files.map(file => `  require('${file.replaceAll('\\', '\\\\')}')(router, app)\n`).join('')}}
`
})
