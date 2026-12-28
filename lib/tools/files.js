// small file system helpers node does not have
const fs = require('fs')
const path = require('path')

// whether a path is a folder or a symlink to one
function isFolder (file) {
  try {
    return fs.statSync(file).isDirectory()
  } catch {
    return false
  }
}

// whether a path is a folder, or anything inside it
function isInside (file, folder) {
  return file === folder || file.startsWith(folder + path.sep)
}

// writes a path with forward slashes on every platform
function forwardSlashes (file) {
  return file.split(path.sep).join('/')
}

// reads a json file, which can start with a byte order mark
function readJson (file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
}

// reads the first line of a file, which is where a comment for roosevelt goes, or returns null if the file cannot be read
function firstLine (file) {
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n')[0]
  } catch {
    return null
  }
}

// writes a file, making the folder it goes in if there is none
function writeFile (file, contents, options) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, contents, options)
}

module.exports = { isFolder, isInside, forwardSlashes, readJson, firstLine, writeFile }
