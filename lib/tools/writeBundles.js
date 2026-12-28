// writes the js files that the clientViews and clientControllers params ask for
const path = require('path')
const { firstLine, forwardSlashes } = require('./files')
const matchingFiles = require('./matchingFiles')
const walk = require('./walkFiles')

// kind names what is in the bundles, folder is where the files in them come from, output is where the bundles go, and contentsOf gets the code of a bundle from a list of files, which are relative to the folder
module.exports = async (app, { kind, folder, output, params, contentsOf }) => {
  if (!params.enable) return
  const fsr = require('./fsr')(app)
  const buildCache = app.get('buildCache')
  const logger = app.get('logger')

  // these are copies because the comments found below are added to them
  const bundles = Object.fromEntries(Object.entries(params.allowlist || {}).map(([name, globs]) => [name, [].concat(globs)]))
  const blocklist = new Set(params.blocklist)

  // a comment on the first line of a file can add it to a bundle or keep it out of all of them
  for (const file of walk(folder)) {
    const name = forwardSlashes(path.relative(folder, file))
    const comment = firstLine(file)
    const bundle = comment?.match(/roosevelt-allowlist\s*([\w\-/.]*[\w/.])/)?.[1]
    if (comment?.includes('roosevelt-blocklist') ?? true) blocklist.add(name)
    else if (bundle) (bundles[bundle] ??= []).push(name)
  }

  if (params.exposeAll && !Object.keys(bundles).length) bundles[params.defaultBundle] = ['**/**']

  for (const [name, globs] of Object.entries(bundles)) {
    const bundle = path.join(output, name)
    try {
      const files = matchingFiles(globs, folder, blocklist)
      const sources = files.map(file => path.join(folder, file))
      if (buildCache.isFresh(bundle, sources)) continue
      fsr.writeFileSync(bundle, `/* Do not edit; generated automatically by Roosevelt */\n\n${await contentsOf(files)}`, `${app.get('appName')} writing new JS file ${bundle}`)
      buildCache.record(bundle, { sources })
    } catch (err) {
      logger.error(`Failed to create ${kind} bundle ${bundle}:`)
      logger.error(err)
    }
  }
}
