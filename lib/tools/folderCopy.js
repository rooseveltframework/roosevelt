// keeps a copy of one of the app's folders for roosevelt to edit, such as the views, so that the app's own files never are
const fs = require('fs-extra')
const path = require('path')
const walk = require('./walkFiles')

// makes a copy of a folder hold what the folder does, and nothing else
//
// copying does not delete anything, so a file deleted from the app would otherwise stay in the copy, and go on being used from there. anything in the copy that is no longer in the folder is removed, other than the one file it can be told to keep, and a folder that does not exist leaves its copy empty
function updateCopy (folder, copy, keep) {
  removeOutdated(folder, copy, keep) // this comes first because something that was a file and is now a folder, or a symlink, cannot be copied over what it used to be
  if (!fs.existsSync(folder)) return
  const root = fs.realpathSync(folder) // the folder can be a symlink itself, and it is what is in it that is copied
  fs.copySync(root, copy, {
    filter: (original, copied) => {
      if (!fs.lstatSync(original).isSymbolicLink()) return true
      copySymlink(root, original, copied)
      return false
    }
  })
}

// makes a symlink in the copy that leads to the same place as the one in the folder, or, if that is somewhere in the folder, to the copy of it
//
// this is not left to fs-extra because it would give the new symlink the same path to follow, and a relative one leads somewhere else when it is followed from the copy. one that is relative stays relative, so that it still works in an app that is built in one place and run in another
function copySymlink (root, original, copied) {
  const written = fs.readlinkSync(original)
  const target = path.resolve(path.dirname(original), written)
  let leadsTo = target
  if (target === root || target.startsWith(root + path.sep)) leadsTo = path.relative(path.dirname(original), target) || '.'
  else if (!path.isAbsolute(written)) leadsTo = path.relative(fs.realpathSync(path.dirname(copied)), target)
  fs.rmSync(copied, { force: true })
  fs.symlinkSync(leadsTo, copied, isFolder(original) ? 'junction' : undefined) // a junction is the kind of link to a folder that windows lets anyone make, and is ignored everywhere else
}

function isFolder (file) {
  try {
    return fs.statSync(file).isDirectory()
  } catch {
    return false // a symlink that leads nowhere, or to itself
  }
}

// a whole folder at a time when the folder itself is gone
function removeOutdated (folder, copy, keep) {
  for (const entry of fs.readdirSync(copy, { withFileTypes: true })) {
    const copied = path.join(copy, entry.name)
    if (copied === keep) continue
    const original = fs.lstatSync(path.join(folder, entry.name), { throwIfNoEntry: false })
    if (!original || original.isDirectory() !== entry.isDirectory() || original.isSymbolicLink() !== entry.isSymbolicLink()) fs.rmSync(copied, { recursive: true, force: true })
    else if (entry.isDirectory()) removeOutdated(path.join(folder, entry.name), copied, keep)
  }
}

// writes edited files into a copy, given as { file: contents }, where folder is what the files are in: the one that was copied, or the copy itself
//
// symlinks can put a file in a folder more than once, and whatever edited it may only have come across it in one of those places, so it is written to all of them
function writeEdits (folder, copy, edits) {
  const editsByRealPath = new Map(Object.entries(edits).map(([file, contents]) => [fs.realpathSync(file), contents]))
  const files = walk.sync(folder)
    .filter(file => fs.existsSync(file))
    .map(file => ({ copied: path.join(copy, path.relative(folder, file)), contents: editsByRealPath.get(fs.realpathSync(file)) }))
    .filter(({ contents }) => contents !== undefined) // this is worked out for every file before any is written, because writing one can replace the symlinks that lead to others
  for (const { copied, contents } of files) writeToCopy(copy, copied, contents)
}

// writes an edited file into a copy
//
// a symlink in the app's folder is a symlink to the same place in the copy, so writing to one, or to something inside one, would edit the app's own file. each symlink on the way to the file is replaced with what it leads to, one folder deep, so that everything next to the file is still there and only the file is a different one
function writeToCopy (copy, file, contents) {
  let folder = copy
  for (const name of path.relative(copy, path.dirname(file)).split(path.sep).filter(Boolean)) {
    folder = path.join(folder, name)
    if (!fs.lstatSync(folder).isSymbolicLink()) continue
    const written = fs.readlinkSync(folder)
    const original = path.resolve(fs.realpathSync(path.dirname(folder)), written)
    fs.unlinkSync(folder)
    fs.mkdirSync(folder)
    for (const entry of fs.readdirSync(original)) {
      const from = path.join(original, entry)
      const to = path.join(folder, entry)
      if (isFolder(from)) fs.symlinkSync(path.isAbsolute(written) ? from : path.relative(fs.realpathSync(folder), from), to, 'junction')
      else if (fs.existsSync(from)) fs.copyFileSync(from, to)
    }
  }
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(file)
  fs.writeFileSync(file, contents)
}

module.exports = { updateCopy, writeEdits }
