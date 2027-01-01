// helpers for testing live reload
const net = require('net')
const tls = require('tls')
const vm = require('vm')
const { once } = require('events')
const httpRequest = require('./httpRequest')
const { eventually } = require('./watching')

// connects to a server's reload websocket without a browser, and returns the connection and the server's answer
async function connect (origin) {
  const { protocol, hostname, port } = new URL(origin)
  const socket = (protocol === 'https:' ? tls : net).connect({ host: hostname, port, rejectUnauthorized: false })
  socket.write('GET /express-browser-reload.js HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')
  const [answer] = await once(socket, 'data', { signal: AbortSignal.timeout(5000) }) // a server that never answers fails the test instead of hanging it
  return { socket, answer: answer.toString() }
}

// opens a page and runs its reload script like a browser would. the page's html only changes when the script reloads it
async function openPage (url) {
  const page = { html: (await httpRequest(url)).data, reloads: 0, close }
  const src = new URL(page.html.match(/<script src="([^"]+)"/)[1], url).href
  const script = (await httpRequest(src)).data
  const location = new URL(url) // has the properties of window.location, apart from its methods
  let isClosed = false
  let isConnected = false
  let socket

  function close () {
    isClosed = true
    socket.close()
  }

  location.reload = () => {
    page.reloads++
    httpRequest(url).then(({ data }) => { page.html = data }, () => {}) // the page stays as it was if the app has stopped
  }

  vm.runInNewContext(script, {
    URL,
    WebSocket: class extends globalThis.WebSocket {
      constructor (url) {
        super(url)
        socket = this
        this.addEventListener('message', () => { isConnected = true })
      }
    },
    setTimeout: (callback, delay) => setTimeout(() => isClosed || callback(), delay), // the script tries to connect again for as long as the page is open
    document: { currentScript: { src } },
    window: { location, addEventListener () {} }
  })

  if (await eventually(() => isConnected)) return page
  close()
  throw new Error(`the reload script of ${url} could not connect to the app`)
}

module.exports = { connect, openPage }
