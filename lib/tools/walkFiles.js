// lists every file under a directory, as absolute paths
//
// this does not use the recursive option of readdir because of what it does with symlinks: it lists one that leads to a directory as if it were a file, along with everything in that directory, and it follows one that leads back to a directory it is in over and over, until node gives up on it and bun throws an error
//
// a symlink that leads nowhere is listed, so that whatever goes on to read it can report it
//
// the list is sorted so that a build does not depend on the order a filesystem happens to hand its entries back in, which differs between machines
const fs = require('fs-extra')
const path = require('path')

// above is the real path of every directory this one is in
function walk (dir, above = []) {
  const realPath = fs.realpathSync(dir)
  if (above.includes(realPath)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    return leadsToDirectory(file, entry) ? walk(file, [...above, realPath]) : [file]
  })
}

function leadsToDirectory (file, entry) {
  if (!entry.isSymbolicLink()) return entry.isDirectory()
  try {
    return fs.statSync(file).isDirectory()
  } catch {
    return false
  }
}

module.exports = async dir => walk(dir).sort()

module.exports.sync = dir => walk(dir).sort()
