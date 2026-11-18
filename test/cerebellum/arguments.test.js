/**
 * Test cho argumentsValid: cong kiem tra tool-call co thuc thi duoc khong.
 *
 * Day la thu duoc dat o cong phuc vu, nen no la lop bao ve cuoi cung truoc
 * khi phat mot tool-call chac chan that bai.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { argumentsValid } from '../../src/cerebellum/route.js'

test('read can file_path', () => {
  assert.equal(argumentsValid('read', { file_path: 'package.json' }), true)
  assert.equal(argumentsValid('read', {}), false)
  assert.equal(argumentsValid('read', { file_path: '   ' }), false)
  assert.equal(argumentsValid('read', { file_path: 42 }), false)
})

test('write can ca file_path va content', () => {
  assert.equal(argumentsValid('write', { file_path: 'a' }), false)
  assert.equal(argumentsValid('write', { file_path: 'a', content: 'b' }), true)
})

test('edit can ca old_string va new_string', () => {
  assert.equal(argumentsValid('edit', { file_path: 'a', old_string: 'b' }), false)
  assert.equal(argumentsValid('edit', { file_path: 'a', old_string: 'b', new_string: 'c' }), true)
})

test('grep va glob can pattern', () => {
  assert.equal(argumentsValid('grep', { pattern: 'x' }), true)
  assert.equal(argumentsValid('glob', {}), false)
})

test('web_search can query, web_fetch can url', () => {
  assert.equal(argumentsValid('web_search', {}), false)
  assert.equal(argumentsValid('web_search', { query: 'x' }), true)
  assert.equal(argumentsValid('web_fetch', { query: 'x' }), false)
  assert.equal(argumentsValid('web_fetch', { url: 'https://example.com' }), true)
})

test('ten tool khong co trong bang thi TU CHOI (fail closed)', () => {
  assert.equal(argumentsValid('totally-unknown', {}), false)
  assert.equal(argumentsValid('totally-unknown', { file_path: 'x' }), false)
})

test('ten tool di theo prototype chain khong lam nem', () => {
  // `REQUIRED_ARGS['constructor']` tung tra ve `Object` va `.every` nem.
  // `TOOL_NAME_RE` chap nhan nhung ten nay, nen day la duong that.
  for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
    assert.equal(argumentsValid(name, {}), false, `${name} phai bi tu choi`)
  }
})

test('name khong phai string, hoac args khong phai object', () => {
  for (const name of [null, undefined, 42, {}, []]) {
    assert.equal(argumentsValid(name, {}), false)
  }
  for (const args of [null, undefined, 42, 'x', []]) {
    assert.equal(argumentsValid('read', args), false)
  }
})
