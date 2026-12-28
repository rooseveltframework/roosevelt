// closes the session databases of apps that were not stopped, since windows does not let an open file be deleted
module.exports = expressApps => {
  for (const app of [].concat(expressApps)) app?.get?.('expressSessionStore')?.close?.()
}
