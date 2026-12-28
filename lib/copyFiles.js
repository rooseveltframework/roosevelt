// makes the copies listed in the copy param
const fs = require('fs')
const path = require('path')
const { isFolder } = require('./tools/files')
const { copy } = require('./tools/folderCopy')
const walk = require('./tools/walkFiles')

module.exports = app => {
  const params = app.get('params')
  const logger = app.get('logger')
  const buildCache = app.get('buildCache')
  const live = [] // the build cache keys of the copies that are still wanted

  for (const entry of params.copy) {
    const source = path.resolve(app.get('appDir'), entry.source)
    const dest = path.resolve(app.get('appDir'), entry.dest)
    if (!fs.existsSync(source)) {
      logger.error(`Copy source "${source}" does not exist. Skipping copy.`)
      continue
    }

    const key = `copy:${source}:${dest}`
    live.push(key)

    // skip it if nothing on either side has changed since the last build
    const sources = isFolder(source) ? walk(source, { followSymlinks: false }) : [source]
    if (buildCache.isFresh(key, sources)) continue

    try {
      copy(source, dest)
      const outputs = sources.map(file => path.join(dest, path.relative(source, file)))
      buildCache.removeOutputs(key, outputs, dest) // copies of files that are gone from the source
      buildCache.record(key, { outputs, sources, group: 'copy' })
      logger.info('📁', logger.style('cyan', `${app.get('appName')} copying `) + logger.style('yellow', source) + logger.style('cyan', ' to ') + logger.style('yellow', dest))
    } catch (err) {
      buildCache.forget(key)
      live.push(dest) // the key used by roosevelt 0.34.9 and below
      logger.error(`Error copying ${source} to ${dest}: ${err.message}`)
    }
  }

  // remove what was copied from a source that is gone or is no longer listed
  buildCache.prune('copy', live, params.publicFolder)
}
