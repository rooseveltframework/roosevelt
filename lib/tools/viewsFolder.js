// works out which folder views are rendered from: the one with the preprocessed copies roosevelt makes of them, or the one with the views themselves
//
// the copies are only made while makeBuildArtifacts is on, so with it off there can be none, or some left by an earlier build. those are what an app that is built once and then run without building is meant to use, but only for as long as they are copies of the views the app has now, so the build makes a note of which views it copied
const fs = require('fs-extra')
const path = require('path')
const crypto = require('crypto')
const minifyHtmlAttributes = require('../minifyHtmlAttributes')
const walk = require('./walkFiles')

const noteFile = app => path.join(app.get('buildFolder'), 'preprocessedViews.json')

// a hash of the name and contents of every view, so that adding, editing, renaming, or removing one changes it
function hashViews (app) {
  const viewsPath = app.get('viewsPath')
  const hash = crypto.createHash('sha1')
  for (const file of walk.sync(viewsPath)) {
    let contents = ''
    try {
      contents = fs.readFileSync(file)
    } catch {
      // a symlink that leads nowhere has nothing in it, but it being there still counts
    }
    hash.update(JSON.stringify([path.relative(viewsPath, file).split(path.sep).join('/'), contents.length])).update(contents)
  }
  return hash.digest('hex')
}

// makes the note of which views are about to be copied
//
// this is done before they are copied rather than after, so that a view edited in the meantime counts as one the copies are behind on
function noteViews (app) {
  fs.outputJsonSync(noteFile(app), { views: hashViews(app) })
}

function viewsFolder (app) {
  const params = app.get('params')
  const viewsPath = app.get('viewsPath')
  const preprocessedViewsPath = app.get('preprocessedViewsPath')
  if (!preprocessedViewsPath) return viewsPath
  if (params.makeBuildArtifacts) return preprocessedViewsPath
  if (!fs.pathExistsSync(preprocessedViewsPath)) return viewsPath
  if (!fs.pathExistsSync(viewsPath)) return preprocessedViewsPath // an app can be deployed with only what was built

  let copied
  try {
    copied = fs.readJsonSync(noteFile(app)).views
  } catch {
    // no note, so there is no telling which views were copied
  }
  if (copied === hashViews(app)) return preprocessedViewsPath
  if (!minifyHtmlAttributes.isEnabled(params)) return viewsPath

  // the css and js that were built use the names minify-html-attributes shortened, which only the copies have, so the views themselves would be shown with no styling
  if (copied) app.get('logger').warn(`${app.get('appName')} is showing your views as they were when they were last built, because they have to be built again for your changes to them to match your CSS and JS while minifyHtmlAttributes is enabled. Enable makeBuildArtifacts to do that.`)
  return preprocessedViewsPath
}

module.exports = { noteViews, viewsFolder }
