const fs = require('fs-extra')
const path = require('path')
const minifyHtmlAttributes = require('./minifyHtmlAttributes')
const { updateCopy, writeEdits } = require('./tools/folderCopy')
const { noteViews } = require('./tools/viewsFolder')

module.exports = async app => {
  const fsr = require('./tools/fsr')(app)
  const params = app.get('params')

  // preprocesses html, css, and js files
  if (params.makeBuildArtifacts) {
    if (app.get('preprocessedViewsPath')) fsr.ensureDirSync(app.get('preprocessedViewsPath'))

    // progressively enhance web components
    if (app.get('preprocessedViewsPath') && fs.existsSync(app.get('viewsPath')) && fs.existsSync(app.get('preprocessedViewsPath'))) {
      noteViews(app)
      const editedFiles = require('progressively-enhance-web-components')({
        templatesDir: app.get('viewsPath')
      })

      // copy unmodified templates to a modified templates directory
      updateCopy(app.get('viewsPath'), app.get('preprocessedViewsPath'))

      // update the relevant templates
      writeEdits(app.get('viewsPath'), app.get('preprocessedViewsPath'), editedFiles)
    }

    // copy the source css and js to locations that are safe for minify-html-attributes to edit, which minifyHtmlAttributes.js does once the static pages have been rendered
    //
    // this is done whether or not the app has any views, since the css and js are built from these copies whenever html attributes are minified
    if (minifyHtmlAttributes.isEnabled(params)) {
      fsr.ensureDirSync(app.get('preprocessedStaticsPath'))

      // the version file is written to the copy when the css is built, so it is meant to be there even though the app has no such file
      const versionFile = params.css.versionFile?.fileName ? path.join(params.css.sourcePath, params.css.versionFile.fileName) : undefined
      for (const copy of [params.css.sourcePath, params.js.sourcePath]) {
        fsr.ensureDirSync(copy)
        updateCopy(path.join(app.get('staticsRoot'), path.relative(app.get('preprocessedStaticsPath'), copy)), copy, versionFile)
      }
    }
  }
}
