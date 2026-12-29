// loads the environment variables in an app's .env file, if it has one. those that are already set are left as they are
const fs = require('fs')
const path = require('path')
const { isFolder } = require('./files')

module.exports = appDir => {
  const file = path.join(appDir, '.env')
  if (!fs.existsSync(file) || isFolder(file)) return // python projects can have a folder with this name
  fs.accessSync(file, fs.constants.R_OK) // the next line would say that a file it is not allowed to read does not exist
  process.loadEnvFile(file)
}
