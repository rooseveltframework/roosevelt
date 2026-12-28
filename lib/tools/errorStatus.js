// gets the http status an error should be reported with: the one that it, express, or a body parser set on it, or 500 if it has none
module.exports = err => {
  const status = err?.status ?? err?.statusCode
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500
}
