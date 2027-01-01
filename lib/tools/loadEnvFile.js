// loads the environment variables in an app's .env file, if it has one. those that are already set are left as they are. when the app has no .env and an example file is given, .env is made from it first, readable and writable by its owner only, since it will hold the app's secrets
const fs = require('fs')
const path = require('path')
const { isFolder } = require('./files')

module.exports = (appDir, example) => {
  const file = path.join(appDir, '.env')
  if (example && !fs.existsSync(file)) {
    const from = path.resolve(appDir, example)
    // a missing example just means the app has no .env to be made from. one it cannot read is worth the caller hearing about
    if (fs.existsSync(from) && !isFolder(from)) fs.writeFileSync(file, fs.readFileSync(from), { mode: 0o600 })
  }
  if (!fs.existsSync(file) || isFolder(file)) return // python projects can have a folder with this name
  fs.accessSync(file, fs.constants.R_OK) // the next line would say that a file it is not allowed to read does not exist
  process.loadEnvFile(file)
}
