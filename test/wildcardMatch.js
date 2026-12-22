const { describe, it } = require('node:test')

const assert = require('assert')
const wildcardMatch = require('../lib/tools/wildcardMatch')

describe('wildcard matching', () => {
  describe('matching rules', () => {
    it('should match an exact string', () => {
      assert.strictEqual(wildcardMatch('/webhook', ['/webhook']), true)
    })

    it('should match a single wildcard within one path segment', () => {
      assert.strictEqual(wildcardMatch('/api/foo', ['/api/*']), true)
    })

    it('should not let a single wildcard cross a path separator', () => {
      assert.strictEqual(wildcardMatch('/api/foo/bar', ['/api/*']), false)
    })

    it('should match across path separators with a double wildcard', () => {
      assert.strictEqual(wildcardMatch('/api/foo/bar', ['/api/**']), true)
    })

    it('should match a file extension', () => {
      assert.strictEqual(wildcardMatch('index.html', ['*.html']), true)
    })

    it('should match any of a comma separated group', () => {
      assert.strictEqual(wildcardMatch('file.jsx', ['*.{js,jsx}']), true)
      assert.strictEqual(wildcardMatch('file.css', ['*.{js,jsx}']), false)
    })

    it('should return false when nothing in the list matches', () => {
      assert.strictEqual(wildcardMatch('/api/foo', ['/admin/*', '/static/*']), false)
    })

    it('should return true when any one rule in the list matches', () => {
      assert.strictEqual(wildcardMatch('/api/foo', ['/admin/*', '/api/*']), true)
    })

    it('should accept a single rule passed as a string rather than an array', () => {
      assert.strictEqual(wildcardMatch('/api/foo', '/api/*'), true)
    })

    it('should return false when the rule list is empty', () => {
      assert.strictEqual(wildcardMatch('/api/foo', []), false)
    })
  })

  // these matter because this function decides which routes skip CSRF checks, so a rule must never match more than it says
  describe('rules that must not match more than they say', () => {
    it('should not treat a leading exclamation point as matching everything else', () => {
      assert.strictEqual(wildcardMatch('/api/foo', ['!/api/bar']), false, 'a rule like this must not exempt every other route')
    })

    it('should match a rule with a leading exclamation point against that same string only', () => {
      assert.strictEqual(wildcardMatch('!/api/bar', ['!/api/bar']), true)
      assert.strictEqual(wildcardMatch('/api/bar', ['!/api/bar']), false)
    })

    // node and bun disagree on the next few by default, so these hold them to the same answers
    it('should not match a name that starts with a dot unless the rule spells the dot out', () => {
      assert.strictEqual(wildcardMatch('/.env', ['/*']), false)
      assert.strictEqual(wildcardMatch('/api/.hidden/foo', ['/api/**']), false)
      assert.strictEqual(wildcardMatch('/.well-known/.hidden', ['/.well-known/*']), false, 'a dot in one part of the rule should not cover another')
      assert.strictEqual(wildcardMatch('/.well-known/foo', ['/.well-known/*']), true)
      assert.strictEqual(wildcardMatch('/.env', ['/{.env,foo}']), true)
    })

    it('should not count a trailing slash as something for a wildcard to match', () => {
      assert.strictEqual(wildcardMatch('/api/', ['/api/*']), false)
      assert.strictEqual(wildcardMatch('/', ['/*']), false)
      assert.strictEqual(wildcardMatch('/', ['*']), false)
      assert.strictEqual(wildcardMatch('/api/', ['/api']), true)
      assert.strictEqual(wildcardMatch('/api/', ['/api/**']), true)
    })

    it('should not match a route that merely starts with the rule', () => {
      assert.strictEqual(wildcardMatch('/webhooks/evil', ['/webhook']), false)
    })

    it('should not match a route that merely contains the rule', () => {
      assert.strictEqual(wildcardMatch('/evil/webhook', ['/webhook']), false)
    })

    it('should not treat a backslash as a path separator', () => {
      assert.strictEqual(wildcardMatch('/api\\foo\\bar', ['/api/*']), false)
    })
  })
})
