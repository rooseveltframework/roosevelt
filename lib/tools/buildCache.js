// remembers which files each static file was built from, so that the next build can skip the ones that did not change
//
// files are compared by their contents
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { fileURLToPath } = require('url')
const { isDeepStrictEqual } = require('util')
const { isInside, readJson, writeFile } = require('./files')

module.exports = app => {
  const params = app.get('params')
  const logger = app.get('logger')
  const appName = app.get('appName')
  const cacheFile = path.join(params.buildFolder, 'buildCache.json')
  const cache = { appDir: params.appDir, artifacts: {} }
  let dirty = false

  // a hash of everything apart from the source files that can change what gets built. functions are included as text
  let fingerprint
  if (params.incrementalBuilds && params.makeBuildArtifacts) {
    try {
      fingerprint = crypto.createHash('sha1').update(JSON.stringify({
        roosevelt: require('../../package.json').version,
        appVersion: app.get('appVersion'),
        params
      }, (key, value) => {
        if (typeof value === 'function') return `[function]${value}`
        if (value instanceof RegExp) return `[regexp]${value}`
        return value
      })).digest('hex')
    } catch {
      // params that cannot be turned into text switch the cache off, since there is no telling when they change
    }
  }
  const enabled = !!fingerprint

  if (enabled) {
    try {
      const loaded = readJson(cacheFile)
      const entries = Object.values(loaded.artifacts)

      // a cache that was copied along with an app's folder is ignored, since it lists the original app's files. roosevelt 0.34.9 and below did not note the folder, so the files are checked instead
      const isForThisApp = loaded.appDir ? loaded.appDir === params.appDir : entries.every(entry => Object.keys(entry.outputs).every(output => isInside(output, params.appDir)))
      if (isForThisApp) {
        cache.artifacts = loaded.artifacts

        // a config change makes every entry stale, but they are kept as the record of which files roosevelt wrote
        if (loaded.fingerprint !== fingerprint) {
          for (const entry of entries) entry.stale = true
          dirty = true
        }
      }
    } catch {
      // a missing or unreadable cache means everything gets built
    }
    cache.fingerprint = fingerprint
  }

  // the key an entry is stored under: an absolute path, or a name such as js:bundle:0. a single letter followed by a colon is a windows drive
  function keyOf (key) {
    return /^[a-z][a-z0-9-]+:/i.test(key) ? key : path.resolve(key)
  }

  // a hash of a file's contents, or null if it cannot be read
  function hashFile (file) {
    try {
      return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex')
    } catch {
      return null
    }
  }

  // sorts a list of paths and file urls, leaving out folders and anything else that is not a readable file
  function filesIn (list) {
    const files = new Set()
    for (const item of [].concat(list)) {
      try {
        const file = item instanceof URL || item.startsWith('file://') ? fileURLToPath(item) : path.resolve(item)
        if (fs.statSync(file).isFile()) files.add(file)
      } catch {}
    }
    return [...files].sort()
  }

  // the path to an output once any symlinked folders above it are followed
  function realOutput (file) {
    const dir = path.dirname(file)
    return path.join(fs.existsSync(dir) ? fs.realpathSync(dir) : dir, path.basename(file))
  }

  // whether the files of an entry are all as they were. when a list of sources is given, it has to be the same list too
  function isFresh (key, sources) {
    const entry = cache.artifacts[keyOf(key)]
    if (!entry || entry.stale) return false
    if (sources && !isDeepStrictEqual(filesIn(sources), Object.keys(entry.sources).sort())) return false
    return [entry.outputs, entry.sources].every(files => Object.entries(files).every(([file, hash]) => hash && hash === hashFile(file)))
  }

  const hashesOf = files => Object.fromEntries(files.map(file => [file, hashFile(file)]))

  // remembers what a static file was built from
  //
  // outputs lists the files that were written, group names the kind of file for prune(), and data is anything else to give back from dataOf()
  function record (key, { outputs = key, sources, group, data }) {
    if (!enabled) return
    const entry = { outputs: hashesOf(filesIn(outputs).map(realOutput)), sources: hashesOf(filesIn(sources)), group, data }
    if (!Object.keys(entry.outputs).length || !Object.keys(entry.sources).length) return forget(key) // with nothing to compare, it has to be built every time
    cache.artifacts[keyOf(key)] = entry
    dirty = true
  }

  // remembers files that were written for an entry by a build that did not make all of them, so that removeOutputs() can delete them later
  function addOutputs (key, { outputs, group }) {
    if (!enabled) return
    const entry = cache.artifacts[keyOf(key)] ??= { outputs: {}, sources: {}, group }
    const added = hashesOf(filesIn(outputs).map(realOutput))
    if (Object.entries(added).every(([file, hash]) => entry.outputs[file] === hash)) return
    Object.assign(entry.outputs, added)
    entry.stale = true
    dirty = true
  }

  // the data recorded with an entry
  function dataOf (key) {
    return cache.artifacts[keyOf(key)]?.data
  }

  // makes an entry stale so that it is built again next time
  function forget (key) {
    const entry = cache.artifacts[keyOf(key)]
    if (!entry || entry.stale) return
    entry.stale = true
    dirty = true
  }

  // deletes the outputs of an entry that are not in the keep list
  //
  // within is the folder the outputs are in, and any folder inside it that this leaves empty is deleted too
  function removeOutputs (key, keep, within) {
    const entry = cache.artifacts[keyOf(key)]
    if (!entry?.group) return // entries from older versions of roosevelt have no group, and could list files it did not write
    const kept = keep.map(realOutput)
    for (const [output, hash] of Object.entries(entry.outputs)) {
      if (kept.includes(output)) continue
      delete entry.outputs[output]
      dirty = true

      // a file is left alone if it changed since roosevelt wrote it, if another entry writes it, or if a folder above it was replaced with a symlink, which would lead to a file roosevelt did not write
      if (!hash || hash !== hashFile(output) || output !== realOutput(output)) continue
      if (Object.values(cache.artifacts).some(other => Object.hasOwn(other.outputs, output))) continue

      try {
        fs.rmSync(output)
        logger.info('🗑️', logger.style('yellow', `${appName} removing ${output}, which is no longer built from anything`))
        const boundary = within ? fs.realpathSync(within) : path.dirname(output)
        for (let dir = path.dirname(output); dir.startsWith(boundary + path.sep); dir = path.dirname(dir)) fs.rmdirSync(dir)
      } catch {
        // the file could not be deleted, or a folder still has something in it
      }
    }
  }

  // deletes the outputs of every entry in a group whose key is not in the live list, and the entries with them
  function prune (group, live, within) {
    const liveKeys = live.map(keyOf)
    for (const [key, entry] of Object.entries(cache.artifacts)) {
      if (entry.group !== group || liveKeys.includes(key)) continue
      removeOutputs(key, [], within)
      delete cache.artifacts[key]
      dirty = true
    }
  }

  function save () {
    if (!dirty) return
    try {
      writeFile(cacheFile, JSON.stringify(cache))
      dirty = false
    } catch {
      logger.warn(`${appName} failed to write the incremental build cache to ${cacheFile}. The next build will regenerate all static files.`)
    }
  }

  return { enabled, isFresh, record, addOutputs, dataOf, forget, removeOutputs, prune, save }
}
