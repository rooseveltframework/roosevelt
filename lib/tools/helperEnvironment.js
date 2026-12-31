// the environment a helper program starts with: the variables any program may need, plus the ones in the environment given that begin with one of the prefixes, and none of the rest, since an app's can have secrets in them
//
// the helperPrograms param builds each program's environment with this, and require('roosevelt/helperEnvironment') gives it to an app's own code, for the programs it runs as services of its own instead
const commonVariables = /^(path|home|user|logname|shell|lang|lc_\w+|tz|term|tmpdir|tmp|temp|xdg_\w+|systemroot|systemdrive|windir|comspec|pathext|userprofile|appdata|localappdata|programdata|programfiles)$/i

module.exports = (prefixes = [], env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => commonVariables.test(name) || prefixes.some(prefix => name.startsWith(prefix))))
