// copies the views, css, and js to folders roosevelt can edit them in, so that the app's own files are never edited
const fs = require('fs')
const path = require('path')
const minifyHtmlAttributes = require('./minifyHtmlAttributes')
const { updateCopy, writeEdits } = require('./tools/folderCopy')
const { noteViews } = require('./tools/viewsFolder')

module.exports = app => {
  const fsr = require('./tools/fsr')(app)
  const params = app.get('params')
  const viewsPath = app.get('viewsPath')
  const preprocessedViewsPath = app.get('preprocessedViewsPath')

  if (preprocessedViewsPath) {
    fsr.ensureDirSync(preprocessedViewsPath)
    if (fs.existsSync(viewsPath)) {
      noteViews(app)
      const editedFiles = require('progressively-enhance-web-components')({ templatesDir: viewsPath })
      updateCopy(viewsPath, preprocessedViewsPath)
      writeEdits(viewsPath, preprocessedViewsPath, editedFiles)
    }
  }

  // minifyHtmlAttributes.js edits these copies once the static pages have been rendered
  if (minifyHtmlAttributes.isEnabled(params)) {
    const { sourcePath, versionFile } = params.css
    const keep = versionFile?.fileName ? path.join(sourcePath, versionFile.fileName) : undefined // the css version file is only ever written to the copy
    for (const copied of [sourcePath, params.js.sourcePath]) {
      fsr.ensureDirSync(copied)
      updateCopy(path.join(app.get('staticsRoot'), path.relative(app.get('preprocessedStaticsPath'), copied)), copied, keep)
    }
  }
}
