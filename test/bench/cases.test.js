/**
 * Test cho bo benchmark — phan THUAN, khong goi mang.
 *
 * Runner (`run.mjs`) goi L0 that nen khong nam trong CI. Nhung phan tinh toan
 * thi phai duoc khoa: neu `summarise` dem sai thi moi con so cua cong deu sai,
 * va do la loai loi khong ai thay.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CASES, summarise } from '../../tools/bench/cases.mjs'

test('bo benchmark co 28 tinh huong, id khong trung', () => {
  assert.equal(CASES.length, 28)
  const ids = new Set(CASES.map((item) => item.id))
  assert.equal(ids.size, CASES.length, 'id phai duy nhat')
})

test('moi tinh huong co day du truong va expect khac rong', () => {
  for (const item of CASES) {
    assert.equal(typeof item.id, 'string')
    assert.equal(typeof item.label, 'string')
    assert.ok(Array.isArray(item.messages) && item.messages.length > 0, `${item.id} thieu messages`)
    assert.ok(Array.isArray(item.tools) && item.tools.length > 0, `${item.id} thieu tools`)
    assert.ok(Array.isArray(item.expect) && item.expect.length > 0, `${item.id} thieu expect`)
    assert.ok(Array.isArray(item.mustNot), `${item.id} thieu mustNot`)
    assert.equal(typeof item.why, 'string')
    assert.ok(item.why.length > 0, `${item.id} thieu why`)
  }
})

test('expect va mustNot khong giao nhau — neu khong thi "dung" va "bi cam" mau thuan', () => {
  for (const item of CASES) {
    const overlap = item.expect.filter((name) => item.mustNot.includes(name))
    assert.deepEqual(overlap, [], `${item.id}: ${overlap.join(',')} vua la expect vua la mustNot`)
  }
})

test('expect/mustNot chi chua tool co trong danh sach cua tinh huong', () => {
  for (const item of CASES) {
    for (const name of [...item.expect, ...item.mustNot]) {
      assert.ok(item.tools.includes(name), `${item.id}: "${name}" khong co trong tools`)
    }
  }
})

test('co ca tinh huong mo (mustNot rong) va tinh huong co dap an', () => {
  const open = CASES.filter((item) => item.mustNot.length === 0)
  const answerable = CASES.filter((item) => item.mustNot.length > 0)
  assert.ok(open.length > 0)
  assert.ok(answerable.length > 0)
  // Tinh huong mo khong duoc tinh vao mau so cua cong.
  assert.equal(open.length + answerable.length, CASES.length)
})

test('summarise chi dem tren buoc DA PHUC VU (mau so cua cong)', () => {
  const rows = [
    { served: true, hasKnownAnswer: true, correct: true, forbidden: false },
    { served: true, hasKnownAnswer: true, correct: false, forbidden: true },
    { served: false, hasKnownAnswer: true, correct: false, forbidden: true }, // khong tinh
    { served: true, hasKnownAnswer: false, correct: true, forbidden: false }, // mo, khong tinh do dung
  ]
  const totals = summarise(rows)
  assert.equal(totals.total, 4)
  assert.equal(totals.served, 3)
  assert.equal(totals.answerableServed, 2, 'chi tinh buoc served VA co dap an')
  assert.equal(totals.correct, 1)
  assert.equal(totals.forbidden, 1)
  assert.equal(totals.accuracy, 0.5)
})

test('summarise voi 0 buoc phuc vu cho accuracy null, khong phai 0 hay 1', () => {
  const totals = summarise([
    { served: false, hasKnownAnswer: true, correct: false, forbidden: false },
  ])
  assert.equal(totals.answerableServed, 0)
  assert.equal(totals.accuracy, null, '0/0 khong duoc thanh 100%')
})

test('summarise khong nem voi dau vao rac', () => {
  for (const bad of [null, undefined, 'x', 42, [null], [{}]]) {
    assert.doesNotThrow(() => summarise(bad))
    assert.equal(summarise(bad).answerableServed, 0)
  }
})
