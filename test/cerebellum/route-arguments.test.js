/**
 * Test cho argumentsValid: cong kiem tra mot tool-call co thuc thi duoc khong.
 *
 * Day la lop bao ve cuoi cung truoc khi phat mot tool-call chac chan that bai.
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

test('write can file_path, va content duoc phep rong', () => {
  assert.equal(argumentsValid('write', { file_path: 'a' }), false)
  assert.equal(argumentsValid('write', { file_path: 'a', content: '' }), true)
  assert.equal(argumentsValid('write', { file_path: 'a', content: 'b' }), true)
  assert.equal(argumentsValid('write', { file_path: 'a', content: 42 }), false)
})

test('edit can old_string va new_string, new_string duoc phep rong', () => {
  assert.equal(argumentsValid('edit', { file_path: 'a', old_string: 'b' }), false)
  assert.equal(argumentsValid('edit', { file_path: 'a', old_string: 'b', new_string: '' }), true)
  assert.equal(argumentsValid('edit', { file_path: 'a', old_string: 'b', new_string: 'c' }), true)
})

test('grep va glob can pattern', () => {
  assert.equal(argumentsValid('grep', { pattern: 'x' }), true)
  assert.equal(argumentsValid('glob', {}), false)
})

test('web_search can queries la mang khong rong, web_fetch can url', () => {
  // Ten tham so la `queries`, va no phai la MANG chuoi khong rong.
  assert.equal(argumentsValid('web_search', {}), false)
  assert.equal(argumentsValid('web_search', { query: 'x' }), false)
  assert.equal(argumentsValid('web_search', { queries: 'x' }), false)
  assert.equal(argumentsValid('web_search', { queries: [] }), false)
  assert.equal(argumentsValid('web_search', { queries: ['  '] }), false)
  assert.equal(argumentsValid('web_search', { queries: ['x'] }), true)
  assert.equal(argumentsValid('web_search', { queries: ['x', 'y'] }), true)
  assert.equal(argumentsValid('web_fetch', { queries: ['x'] }), false)
  assert.equal(argumentsValid('web_fetch', { url: 'https://example.com' }), true)
})

test('ten tool khong co trong bang thi TU CHOI (fail closed)', () => {
  assert.equal(argumentsValid('totally-unknown', {}), false)
  assert.equal(argumentsValid('totally-unknown', { file_path: 'x' }), false)
})

test('ten tool di theo prototype chain khong lam nem', () => {
  // REQUIRED_ARGS['constructor'] tung tra ve Object va `.every` nem.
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

test('web_fetch chi nhan http va https', () => {
  assert.equal(argumentsValid('web_fetch', { url: 'https://example.com/a' }), true)
  assert.equal(argumentsValid('web_fetch', { url: 'http://example.com/a' }), true)
  assert.equal(argumentsValid('web_fetch', { url: 'file:///etc/passwd' }), false)
  assert.equal(argumentsValid('web_fetch', { url: 'javascript:alert(1)' }), false)
  assert.equal(argumentsValid('web_fetch', { url: 'not a url' }), false)
})