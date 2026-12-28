// rebuilds the static files when a file they are built from is edited, then reloads the browser
//
// controllers and models are not watched, since the app has to be restarted to load them again
const fs = require('fs')
const path = require('path')
const { isInside } = require('./tools/files')
const gitignoreScanner = require('./tools/gitignoreScanner')

module.exports = app => {
  const params = app.get('params')
  if (app.get('env') !== 'development' || !params.makeBuildArtifacts || !params.watchStatics.enable) return
  const logger = app.get('logger')
  const appName = app.get('appName')
  const appDir = app.get('appDir')
  const isIgnored = gitignoreScanner(appDir)

  // the folders the static files are built from, leaving out any that is inside another, since watching a folder covers everything in it
  const folders = [params.staticsRoot, params.html.sourcePath, params.css.sourcePath, params.js.sourcePath, params.viewsPath, ...params.watchStatics.additionalPaths || []].map(dir => path.resolve(appDir, dir)).filter(fs.existsSync)
  const watched = new Set(folders.filter(dir => !folders.some(other => other !== dir && isInside(dir, other))))

  const watchers = []
  const edited = new Set()
  let debounce
  let isRebuilding = false
  let isStopped = false

  for (const dir of watched) {
    try {
      const watcher = fs.watch(dir, { recursive: true }, (event, file) => {
        if (!file) return
        const changed = path.join(dir, file)
        if ([params.unversionedPublic, params.buildFolder].some(built => isInside(changed, built)) || isIgnored(changed, dir)) return // rebuilding for a file roosevelt writes would never end
        edited.add(changed)
        clearTimeout(debounce)
        debounce = setTimeout(rebuild, params.watchStatics.debounce) // saving one file can report several events
      })
      watcher.on('error', err => logger.warn(`${appName} stopped watching ${dir} for changes, so its static files will not be rebuilt as you edit them until the app restarts: ${err.message}`)) // windows reports one when a watched folder is deleted
      watchers.push(watcher)
    } catch (err) {
      logger.warn(`${appName} could not watch ${dir} for changes, so its static files will not be rebuilt as you edit them: ${err.message}`) // most likely the platform's limit on how many files can be watched
    }
  }
  if (!watchers.length) return

  // closing the watchers also cancels a rebuild that is waiting for its debounce to run out
  watchers.push({
    close () {
      isStopped = true
      clearTimeout(debounce)
    }
  })
  app.set('staticsWatchers', watchers)
  logger.info('👀', logger.style('cyan', `${appName} is watching for changes to the files your static files are built from`))

  async function rebuild () {
    if (isStopped || isRebuilding || !edited.size) return
    isRebuilding = true
    const files = [...edited]
    edited.clear()
    logger.info('🔄', logger.style('cyan', `${appName} rebuilding static files because ${files.length === 1 ? `${files[0]} changed` : `${files.length} files changed`}`))

    try {
      await require('./buildStatics')(app, { pages: pagesAffectedBy(app, files), files })
      app.get('sitemap').refresh()
      await app.get('sitemap').write()

      // fire user-defined onStaticsRebuilt event
      if (typeof params.onStaticsRebuilt === 'function') await params.onStaticsRebuilt(app, files)

      reloadBrowsers(app)
    } catch (err) {
      logger.error(`${appName} failed to rebuild its static files: ${err.message}`)
      logger.error(err)
    }

    isRebuilding = false
    rebuild() // more files could have been edited in the meantime
  }
}

// lists the names of the static pages the edited files affect, or returns undefined if they could affect any of them
function pagesAffectedBy (app, files) {
  const params = app.get('params')
  const generator = require.resolve('./preprocessStaticPages')
  const affected = new Set()
  let pages

  // the folders outside the pages folder, and whether pages can be built from what is in them
  const folders = [
    ...[params.viewsPath, ...params.watchStatics.additionalPaths || []].map(dir => ({ dir: path.resolve(app.get('appDir'), dir), feedsPages: true })),
    ...[params.staticsRoot, params.css.sourcePath, params.js.sourcePath].map(dir => ({ dir, feedsPages: false }))
  ]

  for (const file of files) {
    if (!isInside(file, params.html.sourcePath)) {
      const [deepest] = folders.filter(({ dir }) => isInside(file, dir)).sort((a, b) => b.dir.length - a.dir.length)
      if (deepest && !deepest.feedsPages) continue
      return undefined
    }

    // a model affects the pages beside it that have the same name. anything that is not a page or a model of one, such as a layout, could be used by any page, and so could something that was deleted
    const isModel = ['.js', '.json'].includes(path.extname(file))
    const withoutExtension = file => file.slice(0, file.length - path.extname(file).length)
    pages ??= require(generator).pages(app)
    const found = pages.filter(page => isModel ? withoutExtension(page.file) === withoutExtension(file) : page.file === file)
    if (!found.length || !fs.existsSync(file)) return undefined

    // a model that another module requires could be used by any page too
    if (isModel) {
      const realPath = fs.realpathSync(file) // node keeps modules by their real path
      if (Object.values(require.cache).some(mod => mod.filename !== generator && mod.children?.some(child => child.filename === realPath))) return undefined
    }
    for (const page of found) affected.add(page.name)
  }

  return [...affected]
}

// reloads the app in the browser by closing the sockets of the reload script, which reloads the page when that happens
function reloadBrowsers (app) {
  const sockets = app.get('reloadSockets')
  if (!sockets) return
  for (const socket of sockets) socket.destroy()
  sockets.clear()
}

module.exports.pagesAffectedBy = pagesAffectedBy
module.exports.reloadBrowsers = reloadBrowsers
