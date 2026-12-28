// helpers for testing the file watcher
const { setTimeout: wait } = require('timers/promises')
const fs = require('./fs')

// waits until a condition is met, and returns whether it was before the time ran out
async function eventually (condition, timeout = 8000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await condition()) return true
    await wait(100)
  }
  return false
}

// writes a file until a condition is met, since macos can miss an edit made right after a watcher starts
async function editUntil (file, contents, condition, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    fs.outputFileSync(file, contents)
    if (await eventually(condition, 2000)) return true
  }
  return false
}

// stops an app that never started its servers from watching its files
async function stopWatching (app) {
  for (const watcher of app.get('staticsWatchers') || []) watcher.close()
  app.set('staticsWatchers', null)
  await wait(100) // windows takes a moment to let go of the folders
}

module.exports = { eventually, editUntil, stopWatching }
