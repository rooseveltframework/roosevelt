// handle file upload (multipart forms)
const fs = require('fs-extra')
const formidable = require('formidable')

module.exports = app => {
  const appName = app.get('appName')
  const logger = app.get('logger')
  const params = app.get('params').formidable
  const options = {
    // formidable fails the whole form if there is an empty file in it unless it is told not to
    allowEmptyFiles: true,
    minFileSize: 0,
    ...params,
    filter (part) {
      // a file input left blank is sent as an empty file with no name, which is not an upload, so it is left out of req.files
      //
      // an app that turned on allowEmptyFiles itself is still given it, because that used to be the only way to take a form with one in it, so its routes were written to expect it
      if (part.originalFilename === '' && !params?.allowEmptyFiles) return false
      return params?.filter ? params.filter.call(this, part) : true
    }
  }

  // apply middleware for handling form data
  app.use((req, res, next) => {
    const contentType = req.headers['content-type']

    // only process forms with multipart content-type, which like every media type is case-insensitive
    if (typeof contentType === 'string' && contentType.toLowerCase().includes('multipart/form-data')) {
      // generate form object with formidable
      const form = new formidable.IncomingForm(options)

      form.parse(req, (err, fields, files) => {
        if (err) {
          // formidable keeps the status to respond with in a property of its own, so it is put where express looks for one. an error that is the client's fault, such as a file that is too big, is only logged by the error page, the same as one from express's own body parsers
          err.status ??= err.httpCode
          if (!(err.status < 500)) logger.error(`${appName} failed to parse multipart form at ${req.url}`)

          req.resume() // formidable can stop partway through the request, and a browser does not look at the response until all of what it is sending has been taken
          next(err)
          return
        }
        req.body = fields // pass along form fields
        req.files = files // pass along files

        // remove tmp files left behind by formidable
        res.on('finish', cleanup)
        res.on('close', cleanup)

        function cleanup () {
          for (const fileArray of Object.values(files)) {
            for (const file of fileArray) {
              const filePath = file.filepath

              if (typeof filePath === 'string') {
                fs.remove(filePath, err => {
                  if (err) {
                    logger.error(`${appName} failed to remove tmp file: ${filePath}\n`, err)
                  }
                })
              }
            }
          }
        }

        next()
      })
    } else next()
  })
}
