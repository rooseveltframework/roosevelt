// lists every file in a folder and the folders inside it, as sorted absolute paths. a folder that does not exist has none
//
// symlinks to folders are followed unless followSymlinks is false, except for one that leads back to a folder it is in. a symlink that leads nowhere is listed
const fs = require('fs')
const path = require('path')
const { isFolder } = require('./files')

module.exports = (dir, { followSymlinks = true } = {}) => {
  // above is the real path of every folder this one is in
  function walk (dir, above) {
    const realPath = fs.realpathSync(dir)
    if (above.includes(realPath)) return []
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(dir, entry.name)
      return entry.isDirectory() || (followSymlinks && entry.isSymbolicLink() && isFolder(file)) ? walk(file, [...above, realPath]) : [file]
    })
  }

  return fs.statSync(dir, { throwIfNoEntry: false }) ? walk(dir, []).sort() : []
}
