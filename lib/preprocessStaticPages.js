// static page generator
require('@colors/colors')
const process = require('process')
const crypto = require('crypto')
const { promisify } = require('util')
const fs = require('fs-extra')
const path = require('path')
const walk = require('./tools/walkFiles')
const htmlMinifier = require('html-minifier-terser').minify
const gitignoreScanner = require('./tools/gitignoreScanner')
const localModules = require('./tools/localModules')
const wildcardMatch = require('./tools/wildcardMatch')

// the options are for a rebuild, other than the last one, and can all be left out:
//   pages: the pages to render, when the edited files only affect some of them
//   files: the files that were edited
//   beforeWriting: a function given all of the pages once every one of them has been rendered and before any of them is written, as a list of { file, html }, so that it can change their html
module.exports = async (app, { pages: pagesToRender, files: editedFiles = [], beforeWriting } = {}) => {
  const params = app.get('params')
  const appName = app.get('appName')
  const htmlPath = app.get('htmlPath')
  const htmlRenderedOutput = app.get('htmlRenderedOutput')
  const expressValidator = require('express-html-validator')(params.htmlValidator)
  const minifyOptions = app.get('params').html.minifier.options
  const logger = app.get('logger')
  const fsr = require('./tools/fsr')(app)
  const buildCache = app.get('buildCache') || require('./tools/buildCache')(app)
  const gitignoreFiles = gitignoreScanner(path.join(app.get('appDir'), '.gitignore'))

  // skip parsing static pages if feature is disabled or makeBuildArtifacts is false
  if (!params.html.sourcePath || !params.makeBuildArtifacts) return

  // what is done to all of the pages together needs all of them, whichever ones the edited files affect
  if (beforeWriting) pagesToRender = undefined

  // an empty list means the edit was to something no page is built from, such as a stylesheet, so there is nothing to render
  if (pagesToRender && !pagesToRender.length) return

  // change process directory to the statics pages directory so that templates located there can reference other templates using relative paths
  const oldDir = process.cwd()
  if (fs.pathExistsSync(params.html.sourcePath)) process.chdir(params.html.sourcePath)

  // everything after the change of directory is in here so that the directory is put back whatever happens, since it belongs to the whole process: a build that threw part way through would otherwise leave the app, and anything that runs after it, working from the pages folder
  try {
    // every file a page could be made from, all of which count as sources of every page
    //
    // all the pages are cached together instead of one at a time because view engines do not report which templates each page included. for the same reason the app's views count as sources of every page, since a page can include any of them, such as a layout every page of the app is drawn in, and an edit to one has to show up in the pages built from it. the additional paths the app asked to have watched are ones it says its pages are built from, so they count too
    const staticPagesKey = path.join(params.buildFolder, 'staticPages')
    const staticPagesSources = [
      ...(fs.existsSync(htmlPath) ? await walk(htmlPath) : []),
      ...(params.viewsPath && fs.existsSync(params.viewsPath) ? await walk(params.viewsPath) : []),
      ...await additionalSources(app, gitignoreFiles)
    ]

    // a page is left as the last build made it only if none of those files have been edited and it would be rendered with the same data as last time
    //
    // the data has to be looked at as well because a model can be a function that gets it from anywhere, such as a database, so it can change without any file roosevelt knows about having been edited
    const comparesData = buildCache.enabled && !beforeWriting // none are left alone when all of them are needed, and with the build cache off there is nothing to compare them with
    const lastData = comparesData && buildCache.isFresh(staticPagesKey, staticPagesSources) ? buildCache.dataOf(staticPagesKey) || {} : {}
    const data = {} // a hash of what each page is rendered with this time

    // the pages this build makes, collected for the build cache
    const staticPagesOutputs = []
    const waiting = [] // the pages that are rendered but not written yet, when something is to be done to all of them first
    let staticPagesFailed = false
    let anyRendered = false

    // node keeps what it requires, so what the models require has to be dropped when it has been edited since, or they would go on being given the data it had then
    dropEditedModules(htmlPath, editedFiles)

    // process each html file
    if (fs.existsSync(htmlPath)) {
      for (const file of await walk(htmlPath)) {
        // filter out irrelevant files
        if (isCandidate(app, file, gitignoreFiles)) {
          try {
            const baseFile = pagePath(app, file)
            if (pagesToRender && !pagesToRender.includes(baseFile)) continue // this rebuild is only for the pages the edited files affect
            if (!isPage(app, file)) continue

            let extension = file.split('.')
            extension = extension[extension.length - 1]

            const renderer = app.get('view: ' + extension)
            if (!renderer) {
              logger.error(`${appName} failed to parse ${file}. There is no view engine for file type "${extension}" registered with the app.`)
              continue
            }

            let modelFile = file.slice(0, file.length - extension.length) + 'js'
            if (!fs.pathExistsSync(modelFile)) modelFile = file.slice(0, file.length - extension.length) + 'json'

            // define model
            let model = {}

            // source from globals first
            model = { ...model, ...app.get('htmlModels')['*'] }

            // then from model files
            if (fs.pathExistsSync(modelFile)) {
              // node keeps what it requires, so a model edited since the last build would otherwise keep handing back the values it had then
              try {
                delete require.cache[require.resolve(modelFile)]
              } catch {
                // nothing to drop, so there is nothing stale to worry about either
              }

              // a model is either the data itself, which is what a json model always is, or a function that returns it, which can be async when the data has to be fetched or read first
              const exported = require(modelFile)
              const modelData = typeof exported === 'function' ? await exported(app) : exported
              if (modelData && typeof modelData === 'object' && !Array.isArray(modelData)) model = { ...model, ...modelData }
              else if (typeof exported === 'function' && modelData == null) {
                // a function that returned nothing adds nothing to the model, which is not a mistake
              } else logger.error(`${appName} failed to load ${modelFile} model. Please ensure that it is coded correctly.`)
            }

            // then from specific constructor-level definitions
            model = { ...model, ...app.get('htmlModels')[path.normalize(file.replace(app.get('htmlPath') + path.sep, ''))] }

            // skip the page if the last build made it from the same data
            model = { ...app.locals, ...model }
            if (comparesData) data[baseFile] = hashData({ ...model, settings: undefined }) // express keeps its settings in its locals, which are not data of the app's, and the ones that matter are set from params, which the build cache compares itself
            if (data[baseFile] && data[baseFile] === lastData[baseFile]) {
              staticPagesOutputs.push(outputPath(app, file, () => {}))
              continue
            }

            // express puts its `view cache` setting on the render options alongside the locals, and view engines read it from there it is always off here: this build can run again while the app is up, and a cache that outlived one build would hand back the template as it was the first time rather than as it is now
            //
            // the express engine contract is `engine(path, options, callback)`, which is all that is relied on here, so any engine express itself would accept can build a page
            //
            // the options are built the way express builds them for res.render, with the app's locals underneath the model. express keeps its settings in app.locals.settings, and engines rely on them: teddy, for one, resolves an include such as layouts/main against settings.views, so a page built without them could not include a layout from the app's views until some request had happened to render one first
            //
            // some engines, such as ejs, also turn their cache on from the `view cache` setting, which express enables in production, so it is switched off in the settings handed over as well as in `cache`
            const html = await promisify(renderer)(baseFile, { ...model, settings: { ...app.locals.settings, 'view cache': false }, cache: false })
            anyRendered = true
            if (beforeWriting) waiting.push({ file, html })
            else await writePage(file, html)
          } catch (e) {
            pageFailed(file, e)
          }
        }
      }
    }

    if (beforeWriting) {
      beforeWriting(waiting)
      for (const { file, html } of waiting) {
        try {
          await writePage(file, html)
        } catch (e) {
          pageFailed(file, e)
        }
      }
    }

    // minifies and validates a page, then writes it unless it is the same as the one that is there
    async function writePage (file, newHtml) {
      // construct destination for rendered html
      const outpath = outputPath(app, file, message => logger.warn(message))
      let content

      // minify the html if minification is enabled
      if (params.minify && params.html.minifier.enable) {
        newHtml = await htmlMinifier(newHtml, minifyOptions)
      }

      // validate the html if the validator is enabled
      let validHtml = true
      let validationErrors = []
      if (params.htmlValidator.enable) {
        const htmlValidatorResult = await expressValidator(newHtml)
        if (htmlValidatorResult.includes('<title>HTML did not pass validation</title>') && htmlValidatorResult.includes('<code class="validatorErrors">')) {
          validHtml = false
          validationErrors = parseValidationErrors(htmlValidatorResult)
        }
      }

      // check if html file already exists
      fsr.ensureDirSync(htmlRenderedOutput)
      if (fs.pathExistsSync(outpath)) {
        content = fs.readFileSync(outpath, 'utf8')
      }

      // check existing file for matching content before writing
      //
      // a page that renders to nothing is still written, so that emptying a page empties what is served rather than leaving the page it used to be
      if (content !== newHtml) {
        fsr.writeFileSync(outpath, newHtml, ['📝', `${appName} writing new HTML file ${outpath}`.green])
        if (!validHtml) {
          if (validationErrors.length) {
            logger.error(`↳ The file has ${validationErrors.length} HTML validation ${validationErrors.length === 1 ? 'error' : 'errors'}:`)
            for (const error of validationErrors) logger.error(`  • ${error.message}${error.line ? ` (line ${error.line}, column ${error.column})` : ''}`)
          } else {
            // the validator reported a failure but its error list could not be read, so fall back to pointing at an external validator
            logger.error(`↳ The file has HTML validation errors. Upload ${outpath} to https://validator.w3.org for details.`)
          }
        }
      }
      staticPagesOutputs.push(outpath)
    }

    // reports a page that could not be made, and goes on with the others
    function pageFailed (file, err) {
      staticPagesFailed = true
      logger.error(`${appName} failed to parse ${file}. Please ensure that it is coded correctly.`)
      logger.error(err)
    }

    // remember the pages for the next build, or render them again next time if any of them failed
    //
    // a page the last build wrote that this one did not, because its source was deleted or is no longer a page, is removed, so it stops being served. this waits for a build in which every page rendered, since a page that failed to render is missing from this build's list without being gone
    //
    // when every page was left as it was, so is what is remembered about them
    if (!pagesToRender) {
      if (staticPagesFailed) buildCache.forget(staticPagesKey)
      else if (anyRendered || !staticPagesOutputs.length) {
        buildCache.removeOutputs(staticPagesKey, staticPagesOutputs, htmlRenderedOutput)
        buildCache.record(staticPagesKey, { outputs: staticPagesOutputs, sources: staticPagesSources, group: 'staticPages', data })
      }
    }
  } finally {
    process.chdir(oldDir)
  }
}

// the pages the generator builds: each file it renders, and the file it writes the page to
//
// this is for anything else that needs to know the site's pages, such as the sitemap, and works them out with the same rules the generator uses, so the two cannot disagree about which files are pages or where they end up
module.exports.pages = async app => {
  const params = app.get('params')
  const htmlPath = app.get('htmlPath')
  if (!params.html.sourcePath || !fs.existsSync(htmlPath)) return []
  const gitignoreFiles = gitignoreScanner(path.join(app.get('appDir'), '.gitignore'))
  const pages = []
  for (const file of await walk(htmlPath)) {
    if (!isCandidate(app, file, gitignoreFiles) || !isPage(app, file)) continue
    const extension = path.extname(file).slice(1)
    if (!app.get('view: ' + extension)) continue // no view engine can render it, which the generator reports when it builds
    pages.push({ file, output: outputPath(app, file, () => {}) })
  }
  return pages
}

// the files in the additional paths the app asked to have watched, less the ones the watcher does not watch in them: what the app would not commit, and what roosevelt writes itself
async function additionalSources (app, gitignoreFiles) {
  const params = app.get('params')
  const sources = []
  for (const additionalPath of params.watchStatics?.additionalPaths || []) {
    const folder = path.resolve(app.get('appDir'), additionalPath)
    if (!fs.existsSync(folder)) continue
    for (const file of fs.statSync(folder).isDirectory() ? await walk(folder) : [folder]) {
      if (path.relative(folder, file).split(path.sep).some(segment => gitignoreFiles.includes(segment))) continue
      if ([params.publicFolder, params.buildFolder].some(skip => file.startsWith(skip + path.sep))) continue
      sources.push(file)
    }
  }
  return sources
}

// drops the edited modules the models in the pages folder require from node's cache, along with the ones in between, so that requiring the models loads them again
//
// anything else they require is left alone, since loading a module again makes a second copy of whatever it sets up, such as a database connection
function dropEditedModules (htmlPath, editedFiles) {
  if (!editedFiles.length || !fs.existsSync(htmlPath)) return
  const realPath = file => fs.existsSync(file) ? fs.realpathSync(file) : file // node keeps modules by their real path
  const edited = editedFiles.map(realPath)
  const models = Object.keys(require.cache).filter(file => file.startsWith(realPath(htmlPath) + path.sep))
  const outdated = new Set(models.flatMap(localModules).filter(file => localModules(file).some(required => edited.includes(required))))
  for (const file of outdated) delete require.cache[file]
}

// a hash of what a page is rendered with, for telling whether rendering it again would make any difference, or null when there is no telling: something with code in it, such as a function, can do something different every time it is used, and something that contains itself has no end
function hashData (data) {
  try {
    const text = JSON.stringify(data, function (key, value) {
      const original = this[key] // what it was before any toJSON function of its own was applied to it, which dates have
      if (typeof original === 'function' || typeof original === 'symbol') throw new TypeError('not plain data')
      if (original && typeof original === 'object' && ![Object.prototype, Array.prototype, Date.prototype, null].includes(Object.getPrototypeOf(original))) throw new TypeError('not plain data')
      return typeof value === 'number' && !Number.isFinite(value) ? String(value) : value // json has no way to write these, and makes them all null
    })
    return crypto.createHash('sha1').update(text).digest('hex')
  } catch {
    return null
  }
}

// a file in the pages folder that is worth looking at at all: not a folder, and not something the app would not commit
//
// a file can disappear between the folder being listed and it being looked at, such as the temporary file an editor writes while saving, and one that is gone is not a candidate rather than a reason for the whole build to fail
function isCandidate (app, file, gitignoreFiles) {
  if (file === '.' || file === '..' || gitignoreFiles.includes(path.basename(file)) || gitignoreFiles.includes(file)) return false
  try {
    return !fs.lstatSync(file).isDirectory()
  } catch (err) {
    if (err.code === 'ENOENT') return false
    throw err
  }
}

// a page's path relative to the pages folder, which is what the allowlist and blocklist params are matched against and what a rebuild names the pages it wants rendered by
//
// it uses forward slashes on every platform, since those params are globs in which a backslash escapes the character after it, so a nested page on windows would never match them otherwise
function pagePath (app, file) {
  return file.replace(app.get('params').html.sourcePath + path.sep, '').replaceAll('\\', '/')
}

// a candidate that is a page to build: allowed by the allowlist and blocklist, not a model file, and not opted out with a roosevelt-blocklist comment on its first line
function isPage (app, file) {
  const { allowlist, blocklist } = app.get('params').html
  const baseFile = pagePath(app, file)

  // skip this file if it's not on the allowlist but only if an allowlist exists
  //
  // also skip it if it's on the blocklist
  if ((allowlist && allowlist.length > 0 && !wildcardMatch(baseFile, allowlist)) || (blocklist && blocklist.length > 0 && wildcardMatch(baseFile, blocklist))) return false

  const extension = path.extname(file).slice(1)
  if (extension === 'js' || extension === 'json') return false

  let fileComment
  try {
    fileComment = fs.readFileSync(file, 'utf8').trim().split('\n')[0]
  } catch (err) {
    if (err.code === 'ENOENT') return false // gone since the folder was listed, the same as in isCandidate
    throw err
  }
  if (fileComment.includes('roosevelt-blocklist')) return false
  return true
}

// where the page built from a file is written, which the folderPerPage param decides
//
// warn is told when folderPerPage is set to something it cannot apply, in which case the page is written where it would be without it
function outputPath (app, file, warn) {
  const params = app.get('params')
  const appName = app.get('appName')
  const htmlPath = app.get('htmlPath')
  const htmlRenderedOutput = app.get('htmlRenderedOutput')
  const { name, dir } = path.parse(file)

  // the default destination, which the folderPerPage param may override below
  let outpath = path.join(htmlRenderedOutput, dir.replace(htmlPath, ''), `${name}.html`)
  if (params.html.folderPerPage) {
    if (params.html.folderPerPage === true) outpath = path.join(htmlRenderedOutput, dir.replace(htmlPath, ''), `${name}/${name}.html`)
    else if (typeof params.html.folderPerPage === 'string') {
      if (params.html.folderPerPage.includes('/')) warn(`${appName} failed to apply \`folderPerPage\` param because it is an improperly formatted string. Please ensure that it is set correctly.`)
      else {
        // check if the name of the file is already the name of the folderPerPage value (e.g. index.html)
        if (params.html.folderPerPage.slice(0, -5) === name) outpath = path.join(htmlRenderedOutput, dir.replace(htmlPath, ''), `${params.html.folderPerPage}`)
        else outpath = path.join(htmlRenderedOutput, dir.replace(htmlPath, ''), `${name}/${params.html.folderPerPage}`)
      }
    } else warn(`${appName} failed to apply \`folderPerPage\` param because it is neither a boolean nor a string. Please ensure that it is set correctly.`)
  }
  return outpath
}

// express-html-validator hands back a rendered error page rather than a list of what went wrong, so the errors it embedded in that page are read back out of it
//
// each error occupies two lines: the message, then "At line N, column M"
//
// returns an empty array if the page cannot be read, which leaves the caller to fall back to a generic message rather than claiming there were no errors
function parseValidationErrors (validatorPage) {
  const errorBlock = validatorPage.match(/<code class="validatorErrors">([\s\S]*?)<\/code>/)
  if (!errorBlock) return []

  const errors = []
  const lines = unescapeHtml(errorBlock[1]).split('\n')
  for (let i = 0; i < lines.length; i++) {
    const message = lines[i].trim()
    if (!message) continue

    const position = (lines[i + 1] || '').match(/^At line (\d+), column (\d+)$/)
    if (position) {
      errors.push({ message, line: position[1], column: position[2] })
      i++ // the position line has been consumed
    } else errors.push({ message })
  }
  return errors
}

// the validator escapes its messages for display in the error page, so they are unescaped again for the console
//
// the ampersand is done last so that an escaped entity is not unescaped twice
function unescapeHtml (string) {
  return string
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}
