// renders the static pages
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { promisify } = require('util')
const { firstLine, forwardSlashes, isFolder, isInside } = require('./tools/files')
const gitignoreScanner = require('./tools/gitignoreScanner')
const localModules = require('./tools/localModules')
const walk = require('./tools/walkFiles')
const wildcardMatch = require('./tools/wildcardMatch')

// wanted lists the names of the pages to render, or is undefined to render all of them. editedFiles lists the files that were edited
//
// beforeWriting is called with every page as { file, html } once they are all rendered, so that it can change their html before any of them is written
module.exports = async (app, { pages: wanted, files: editedFiles = [], beforeWriting } = {}) => {
  if (beforeWriting) wanted = undefined // it needs all of the pages
  if (wanted?.length === 0) return

  const params = app.get('params')
  const { sourcePath, folderPerPage, minifier } = params.html
  const models = app.get('htmlModels')
  const logger = app.get('logger')
  const appName = app.get('appName')
  const fsr = require('./tools/fsr')(app)
  const buildCache = app.get('buildCache')
  const isIgnored = gitignoreScanner(app.get('appDir'))
  const validate = params.htmlValidator.enable && require('express-html-validator')(params.htmlValidator)

  if (typeof folderPerPage === 'string' && folderPerPage.includes('/')) logger.warn(`${appName} failed to apply \`folderPerPage\` param because it is an improperly formatted string. Please ensure that it is set correctly.`)
  else if (folderPerPage && !['string', 'boolean'].includes(typeof folderPerPage)) logger.warn(`${appName} failed to apply \`folderPerPage\` param because it is neither a boolean nor a string. Please ensure that it is set correctly.`)

  // pages are rendered from inside the pages folder, so that templates can include each other by their path in it
  const cwd = process.cwd()
  if (fs.existsSync(sourcePath)) process.chdir(sourcePath)
  try {
    // the pages have one build cache entry between them. view engines do not say which templates a page included, so every file a page could be made from is a source of all of them
    const key = path.join(params.buildFolder, 'staticPages')
    const additionalFiles = (params.watchStatics.additionalPaths || []).flatMap(additionalPath => {
      const folder = path.resolve(app.get('appDir'), additionalPath)
      const files = isFolder(folder) ? walk(folder) : [folder]
      return files.filter(file => !isIgnored(file, folder) && ![params.unversionedPublic, params.buildFolder].some(built => isInside(file, built)))
    })
    const sources = [...walk(sourcePath), ...walk(params.viewsPath), ...additionalFiles]

    // a page is skipped if none of the sources changed and it would be rendered with the same data as last time, since a model can be a function that gets its data from anywhere
    const comparesData = buildCache.enabled && !beforeWriting
    const lastData = (comparesData && buildCache.isFresh(key, sources) && buildCache.dataOf(key)) || {}
    const data = {} // a hash of the data each page is rendered with

    // node keeps the modules it loads, so drop the edited ones that the models require and the ones in between. any others are left alone, since they could have set up something there should only be one of, such as a database connection
    const realPath = file => fs.existsSync(file) ? fs.realpathSync(file) : file // node keeps modules by their real path
    const edited = editedFiles.map(realPath)
    const realSourcePath = realPath(sourcePath)
    const loaded = Object.keys(require.cache).filter(file => isInside(file, realSourcePath)).flatMap(localModules)
    for (const file of new Set(loaded)) if (localModules(file).some(required => edited.includes(required))) delete require.cache[file]

    // whether one of the app's view engines could not be loaded, which makes the pages it would have rendered count as failed
    const isEngineMissing = params.viewEngine !== 'none' && [].concat(params.viewEngine ?? []).some(viewEngine => !app.get(`view: ${String(viewEngine).split(':')[0].trim()}`))

    const outputs = []
    const waiting = [] // the pages that are written after beforeWriting is called
    let hasRendered = false
    let hasFailed = false

    function reportFailure (file, err) {
      hasFailed = true
      logger.error(`${appName} failed to parse ${file}. Please ensure that it is coded correctly.`)
      logger.error(err)
    }

    // minifies a page, then writes it and reports what is invalid about it if it is different from the one that is there
    async function writePage ({ output, html }) {
      if (params.minify && minifier.enable) html = await require('html-minifier-terser').minify(html, minifier.options)
      outputs.push(output)
      fsr.ensureDirSync(params.html.output)
      if (!fsr.writeFileSync(output, html, `${appName} writing new HTML file ${output}`) || !validate) return

      // the validator returns valid html as it is, or a page that lists the errors in it, each followed by a line with its position
      const report = await validate(html)
      if (report === html) return
      const [, list = ''] = report.match(/<code class="validatorErrors">([\s\S]*?)<\/code>/) || []
      const text = list.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#34;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')
      const errors = [...text.matchAll(/^\s*(\S[\s\S]*?)\nAt line (\d+), column (\d+)$/gm)]
      logger.error(`↳ The file has ${errors.length} HTML validation ${errors.length === 1 ? 'error' : 'errors'}:`)
      for (const [, message, line, column] of errors) logger.error(`  • ${message} (line ${line}, column ${column})`)
    }

    for (const { file, name, output, render } of listPages(app, wanted)) {
      if (!fs.existsSync(file)) continue // deleted since the pages were listed
      if (!render) {
        if (isEngineMissing) hasFailed = true
        logger.error(`${appName} failed to parse ${file}. There is no view engine for file type "${path.extname(file).slice(1)}" registered with the app.`)
        continue
      }

      try {
        // merge the data for every page, the page's model file, and the data for this page
        let model = { ...models['*'] }
        const modelFile = ['.js', '.json'].map(ext => file.slice(0, -path.extname(file).length) + ext).find(fs.existsSync)
        if (modelFile) {
          delete require.cache[require.resolve(modelFile)] // load it again in case it was edited
          const exported = require(modelFile)
          const result = typeof exported === 'function' ? await exported(app) : exported
          if (result && typeof result === 'object' && !Array.isArray(result)) model = { ...model, ...result }
          else if (typeof exported !== 'function' || result != null) logger.error(`${appName} failed to load ${modelFile} model. Please ensure that it is coded correctly.`) // a function can return nothing
        }
        model = { ...app.locals, ...model, ...(models[name] || models[path.normalize(name)]) }

        // hash the data, or note that there is no telling whether it changed if it contains itself or anything that is not plain data, such as a function
        if (comparesData) {
          try {
            const text = JSON.stringify({ ...model, settings: undefined }, function (key, value) {
              const original = this[key] // value is what the original's own toJSON method returned if it has one, such as a date
              if (['function', 'symbol'].includes(typeof original) || (original && typeof original === 'object' && ![Object.prototype, Array.prototype, Date.prototype, null].includes(Object.getPrototypeOf(original)))) throw new TypeError('not plain data')
              return typeof value === 'number' && !Number.isFinite(value) ? String(value) : value // json has no infinity or nan
            })
            data[name] = crypto.createHash('sha1').update(text).digest('hex')
          } catch {
            data[name] = null
          }
          if (data[name] && data[name] === lastData[name]) {
            outputs.push(output)
            continue
          }
        }

        // view engines can need express's settings, such as to find a layout in the views folder. templates are never cached, since they can be edited between builds
        const html = await promisify(render)(name, { ...model, settings: { ...app.locals.settings, 'view cache': false }, cache: false })
        hasRendered = true
        if (beforeWriting) waiting.push({ file, output, html })
        else await writePage({ output, html })
      } catch (err) {
        reportFailure(file, err)
      }
    }

    beforeWriting?.(waiting)
    for (const page of waiting) {
      try {
        await writePage(page)
      } catch (err) {
        reportFailure(page.file, err)
      }
    }

    // remember the pages for the next build, and delete the ones that are gone. a page that failed is not gone, so this waits for a build in which none do
    const group = 'staticPages'
    if (wanted || hasFailed) buildCache.addOutputs(key, { outputs, group })
    if (wanted) return
    if (hasFailed) buildCache.forget(key)
    else if (hasRendered || !outputs.length) {
      buildCache.removeOutputs(key, outputs, params.html.output)
      buildCache.record(key, { outputs, sources, group, data })
    }
  } finally {
    process.chdir(cwd)
  }
}

// lists the static pages, or the wanted ones, each with its file, its name, where it is written, and the view engine that renders it
//
// a page's name is its path in the pages folder, with forward slashes on every platform
function listPages (app, wanted) {
  const { sourcePath, allowlist, blocklist, folderPerPage } = app.get('params').html
  const isIgnored = gitignoreScanner(app.get('appDir'))

  return walk(sourcePath).map(file => {
    const name = forwardSlashes(path.relative(sourcePath, file))
    const { dir, name: title, ext } = path.parse(name)
    let outputName = `${title}.html`
    if (folderPerPage === true) outputName = `${title}/${title}.html`
    else if (folderPerPage && typeof folderPerPage === 'string' && !folderPerPage.includes('/') && folderPerPage !== outputName) outputName = `${title}/${folderPerPage}`
    return { file, name, output: path.join(app.get('htmlRenderedOutput'), dir, outputName), render: app.get(`view: ${ext.slice(1)}`) }
  }).filter(({ file, name }) => {
    if (wanted && !wanted.includes(name)) return false
    if (isIgnored(file) || ['.js', '.json'].includes(path.extname(file))) return false // js and json files are models
    if ((allowlist?.length && !wildcardMatch(name, allowlist)) || (blocklist?.length && wildcardMatch(name, blocklist))) return false
    return fs.existsSync(file) && !firstLine(file)?.includes('roosevelt-blocklist')
  })
}

// lists the static pages that can be rendered, for anything else that needs to know what they are
module.exports.pages = app => listPages(app).filter(({ render }) => render)
