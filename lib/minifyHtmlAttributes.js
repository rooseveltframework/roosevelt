// gives the app's classes, ids, and data attributes shorter names with minify-html-attributes, the same ones everywhere they are used: in the views, the static pages, the css, and the js
//
// the static pages are handed over after they have been rendered, rather than as the templates they are rendered from. a page can be written for any view engine, include files from anywhere, and get some of its markup from its model, and only what it renders to has all of the names in it
const fs = require('fs-extra')
const path = require('path')
const { writeEdits } = require('./tools/folderCopy')

// pages is a list of { file, html }, where file is what the page was made from. the html of each is replaced with the version that has the new names in it, and the views, css, and js are edited where preprocessViewsAndStatics.js copied them to
module.exports = (app, pages) => {
  const params = app.get('params')
  const logger = app.get('logger')
  const viewsCopy = app.get('preprocessedViewsPath')
  const staticsCopy = app.get('preprocessedStaticsPath')

  // with no copy of the views to edit, the names have to stay as they are everywhere
  if (!viewsCopy || !fs.existsSync(viewsCopy)) return

  // take user-supplied options for minify-html-attributes
  const options = { ...params.minifyHtmlAttributes.minifyHtmlAttributesParams }

  // all of the html has to be in one folder, so the pages are put in one of their own among the views for as long as this takes
  //
  // which name is the shortest depends on the order the files are read in when several are used equally often, so the folder has the same name every time rather than a random one, or the css and js would change with every build
  let pagesFolder = path.join(viewsCopy, '~static-pages')
  while (fs.existsSync(pagesFolder)) pagesFolder += '~'
  const extension = options.htmlExtensions?.[0] ?? '.html' // an app that says which files are html has to have its pages count as html too
  const pageFiles = new Map(pages.map((page, index) => [path.join(pagesFolder, index + extension), page]))

  // minify-html-attributes says so rather than guessing whenever it cannot safely rename something, and it says it through this callback only
  //
  // without one it keeps the list to itself, so a name that was left alone looks exactly like one that was renamed, and the first you hear of it is a selector that stopped matching
  //
  // an app that supplies its own is left to handle them however it likes
  const onWarning = options.onWarning || (message => logger.warn(`minify-html-attributes: ${message}`))
  options.onWarning = message => {
    for (const [pageFile, page] of pageFiles) message = message.replaceAll(pageFile, page.file) // the file it was read from is about to be deleted, so the page is named instead
    onWarning(message)
  }

  // but reset their directories to match roosevelt dirs
  options.htmlDir = viewsCopy
  options.cssDir = staticsCopy
  options.jsDir = staticsCopy

  // and keep the name of the attribute that marks a web component as enhanced, along with any the app wants kept, since code this module does not edit may look for it
  options.exemptNames = ['data-enhanced', ...[options.exemptNames ?? []].flat()]

  let editedFiles
  try {
    for (const [pageFile, page] of pageFiles) fs.outputFileSync(pageFile, page.html)
    editedFiles = require('minify-html-attributes')(options)
  } finally {
    fs.removeSync(pagesFolder)
  }

  // update any file that was postprocessed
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

// whether the app has this on, which takes the mode as well as the param to answer: 'development' means in every mode, while anything else that is not off means only in production
module.exports.isEnabled = params => {
  const enable = params.minifyHtmlAttributes?.enable
  return enable === 'development' || (!!enable && process.env.NODE_ENV === 'production')
}
