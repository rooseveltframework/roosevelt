const { describe, it } = require('node:test')

const assert = require('assert')
const helperEnvironment = require('../helperEnvironment')

describe('helper environment', () => {
  it('should keep the variables any program may need and the ones that begin with the given prefixes, and drop the rest', () => {
    const env = { PATH: '/bin', HOME: '/home/someone', LC_ALL: 'C', MY_HELPER_SETTING: 'a setting of its own', A_SECRET: 'the database password', NODE_ENV: 'development' }
    assert.deepStrictEqual(helperEnvironment(['MY_HELPER_'], env), { PATH: '/bin', HOME: '/home/someone', LC_ALL: 'C', MY_HELPER_SETTING: 'a setting of its own' })
  })

  it('should match the general variables without regard to case, as Windows gives them', () => {
    const env = { Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', windir: 'C:\\Windows', TEMP: 'C\\Temp' }
    assert.deepStrictEqual(helperEnvironment([], env), env)
  })

  it('should default to the environment the process has and to no prefixes', () => {
    process.env.A_HELPER_TEST_VARIABLE = 'x'
    const given = helperEnvironment()
    assert.ok(given.PATH || given.Path)
    assert.strictEqual(given.A_HELPER_TEST_VARIABLE, undefined)
    delete process.env.A_HELPER_TEST_VARIABLE
  })
})
