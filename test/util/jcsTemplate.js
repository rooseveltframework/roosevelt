// a view engine that fills in a header and a paragraph
const fs = require('fs')

module.exports = (file, { header, paragraph }, callback) => {
  fs.readFile(file, 'utf8', (err, view) => {
    if (err) return callback(err)
    callback(null, view.replace('$/header/$', `<header>${header}</header>`).replace('$/paragraph/$', `<p>${paragraph}</p>`))
  })
}
