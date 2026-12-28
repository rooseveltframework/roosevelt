// lists a module and every module it requires, directly or not, leaving out anything in node_modules
//
// this reads node's require cache, so it lists what they required the last time they were loaded
const path = require('path')

module.exports = file => {
  const found = new Set([file])
  ;(function visit (mod) {
    for (const child of mod?.children || []) {
      if (found.has(child.filename) || child.filename.split(path.sep).includes('node_modules')) continue
      found.add(child.filename)
      visit(child)
    }
  })(require.cache[file])
  return [...found]
}
