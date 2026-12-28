// shows a notice on every start, or at most once a day when quieterStartup is on
const crypto = require('crypto')
const os = require('os')
const path = require('path')
const { readJson, writeFile } = require('./files')

const oneDay = 86400000

module.exports = app => {
  const logger = app.get('logger')
  const recordFile = path.join(os.tmpdir(), `roosevelt-notices-${crypto.createHash('sha1').update(app.get('appDir')).digest('hex')}.json`)

  return (key, ...message) => {
    if (!app.get('params').logging?.quieterStartup) return logger.warn(...message)

    let lastShown = {}
    try {
      lastShown = readJson(recordFile)
    } catch {
      // no notices have been recorded yet
    }
    if (Date.now() - (lastShown[key] || 0) < oneDay) return

    logger.warn(...message)
    try {
      writeFile(recordFile, JSON.stringify({ ...lastShown, [key]: Date.now() }))
    } catch {
      // the notice will show again on the next start
    }
  }
}
