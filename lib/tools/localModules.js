const path = require('path')

// a module and every module of the app's own it requires, followed down through what those require too, leaving out anything in node_modules
//
// this is read from node's require cache, so it finds what the module required the last time it was loaded, which is what has to be dropped from the cache for it to load again, and then, once loaded again, what it requires now
module.exports = file => {
  const found = new Set([file])
  const visit = mod => {
    for (const child of mod?.children || []) {
      if (found.has(child.filename) || child.filename.split(path.sep).includes('node_modules')) continue
      found.add(child.filename)
      visit(child)
    }
  }
  visit(require.cache[file])
  return [...found]
}
