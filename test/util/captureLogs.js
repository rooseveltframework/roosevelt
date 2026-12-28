// collects what roosevelt logs, so that a test can check it
//
// the test runner reports results on stdout, so the streams are only redirected for the duration of each log call
const Logger = require('roosevelt-logger')

const realCreateLog = Logger.prototype._createLog // every log method calls this one
let logs = ''

// collects logs instead of printing them, for every app in the process
function start () {
  logs = ''
  Logger.prototype._createLog = function (...args) {
    const { stdout, stderr } = process
    const writes = [stdout.write, stderr.write]
    stdout.write = stderr.write = chunk => {
      logs += chunk
      return true
    }
    try {
      return realCreateLog.apply(this, args)
    } finally {
      [stdout.write, stderr.write] = writes
    }
  }
}

// returns what was logged since start()
function peek () {
  return logs
}

// returns what was logged since start(), and goes back to printing logs
function stop () {
  Logger.prototype._createLog = realCreateLog
  const collected = logs
  logs = ''
  return collected
}

module.exports = { start, peek, stop }
