// copies the app's files and folders
const fs = require('fs')
const path = require('path')
const { isFolder, isInside } = require('./files')
const walk = require('./walkFiles')

// copies a file, or a folder and everything in it, replacing any file already at the destination
//
// copySymlink makes the copy of a symlink, which by default has the same text as the original
function copy (source, dest, copySymlink = (original, copied) => fs.symlinkSync(fs.readlinkSync(original), copied)) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const realSource = fs.realpathSync(source)
  const realDest = path.join(fs.realpathSync(path.dirname(dest)), path.basename(dest))
  if (isInside(realDest, realSource)) throw new Error(`${dest} cannot be a copy of ${source} because it is the same place or is inside it`)

  ;(function copyEntry (original, copied) {
    const stats = fs.lstatSync(original, { bigint: true })
    const existing = fs.lstatSync(copied, { bigint: true, throwIfNoEntry: false })
    const isMerge = existing?.isDirectory()
    if (existing?.ino === stats.ino && existing.dev === stats.dev) return // both are the same file, so deleting one could delete the other
    if (isMerge && !stats.isDirectory()) throw new Error(`${copied} is a folder and ${original} is not`)

    // a symlink at the destination is deleted too, since writing through it could edit the source
    if (existing && !isMerge) fs.unlinkSync(copied)

    if (stats.isSymbolicLink()) copySymlink(original, copied)
    else if (stats.isFile()) fs.copyFileSync(original, copied)
    else if (stats.isDirectory()) {
      if (!isMerge) fs.mkdirSync(copied)
      for (const name of fs.readdirSync(original)) copyEntry(path.join(original, name), path.join(copied, name))
      if (!isMerge) fs.chmodSync(copied, Number(stats.mode)) // this comes last because the source could be a read-only folder
    }
  })(realSource, realDest)
}

// makes a copy of a folder hold what the folder does and nothing else, apart from one file it can be told to keep
function updateCopy (folder, copied, keep) {
  removeOutdated(folder, copied, keep)
  if (!fs.existsSync(folder)) return
  const root = fs.realpathSync(folder)

  // a symlink in the copy leads to the same place as the original, or to the copy of that place if it is in the folder. a relative one stays relative
  copy(root, copied, (original, copiedLink) => {
    const written = fs.readlinkSync(original)
    const target = path.resolve(path.dirname(original), written)
    let leadsTo = target
    if (isInside(target, root)) leadsTo = path.relative(path.dirname(original), target) || '.'
    else if (!path.isAbsolute(written)) leadsTo = path.relative(fs.realpathSync(path.dirname(copiedLink)), target)
    fs.symlinkSync(leadsTo, copiedLink, isFolder(original) ? 'junction' : undefined) // windows lets anyone make a junction, and other platforms ignore this
  })
}

// removes everything in a copy that is not in the folder anymore, or is a different kind of thing there
function removeOutdated (folder, copied, keep) {
  for (const entry of fs.readdirSync(copied, { withFileTypes: true })) {
    const copiedEntry = path.join(copied, entry.name)
    if (copiedEntry === keep) continue
    const original = fs.lstatSync(path.join(folder, entry.name), { throwIfNoEntry: false })
    if (!original || original.isDirectory() !== entry.isDirectory() || original.isSymbolicLink() !== entry.isSymbolicLink()) fs.rmSync(copiedEntry, { recursive: true, force: true })
    else if (entry.isDirectory()) removeOutdated(path.join(folder, entry.name), copiedEntry, keep)
  }
}

// writes edited files into a copy, given as { file: contents }, where folder is what the files are in: the original folder, or the copy itself
//
// a file that symlinks put in the folder more than once is written in all of those places
function writeEdits (folder, copied, edits) {
  const editsByRealPath = new Map(Object.entries(edits).map(([file, contents]) => [fs.realpathSync(file), contents]))
  const files = walk(folder)
    .filter(file => fs.existsSync(file))
    .map(file => ({ file: path.join(copied, path.relative(folder, file)), contents: editsByRealPath.get(fs.realpathSync(file)) }))
    .filter(({ contents }) => contents !== undefined)

  for (const { file, contents } of files) {
    // each symlinked folder on the way to the file is replaced with a folder of symlinks to what is in it, so that writing the file does not edit the app's own
    let current = copied
    for (const name of path.relative(copied, path.dirname(file)).split(path.sep).filter(Boolean)) {
      current = path.join(current, name)
      if (!fs.lstatSync(current).isSymbolicLink()) continue
      const written = fs.readlinkSync(current)
      const original = path.resolve(fs.realpathSync(path.dirname(current)), written)
      fs.unlinkSync(current)
      fs.mkdirSync(current)
      for (const entry of fs.readdirSync(original)) {
        const from = path.join(original, entry)
        const to = path.join(current, entry)
        if (isFolder(from)) fs.symlinkSync(path.isAbsolute(written) ? from : path.relative(fs.realpathSync(current), from), to, 'junction')
        else if (fs.existsSync(from)) fs.copyFileSync(from, to)
      }
    }
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(file)
    fs.writeFileSync(file, contents)
  }
}

module.exports = { copy, updateCopy, writeEdits }
