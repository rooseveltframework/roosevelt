// runs one of an app's helper programs, and stops it once the app is gone
//
// this runs in a process of its own, since an app that crashes or is killed cannot stop anything itself. the channel between the two closes along with the app
const { spawn } = require('child_process')
const { constants } = require('os')

const { command, args, cwd, timeout } = JSON.parse(process.argv[2])

// put the program in a group of its own, so that anything it starts can be stopped along with it, and so that ctrl+c does not reach it before the app is done with it. windows has no such groups
const hasGroup = process.platform !== 'win32'

const fail = err => process.stderr.write(`${err.message}\n`, () => process.exit(127)) // the exit code shells use for a command that was not found
process.on('uncaughtException', fail)
const program = spawn(command, args, { cwd, detached: hasGroup, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true })
program.on('error', fail)
program.on('exit', (code, signal) => process.exit(code ?? 128 + constants.signals[signal])) // shells do this for signals too

const stop = signal => hasGroup ? process.kill(-program.pid, signal) : program.kill(signal)
process.on('disconnect', () => {
  stop('SIGTERM')
  setTimeout(stop, timeout, 'SIGKILL')
})

// these can be sent to an app along with everything it started, but this has to outlast the app
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM', 'SIGUSR2']) process.on(signal, () => {})
