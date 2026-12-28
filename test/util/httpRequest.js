// makes a request on a connection that is closed afterwards, and returns { status, headers, data }
const http = require('http')
const { text } = require('stream/consumers')

module.exports = (url, { method, headers, body } = {}) => new Promise((resolve, reject) => {
  http.request(url, { method, headers, agent: false }, response => {
    text(response).then(data => resolve({ status: response.statusCode, headers: response.headers, data }), reject)
  }).on('error', reject).end(body)
})
