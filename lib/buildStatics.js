// builds the app's static files, both on startup and when a file they are built from is edited
//
// pages lists the static pages to render, relative to the pages folder, or is undefined to render all of them. files lists the files that were edited
const fs = require('fs')
const generateSymlinks = require('./generateSymlinks')
const minifyHtmlAttributes = require('./minifyHtmlAttributes')
const walk = require('./tools/walkFiles')

module.exports = async (app, { pages, files } = {}) => {
  const params = app.get('params')
  const startupNotice = require('./tools/startupNotice')(app)

  // fire user-defined onBeforeStatics event
  if (typeof params.onBeforeStatics === 'function') await params.onBeforeStatics(app)

  if (!params.makeBuildArtifacts) {
    startupNotice('noBuildArtifacts', '💡', `${app.get('appName')} will not generate build artifacts like symlinks, compiled/bundled CSS/JS files, etc because the makeBuildArtifacts parameter is set to false. See Roosevelt API docs for more information about the makeBuildArtifacts parameter.`)
    return
  }

  const fsr = require('./tools/fsr')(app)
  for (const folder of [params.buildFolder, params.publicFolder, params.staticsRoot]) fsr.ensureDirSync(folder)

  generateSymlinks(app, params.symlinks.filter(symlink => !symlink.isDefault))
  require('./copyFiles')(app)
  generateSymlinks(app, params.symlinks.filter(({ isDefault, source, dest }) => isDefault && fs.existsSync(source) && !fs.existsSync(dest))) // the default ones are only for folders that the app has and does not put there some other way
  require('./preprocessViewsAndStatics')(app)

  // html attributes are minified once every page has been rendered, and before the css and js that use the same names are built
  await require('./preprocessStaticPages')(app, {
    pages,
    files,
    beforeWriting: minifyHtmlAttributes.isEnabled(params) ? pages => minifyHtmlAttributes(app, pages) : undefined
  })

  await require('./preprocessCss')(app)
  await require('./controllersBundler')(app)
  await require('./viewsBundler')(app)
  require('./generateClientModels')(app)
  await require('./jsBundler')(app)

  if (params.mode !== 'development' && !params.prodSourceMaps && walk(params.publicFolder).some(file => file.endsWith('.map'))) startupNotice('sourceMapsInPublic', 'There are source map (`.map`) files in your public folder. If you do not wish to expose these publicly, then clear your public folder and restart the app in production mode.')

  app.get('buildCache').save()
}
