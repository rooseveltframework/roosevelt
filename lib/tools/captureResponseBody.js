// holds a response back so that its body can be rewritten before it is sent
//
// accept is given the request and response once the headers are set. if it returns a function, that function is given the body as a buffer, since it can be in any character encoding, and returns the one to send. otherwise the response is left alone
//
// derived from the tamper module: https://github.com/fgnass/tamper (MIT, Copyright (c) 2019 Felix Gnass)
module.exports = accept => (req, res, next) => {
  const { end, write, writeHead } = res
  const chunks = []
  let rewrite // undefined until the headers are set, then false if the response is not held back

  // stores a chunk of the body if the response is held back, and returns whether it is
  function hold (chunk, encoding) {
    if (rewrite === undefined) res.writeHead(res.statusCode)
    if (rewrite && chunk && typeof chunk !== 'function') chunks.push(Buffer.from(chunk, encoding))
    return Boolean(rewrite)
  }

  res.writeHead = (statusCode, message, headers) => {
    res.statusCode = statusCode
    if (typeof message === 'string') res.statusMessage = message
    else headers ??= message // the message is optional
    if (Array.isArray(headers)) {
      // a flat list of names and values, in which a name can be repeated
      for (let i = 0; i < headers.length; i += 2) res.removeHeader(headers[i])
      for (let i = 0; i < headers.length; i += 2) res.appendHeader(headers[i], headers[i + 1])
    } else for (const name in headers) res.setHeader(name, headers[name])
    rewrite ??= (req.method !== 'HEAD' && accept(req, res)) || false // the response to a HEAD request has no body
    return rewrite ? res : writeHead.call(res, statusCode)
  }

  res.write = (...args) => {
    if (!hold(...args)) return write.apply(res, args)
    const callback = args.find(arg => typeof arg === 'function')
    if (callback) process.nextTick(callback)
    return true
  }

  res.end = (...args) => {
    if (!hold(...args)) return end.apply(res, args)
    let body = Buffer.concat(chunks)
    try {
      body = rewrite(body)
    } catch (error) {
      process.emitWarning(error) // the body is sent unchanged if it cannot be rewritten
    }
    rewrite = false
    if (res.hasHeader('Content-Length')) res.setHeader('Content-Length', body.length)
    writeHead.call(res, res.statusCode)
    return end.call(res, body, args.find(arg => typeof arg === 'function'))
  }

  next()
}
