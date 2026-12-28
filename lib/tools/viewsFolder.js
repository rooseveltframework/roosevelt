// works out which folder views are rendered from: the views themselves, or the preprocessed copies of them that a build makes
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const minifyHtmlAttributes = require('../minifyHtmlAttributes')
const { forwardSlashes, readJson, writeFile } = require('./files')
const walk = require('./walkFiles')

// a build notes which views it copied in this file, as a hash
const noteFile = app => path.join(app.get('buildFolder'), 'preprocessedViews.json')

// a hash of the name and contents of every view
function hashViews (app) {
  const viewsPath = app.get('viewsPath')
  const hash = crypto.createHash('sha1')
  for (const file of walk(viewsPath)) {
    let contents = ''
    try {
      contents = fs.readFileSync(file)
    } catch {
      // a symlink that leads nowhere has no contents
    }
    hash.update(JSON.stringify([forwardSlashes(path.relative(viewsPath, file)), contents.length])).update(contents)
  }
  return hash.digest('hex')
}

// notes which views are about to be copied
function noteViews (app) {
  writeFile(noteFile(app), JSON.stringify({ views: hashViews(app) }))
}

function viewsFolder (app) {
  const params = app.get('params')
  const viewsPath = app.get('viewsPath')
  const preprocessedViewsPath = app.get('preprocessedViewsPath')
  if (!preprocessedViewsPath) return viewsPath
  if (params.makeBuildArtifacts) return preprocessedViewsPath

  // nothing is built while makeBuildArtifacts is off, so copies left by an earlier build are only used if they are copies of the views the app has now. an app can also be deployed with only the copies
  if (!fs.existsSync(preprocessedViewsPath)) return viewsPath
  if (!fs.existsSync(viewsPath)) return preprocessedViewsPath
  let copied
  try {
    copied = readJson(noteFile(app)).views
  } catch {
    // there is no telling which views were copied
  }
  if (copied === hashViews(app)) return preprocessedViewsPath
  if (!minifyHtmlAttributes.isEnabled(params)) return viewsPath

  // the css and js use names that minify-html-attributes shortened, which only the copies have
  if (copied) app.get('logger').warn(`${app.get('appName')} is showing your views as they were when they were last built, because they have to be built again for your changes to them to match your CSS and JS while minifyHtmlAttributes is enabled. Enable makeBuildArtifacts to do that.`)
  return preprocessedViewsPath
}

module.exports = { noteViews, viewsFolder }
