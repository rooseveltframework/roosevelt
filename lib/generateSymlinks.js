// makes the symlinks listed in the symlinks param
const fs = require('fs')
const path = require('path')
const { isFolder } = require('./tools/files')
const walk = require('./tools/walkFiles')

module.exports = app => {
  const params = app.get('params')
  const logger = app.get('logger')

  // remove broken symlinks
  for (const file of walk(params.publicFolder, { followSymlinks: false })) if (!fs.existsSync(file)) fs.rmSync(file, { force: true })

  for (const symlink of params.symlinks) {
    const source = path.resolve(app.get('appDir'), symlink.source)
    const dest = path.resolve(app.get('appDir'), symlink.dest)
    if (!fs.existsSync(source)) {
      logger.error(`Symlink source "${source}" does not exist. Skipping symlink creation.`)
      continue
    }

    try {
      const existing = fs.lstatSync(dest, { throwIfNoEntry: false })
      if (existing && fs.existsSync(dest)) {
        const [sourceStats, destStats] = [source, dest].map(file => fs.statSync(file, { bigint: true }))
        const isMade = existing.isSymbolicLink() || (destStats.ino === sourceStats.ino && destStats.dev === sourceStats.dev) // a hard link is the same file as its source
        if (!isMade) logger.error(`Symlink destination "${dest}" is already a file that exists. Skipping symlink creation.`)
        continue
      }

      if (existing) fs.unlinkSync(dest) // a symlink that leads nowhere
      fs.mkdirSync(path.dirname(dest), { recursive: true })

      // windows lets anyone make a hard link to a file or a junction to a folder, but not a symlink
      if (process.platform === 'win32' && !isFolder(source)) fs.linkSync(source, dest)
      else fs.symlinkSync(source, dest, 'junction')
      logger.info('📁', logger.style('cyan', `${app.get('appName')} making new symlink `) + logger.style('yellow', dest) + logger.style('cyan', ' pointing to ') + logger.style('yellow', source))
    } catch (err) {
      logger.error(`Unable to make symlink "${dest}": ${err.message}. Please ensure you are using a file system that supports symlinks and you have the proper permissions to make them.`)
    }
  }
}
