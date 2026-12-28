// lists the files in a folder that match a glob and none of the globs in the blocklist, as sorted relative paths
const fs = require('fs')
const path = require('path')

module.exports = (pattern, folder, blocklist) => fs.globSync(pattern, { cwd: folder, exclude: [...blocklist], withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)))
  .sort()
