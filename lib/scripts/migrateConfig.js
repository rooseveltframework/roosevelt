#!/usr/bin/env node
// converts an app's json config, which roosevelt no longer reads, to a roosevelt.config.js
const fs = require('fs')
const path = require('path')
const { readJson } = require('../tools/files')

const appDir = path.resolve(process.argv[2] || '')
let usesRefs = false

// stops the migration
function fail (message) {
  console.error(message)
  process.exit(1)
}

// copies params into a config, including what is inside of the objects in both
function merge (config, params) {
  const isObject = value => value && typeof value === 'object' && !Array.isArray(value)
  for (const [name, value] of Object.entries(params)) {
    if (isObject(value) && isObject(config[name])) merge(config[name], value)
    else config[name] = value
  }
}

// writes a value as js code. a string with the old template syntax, such as "${js.sourcePath}/main.js", becomes a ref
function toCode (value, indent = '') {
  const nested = `${indent}  `
  if (Array.isArray(value)) return value.length ? `[\n${value.map(item => nested + toCode(item, nested)).join(',\n')}\n${indent}]` : '[]'
  if (value && typeof value === 'object') {
    const params = Object.entries(value).map(([name, value]) => `${nested}${/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)}: ${toCode(value, nested)}`)
    return params.length ? `{\n${params.join(',\n')}\n${indent}}` : '{}'
  }
  if (typeof value !== 'string') return JSON.stringify(value)

  if (value.includes('${')) {
    usesRefs = true

    // a string that is nothing but the name of a param becomes the param, so that the value keeps its type
    const [, name] = value.match(/^\$\{([^}]+)\}$/) || []
    if (name) return `ref(params => params.${name.trim()})`

    // anything else becomes a template literal. every other part is the name of a param, and the rest are text, where anything that means something in a template literal has to be escaped
    const parts = value.split(/\$\{([^}]+)\}/)
    return `ref(params => \`${parts.map((part, index) => index % 2 ? `\${params.${part.trim()}}` : part.replace(/[\\`]|\$(?=\{)/g, '\\$&').replace(/\r/g, '\\r')).join('')}\`)`
  }

  return /^[\x20-\x7e]*$/.test(value) && !/['\\]/.test(value) ? `'${value}'` : JSON.stringify(value) // json escapes whatever a string in single quotes cannot have as it is
}

// read every place a json config can be, from least to most important. an app can have params in more than one of them
const found = []
const config = {}
for (const name of ['package.json', 'roosevelt.config.json', 'rooseveltConfig.json']) {
  const file = path.join(appDir, name)
  if (!fs.existsSync(file)) continue
  let params
  try {
    params = readJson(file)
  } catch (err) {
    fail(`Could not read ${file}: ${err.message}`)
  }
  if (name === 'package.json') params = params.rooseveltConfig
  if (!params || !Object.keys(params).length) continue
  found.push(name === 'package.json' ? 'the rooseveltConfig key in package.json' : name)
  merge(config, params)
}

if (!found.length) {
  console.log(`No JSON config found in ${appDir}. Nothing to migrate.`)
  process.exit()
}

const dest = path.join(appDir, 'roosevelt.config.js')
const legacyDest = path.join(appDir, 'rooseveltConfig.js')
if (fs.existsSync(dest)) fail(`${dest} already exists. Move it aside before running this again.`)
if (fs.existsSync(legacyDest)) fail(`${legacyDest} already exists, and a roosevelt.config.js written beside it would be read instead of it. Move it aside before running this again.`)

const code = `module.exports = ${toCode(config)}\n`
fs.writeFileSync(dest, `${usesRefs ? 'const { ref } = require(\'roosevelt/config\')\n\n' : ''}${code}`)

console.log(`Migrated ${found.join(' and ')} to roosevelt.config.js`)
if (usesRefs) console.log('Some values used the old template syntax and are now refs. Check them: a ref receives the finished params, so anything it reads is the value roosevelt actually uses.')
console.log(`You can now delete ${found.join(' and ')}.`)
