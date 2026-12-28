// parses multipart forms, putting their fields in req.body and their files in req.files
const fs = require('fs')
const formidable = require('formidable')

module.exports = app => {
  const logger = app.get('logger')
  const appName = app.get('appName')
  const params = app.get('params').formidable
  const options = {
    allowEmptyFiles: true,
    minFileSize: 0,
    ...params,
    filter (part) {
      // a file input left blank is sent as an empty file with no name. it is left out of req.files unless the app turned on allowEmptyFiles itself
      if (part.originalFilename === '' && !params?.allowEmptyFiles) return false
      return params?.filter ? params.filter.call(this, part) : true
    }
  }

  app.use((req, res, next) => {
    if (!req.headers['content-type']?.toLowerCase().includes('multipart/form-data')) return next()

    new formidable.IncomingForm(options).parse(req, (err, fields, files) => {
      if (err) {
        err.status ??= err.httpCode // where express looks for the status
        if (!(err.status < 500)) logger.error(`${appName} failed to parse multipart form at ${req.url}`)
        req.resume() // a browser does not read the response until the whole request has been received
        return next(err)
      }
      req.body = fields
      req.files = files

      // delete any uploads that are still in the temporary folder once the request is over
      res.on('close', () => {
        for (const { filepath } of Object.values(files).flat()) {
          fs.rm(filepath, { force: true }, err => {
            if (err) logger.error(`${appName} failed to remove tmp file: ${filepath}\n`, err)
          })
        }
      })
      next()
    })
  })
}
