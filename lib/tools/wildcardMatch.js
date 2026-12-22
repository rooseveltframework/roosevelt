/*
  check if a string matches a wildcard string

  arguments:
    - str: string
    - matchList: string or array of strings

  e.g.
    example rule to match: "dir/*"
    valid strings:
      - "dir/foo" => true
      - "dir/bar" => true
      - "foo"     => false
      - "bar/foo" => false
*/

const path = require('path')

// bun's matchesGlob answers some questions differently from node's, and always by matching more or by missing a trailing slash, so its answers are brought back in line with node's. this function decides which routes skip csrf checks, so a rule that matches more than it does in node is a security problem rather than a cosmetic one
//
//   - a leading ! means "everything except" in bun, and is an ordinary character in node, unless it opens a group, such as !(foo)
//   - a wildcard matches names that start with a dot in bun, and only a dot written in the rule does in node
//   - a trailing slash on the string counts as an empty name in bun, so that /api/* matches /api/, and /api does not
const startsWithDot = /(^|[{,(|])\./ // a dot at the start of a rule's segment, or of one of the choices in a group in it
function matchesGlobInBun (str, rule) {
  if (/^!(?!\()/.test(rule)) rule = '\\' + rule
  if (str.endsWith('/') && !/(^|\/)(\*\*)?$/.test(rule)) str = str.slice(0, -1) // a rule ending in / or ** takes the slash as it is
  if (!str) return false // a * matches an empty name in bun, so the root would otherwise match the rule *

  const dotRules = rule.split('/').filter(segment => startsWithDot.test(segment))
  const dotsAreInRule = str.split('/').filter(segment => segment.startsWith('.')).every(segment => dotRules.some(dotRule => path.posix.matchesGlob(segment, dotRule)))
  return dotsAreInRule && path.posix.matchesGlob(str, rule)
}

const matchesGlob = process.versions.bun ? matchesGlobInBun : path.posix.matchesGlob

module.exports = (str, matchList) => {
  if (typeof matchList === 'string') matchList = [matchList]
  for (let rule of matchList) {
    rule = path.normalize(rule).replace(/\\/g, '/') // normalize windows; including normalizing the slashes

    // the posix version is used on every platform because the rules above are always written with forward slashes; the windows version would also treat a backslash as a separator, which would make a rule match more strings than it was written to match
    if (matchesGlob(str, rule)) return true
  }
  return false
}
