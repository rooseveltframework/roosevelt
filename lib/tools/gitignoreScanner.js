// works out which files the app would not commit, from roosevelt's own list of names and the app's .gitignore
const fs = require('fs')
const path = require('path')

module.exports = appDir => {
  const ignored = new Set(['lib-cov', 'node_modules', 'pids', 'logs', 'results', '.build', 'public', '.DS_Store', 'Thumbs.db', 'npm-debug.log'])
  const gitignore = path.join(appDir, '.gitignore')
  for (const line of fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8').split('\n') : []) {
    const entry = line.trim()

    // blank lines, comments, and wildcards are skipped, as are source files, which are built whether or not the app commits them
    if (!entry || /^#|\*|\.(js|jsx|ts|tsx|coffee|litcoffee|css|less|sass|scss)$/.test(entry)) continue

    // an entry with a slash before its end is a path from the app's folder, and any other is a name that can be in any folder
    ignored.add(/\/./.test(entry) ? path.resolve(path.join(appDir, entry)) : path.basename(entry))
  }

  // whether a file is ignored. when a folder is given, so is anything in an ignored folder inside it
  return (file, folder = path.dirname(file)) => {
    for (; file.startsWith(folder + path.sep); file = path.dirname(file)) if (ignored.has(file) || ignored.has(path.basename(file))) return true
    return false
  }
}
