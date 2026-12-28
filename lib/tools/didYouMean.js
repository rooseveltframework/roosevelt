// suggests up to three valid names that a name could be a typo of, as the end of a message, or returns an empty string if none are close
//
// a valid name is close if no more than a third of it would have to change, whatever its capitalization
module.exports = (name, validNames) => {
  const typed = String(name).toLowerCase()
  const suggestions = validNames.map(validName => {
    // the levenshtein distance: how many characters have to be added, removed, or replaced to turn one name into the other
    const valid = validName.toLowerCase()
    let row = Array.from({ length: valid.length + 1 }, (_, i) => i)
    for (let i = 1; i <= typed.length; i++) {
      const next = [i]
      for (let j = 1; j <= valid.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (typed[i - 1] === valid[j - 1] ? 0 : 1))
      row = next
    }
    return { validName, distance: row[valid.length], limit: Math.max(1, Math.floor(Math.max(typed.length, valid.length) / 3)) }
  }).filter(({ distance, limit }) => distance <= limit).sort((a, b) => a.distance - b.distance).slice(0, 3)

  return suggestions.length ? ` Did you mean: ${suggestions.map(({ validName }) => validName).join(', ')}?` : ''
}
