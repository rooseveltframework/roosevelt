// holds a response back so that its body can be rewritten before it is sent
//
// accept is given the request and response once the headers are set. if it returns a function, that function is given the body and returns the one to send. otherwise the response is left alone
//
// derived from the tamper module: https://github.com/fgnass/tamper (MIT, Copyright (c) 2019 Felix Gnass)
module.exports = accept => (req, res, next) => {
  const { write, end, writeHead } = res
  const chunks = []
  let rewrite
  let headersSet = false
  let statusMessage

  // whether the body is being held back, which is only known once the headers are set
  function isHeld () {
    if (!headersSet) res.writeHead(res.statusCode)
    return !!rewrite
  }

  function hold (chunk, encoding) {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'))
  }

  res.writeHead = (statusCode, message, headers) => {
    // the status message is optional
    if (message !== null && typeof message === 'object') {
      headers = message
      message = undefined
    }
    res.statusCode = statusCode
    statusMessage = message

    // headers can be an object or a flat array of names and values
    if (Array.isArray(headers)) for (let i = 0; i < headers.length; i += 2) res.setHeader(headers[i], headers[i + 1])
    else for (const name in headers) res.setHeader(name, headers[name])
    headersSet = true
    res.writeHead = writeHead
    rewrite = accept(req, res)
    if (rewrite) return res
    res.write = write
    res.end = end
    return res.writeHead(statusCode, statusMessage)
  }

  res.write = (chunk, encoding, callback) => {
    if (typeof encoding === 'function') {
      callback = encoding
      encoding = undefined
    }
    if (!isHeld()) return res.write(chunk, encoding, callback)
    hold(chunk, encoding)
    if (callback) process.nextTick(callback)
    return true
  }

  res.end = (chunk, encoding, callback) => {
    if (typeof chunk === 'function') {
      callback = chunk
      chunk = undefined
    } else if (typeof encoding === 'function') {
      callback = encoding
      encoding = undefined
    }
    if (!isHeld()) return res.end(chunk, encoding, callback)
    hold(chunk, encoding)
    const body = Buffer.concat(chunks).toString()
    const send = finalBody => {
      res.write = write
      res.end = end
      if (req.method !== 'HEAD') res.setHeader('Content-Length', Buffer.byteLength(finalBody)) // a HEAD response has no body, but its length is the one a GET would have
      res.writeHead(res.statusCode, statusMessage)
      res.end(finalBody, callback)
    }

    // the body is sent as it was if it cannot be rewritten
    Promise.resolve().then(() => rewrite(body)).then(send, error => {
      process.emitWarning(error)
      send(body)
    })
    return res
  }

  next()
}
