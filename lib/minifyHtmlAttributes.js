// gives the app's classes, ids, and data attributes shorter names with minify-html-attributes, the same ones in the views, static pages, css, and js
//
// pages lists the rendered static pages as { file, html }, and this replaces the html of each. the rest are edited in the copies preprocessViewsAndStatics.js made of them
const fs = require('fs')
const path = require('path')
const { writeFile } = require('./tools/files')
const { writeEdits } = require('./tools/folderCopy')

module.exports = (app, pages) => {
  const viewsCopy = app.get('preprocessedViewsPath')
  const staticsCopy = app.get('preprocessedStaticsPath')
  if (!viewsCopy) return // there is no copy of the views to edit, so every name has to stay as it is

  // put the pages in a folder among the views, since minify-html-attributes takes one folder of html
  //
  // the folder has the same name every time, because the names it gives can depend on the order it reads the files in
  const options = { ...app.get('params').minifyHtmlAttributes.minifyHtmlAttributesParams }
  let pagesFolder = path.join(viewsCopy, '~static-pages')
  while (fs.existsSync(pagesFolder)) pagesFolder += '~'
  const pageFiles = new Map(pages.map((page, index) => [path.join(pagesFolder, `${index}${options.htmlExtensions?.[0] ?? '.html'}`), page]))

  // log what could not be renamed, unless the app handles that itself, naming the file each page was made from
  const onWarning = options.onWarning || (message => app.get('logger').warn(`minify-html-attributes: ${message}`))
  options.onWarning = message => {
    for (const [pageFile, { file }] of pageFiles) message = message.replaceAll(pageFile, file)
    onWarning(message)
  }

  options.htmlDir = viewsCopy
  options.cssDir = staticsCopy
  options.jsDir = staticsCopy
  options.exemptNames = ['data-enhanced'].concat(options.exemptNames ?? []) // progressively-enhance-web-components marks the web components it enhanced with this attribute

  let editedFiles
  try {
    for (const [pageFile, { html }] of pageFiles) writeFile(pageFile, html)
    editedFiles = require('minify-html-attributes')(options)
  } finally {
    fs.rmSync(pagesFolder, { recursive: true, force: true })
  }

  const views = {}
  const statics = {}
  for (const [file, { type, contents }] of Object.entries(editedFiles)) {
    if (pageFiles.has(file)) pageFiles.get(file).html = contents
    else if (type === 'html') views[file] = contents
    else statics[file] = contents
  }
  writeEdits(viewsCopy, viewsCopy, views)
  writeEdits(staticsCopy, staticsCopy, statics)
}

// whether this is on in the app's mode. setting it to 'development' turns it on in every mode, and true turns it on in the production ones
module.exports.isEnabled = ({ minifyHtmlAttributes: { enable }, mode }) => enable === 'development' || (!!enable && mode !== 'development')
