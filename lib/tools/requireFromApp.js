// loads a package the app installs, such as express or its view engine, from the app's own dependencies
//
// roosevelt can have a copy of its own, such as when it is symlinked into an app, and that copy could be a different version. the caller's require is used for anything the app does not have
const path = require('path')
const { createRequire } = require('module')

module.exports = (appDir, name, callerRequire) => {
  try {
    return createRequire(path.resolve(appDir, 'package.json'))(name)
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND' || !err.message.includes(`'${name}'`)) throw err // the app has the package, but it could not be loaded
    return callerRequire(name)
  }
}
