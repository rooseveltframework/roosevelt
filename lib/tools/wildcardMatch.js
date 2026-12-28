// whether a string matches a glob, or any glob in a list. dir/* matches dir/foo, but not foo or bar/foo
const path = require('path')

// some csrf checks are decided by this, so bun has to match the same strings node does. in node, a leading ! is an ordinary character unless it opens a group such as !(foo), a wildcard does not match a name that starts with a dot, and a * does not match the empty name after a trailing slash
const matchesGlob = !process.versions.bun
  ? path.posix.matchesGlob
  : (str, rule) => {
      if (/^!(?!\()/.test(rule)) rule = '\\' + rule
      if (str.endsWith('/') && !/(^|\/)(\*\*)?$/.test(rule)) str = str.slice(0, -1)
      if (!str) return false

      // the parts of the rule that match a name starting with a dot have one at their own start, or at the start of a choice in a group
      const dotRules = rule.split('/').filter(segment => /(^|[{,(|])\./.test(segment))
      const dotNames = str.split('/').filter(segment => segment.startsWith('.'))
      return dotNames.every(name => dotRules.some(dotRule => path.posix.matchesGlob(name, dotRule))) && path.posix.matchesGlob(str, rule)
    }

module.exports = (str, globs) => [].concat(globs).some(glob => matchesGlob(str, path.normalize(glob).replaceAll('\\', '/')))
