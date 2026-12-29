// lets files that are not given the app, such as models, use its logger
//
// logger is always the same object, so that a file can require it before there is an app. its methods pass everything on to the logger of the app that was made last
const Logger = require('roosevelt-logger')

let current = new Logger()

// each method is added the first time that anything asks for it, since apps can have methods of their own. they are ordinary methods, so a test can replace one, such as with mock.method(logger, 'error')
const traps = ['get', 'has', 'getOwnPropertyDescriptor'].map(trap => [trap, (methods, name) => {
  if (typeof current[name] === 'function') methods[name] ??= (...args) => current[name](...args)
  return Reflect[trap](methods, name) ?? Reflect[trap](current, name)
}])

module.exports = {
  logger: new Proxy({}, Object.fromEntries(traps)),
  use: logger => { current = logger }
}
