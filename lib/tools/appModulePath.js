// makes the app's own folders requirable by name, so that a controller can `require('models/dataModel')`
const { Module } = require('module')
const path = require('path')

const searchPaths = []

// whether code in a folder can require from the search paths. code in node_modules cannot, unless the app itself is in there
function canSearch (from) {
  for (let dir = from; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (searchPaths.includes(dir)) return true
    if (path.basename(dir) === 'node_modules') return false
  }
  return true
}

// node calls this to list the folders a module's requires are searched for in
const nodeModulePaths = Module._nodeModulePaths
Module._nodeModulePaths = function (from) {
  const paths = nodeModulePaths.call(this, from)
  return canSearch(from) ? paths.concat(searchPaths) : paths
}

// bun does not call that, so there the search paths are tried when a require finds nothing
if (process.versions.bun) {
  const resolveFilename = Module._resolveFilename
  Module._resolveFilename = function (request, parent, isMain, options) {
    try {
      return resolveFilename.call(this, request, parent, isMain, options)
    } catch (err) {
      const isPath = /^\.{0,2}[\\/]|^\.{1,2}$/.test(request) || path.isAbsolute(request)
      if (isPath || options?.paths || !parent?.filename || !canSearch(path.dirname(parent.filename))) throw err
      for (const dir of searchPaths) {
        try {
          return resolveFilename.call(this, path.join(dir, request), parent, isMain, options)
        } catch {}
      }
      throw err
    }
  }
}

// adds a folder to the search paths
function addPath (dir) {
  dir = path.normalize(dir)
  if (searchPaths.includes(dir)) return
  searchPaths.push(dir)

  // the files that are already loaded, such as the entry point and the config file, had their lists made then, so those are extended here
  for (const loaded of Object.values(require.cache)) {
    if (Array.isArray(loaded?.paths) && !loaded.paths.includes(dir) && canSearch(path.dirname(loaded.filename))) loaded.paths.push(dir)
  }
}

module.exports = { addPath }
