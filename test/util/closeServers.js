// closes an app's servers and every connection to them, whether or not a test stopped the app
module.exports = async app => {
  for (const name of ['httpServer', 'httpsServer']) {
    const server = app?.get(name)
    if (!server?.listening) continue
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections?.()
    })
  }
}
