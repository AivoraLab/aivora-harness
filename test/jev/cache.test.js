/** Test cho cache.js: LRU + TTL. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCache } from '../../src/jev/cache.js'

function clock() {
  let value = 0
  return { now: () => value, advance: (ms) => { value += ms } }
}

test('get trên cache rỗng trả undefined', () => {
  const c = createCache()
  assert.equal(c.get('nope'), undefined)
})

test('set rồi get trả đúng giá trị', () => {
  const c = createCache()
  c.set('a', { v: 1 })
  assert.deepEqual(c.get('a'), { v: 1 })
})

test('TTL: hết hạn thì trả undefined', () => {
  const k = clock()
  const c = createCache({ ttlMs: 100, now: k.now })
  c.set('a', 1)
  assert.equal(c.get('a'), 1)
  k.advance(101)
  assert.equal(c.get('a'), undefined)
})

test('TTL: đúng mốc hết hạn vẫn còn (<=)', () => {
  const k = clock()
  const c = createCache({ ttlMs: 100, now: k.now })
  c.set('a', 1)
  k.advance(99)
  assert.equal(c.get('a'), 1)
})

test('ttl = 0 thì không lưu', () => {
  const c = createCache()
  c.set('a', 1, 0)
  assert.equal(c.get('a'), undefined)
})

test('LRU: vượt max thì đuổi cái cũ nhất', () => {
  const c = createCache({ max: 2 })
  c.set('a', 1)
  c.set('b', 2)
  c.set('c', 3)
  assert.equal(c.get('a'), undefined, 'a phải bị đuổi')
  assert.equal(c.get('b'), 2)
  assert.equal(c.get('c'), 3)
  assert.equal(c.size, 2)
})

test('LRU: get chạm lại thì không bị đuổi', () => {
  const c = createCache({ max: 2 })
  c.set('a', 1)
  c.set('b', 2)
  c.get('a') // a lên cuối
  c.set('c', 3) // b phải bị đuổi, không phải a
  assert.equal(c.get('a'), 1)
  assert.equal(c.get('b'), undefined)
})

test('clear xoá hết', () => {
  const c = createCache()
  c.set('a', 1)
  c.clear()
  assert.equal(c.get('a'), undefined)
  assert.equal(c.size, 0)
})

test('stats phản ánh cấu hình', () => {
  const c = createCache({ max: 5, ttlMs: 42 })
  assert.deepEqual(c.stats(), { size: 0, max: 5, ttlMs: 42 })
})

test('key khác nhau không lẫn', () => {
  const c = createCache()
  c.set('label:a', 1)
  c.set('label:b', 2)
  assert.equal(c.get('label:a'), 1)
  assert.equal(c.get('label:b'), 2)
})
