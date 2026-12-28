// writes a frontend counterpart for each of the app's models, so that a controller can require the same model on both sides
//
// each one calls _defaultModel, which the app writes itself in the models folder of its js source path. a model the app writes there is used instead of the generated one
const fs = require('fs')
const path = require('path')
const docsUrl = require('./tools/docsUrl')
const { firstLine, forwardSlashes } = require('./tools/files')
const matchingFiles = require('./tools/matchingFiles')
const walk = require('./tools/walkFiles')

module.exports = app => {
  const fsr = require('./tools/fsr')(app)
  const buildCache = app.get('buildCache')
  const appName = app.get('appName')
  const logger = app.get('logger')
  const modelsPath = app.get('modelsPath')
  const params = app.get('params')
  const { enable, exposeAll, allowlist, blocklist, output, apiRoute } = params.clientModels
  if (!enable) return

  // work out which models to write
  const unexposed = walk(modelsPath).filter(file => firstLine(file)?.includes('roosevelt-blocklist') ?? true)
  const models = matchingFiles(allowlist.length ? allowlist : exposeAll ? ['**/*.js'] : [], modelsPath, [
    ...blocklist,
    '_defaultModel.js',
    ...unexposed.map(file => forwardSlashes(path.relative(modelsPath, file)))
  ])

  // delete the ones written for models that are gone or are no longer exposed
  buildCache.prune('clientModels', models.map(file => path.join(output, file)), output)
  if (!models.length) return

  const ownModelsPath = path.join(params.js.sourcePath, 'models')
  const ownModels = forwardSlashes(path.relative(app.get('appDir'), ownModelsPath))
  if (!fs.existsSync(path.join(ownModelsPath, '_defaultModel.js'))) logger.warn(`${appName} is generating front end models that call ${ownModels}/_defaultModel.js, which does not exist yet. Create it to say what reaching your API means, or your bundler will fail to resolve it. See ${docsUrl}/config-isomorphic for an example.`)

  for (const file of models) {
    const source = path.join(modelsPath, file)
    const model = path.join(output, file)
    if (buildCache.isFresh(model, source)) continue

    const name = forwardSlashes(file).replace(/\.js$/, '')
    try {
      fsr.writeFileSync(model, `/* Do not edit; generated automatically by Roosevelt */

// the frontend counterpart to ${name}
//
// to change just this one, write your own ${ownModels}/${forwardSlashes(file)}
//
// to change how every auto-generated model works, write your own ${ownModels}/_defaultModel.js

const defaultModel = require('models/_defaultModel')

module.exports = async (...args) => defaultModel({ model: '${name}', route: '${path.posix.join(apiRoute, name)}' }, ...args)
`, `${appName} writing new JS file ${model}`)
      buildCache.record(model, { sources: source, group: 'clientModels' })
    } catch (err) {
      logger.error(`${appName} failed to generate a front end model for ${file}.`)
      logger.error(err)
    }
  }
}
