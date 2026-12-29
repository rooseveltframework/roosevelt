// what an app gets from require('roosevelt/config') in its roosevelt.config.js file
module.exports = {
  ref: require('./lib/tools/configRef'),

  // goes in a directive of a content security policy, to allow the inline scripts and styles that have the response's nonce. helmet calls it for each response
  cspNonce: (req, res) => `'nonce-${res.locals.cspNonce}'`
}
