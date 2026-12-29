// starts the programs listed in the helperPrograms param, and returns a function that stops them
const { fork } = require('child_process')
const { once } = require('events')
const path = require('path')
const { createInterface } = require('readline')

// the environment variables that any program may need. a program is not given the rest of the app's, since they can have secrets in them
const commonVariables = /^(path|home|user|logname|shell|lang|lc_\w+|tz|term|tmpdir|tmp|temp|xdg_\w+|systemroot|systemdrive|windir|comspec|pathext|userprofile|appdata|localappdata|programdata|programfiles)$/i

module.exports = app => {
  const logger = app.get('logger')
  const { appDir, helperPrograms, mode, shutdownTimeout } = app.get('params')
  const running = new Set()
  let isStopping = false

  for (const { command, name = command, emoji = '🧰', args = [], cwd = '', env, url, logs, neededFor, modes = ['development'] } of helperPrograms) {
    if (!modes.includes(mode)) continue
    logger.info(emoji, logger.style('cyan', `${app.get('appName')} starting ${name}${url ? ` ➡️  ${url}` : ''}`))

    const runner = fork(path.join(__dirname, 'helperProgramRunner.js'), [JSON.stringify({ command, args, cwd: path.resolve(appDir, cwd), timeout: shutdownTimeout })], {
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => commonVariables.test(name))), ...env },
      execArgv: [], // the app's own flags, such as --inspect, would get in its way
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    })
    running.add(runner)
    runner.on('error', err => logger.error(err))

    // keep the end of what the program prints, to help explain why it stopped
    const lastLines = []
    for (const output of [runner.stdout, runner.stderr]) {
      createInterface({ input: output }).on('line', line => {
        logger[logs ? 'info' : 'verbose'](emoji, `${name}: ${line}`)
        lastLines.push(line)
        if (lastLines.length > 5) lastLines.shift()
      })
    }

    runner.on('close', code => {
      running.delete(runner)
      if (isStopping) return
      if (code) logger.error(`${name} is not running, because it stopped with exit code ${code}.${neededFor ? ` It is needed for ${neededFor}.` : ''}${lastLines.length ? ` The last it had to say was:\n${lastLines.join('\n')}` : ''}`)
      else logger.info(emoji, logger.style('cyan', `${name} has finished`))
    })
  }

  return () => {
    isStopping = true
    return Promise.all(Array.from(running, runner => {
      if (runner.connected) runner.disconnect()
      return runner.exitCode ?? runner.signalCode ?? once(runner, 'exit')
    }))
  }
}
