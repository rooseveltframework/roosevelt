// writes the app's files and folders, unless makeBuildArtifacts is off
const fs = require('fs')
const { writeFile } = require('./files')

module.exports = app => {
  const { makeBuildArtifacts } = app.get('params')
  const logger = app.get('logger')

  return {
    ensureDirSync (dir) {
      if (!makeBuildArtifacts || fs.existsSync(dir)) return
      fs.mkdirSync(dir, { recursive: true })
      logger.info('📁', logger.style('yellow', `${app.get('appName')} making new directory ${dir}`))
    },

    // writes a file and logs the message if the contents are different from what is already there, and returns whether they were
    writeFileSync (file, contents, message) {
      if (!makeBuildArtifacts || (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === contents)) return false
      writeFile(file, contents)
      logger.info('📝', logger.style('green', message))
      return true
    }
  }
}
