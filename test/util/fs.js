// node's fs module, with a few shorthands for setting up the files of a test
const fs = require('fs')
const { readJson, writeFile } = require('../../lib/tools/files')

module.exports = {
  ...fs,
  copySync: (source, dest) => fs.cpSync(source, dest, { recursive: true }),
  ensureDirSync: dir => fs.mkdirSync(dir, { recursive: true }),
  outputFileSync: writeFile, // makes the folder the file goes in as well
  outputJsonSync: (file, value) => writeFile(file, JSON.stringify(value)),
  readJsonSync: readJson,
  removeSync: file => fs.rmSync(file, { recursive: true, force: true })
}
