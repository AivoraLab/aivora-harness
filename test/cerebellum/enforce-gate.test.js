/**
 * Cong `enforce` — ham danh gia thuan (issue #25).
 *
 * Vi sao can ham rieng: cong phai tra loi duoc bang so, va phai tu choi doc
 * "0/28 served" la dat. Truoc day khong co cho nao dien giai cac con so cua
 * benchmark thanh mot quyet dinh dat/khong dat, nen moi nguoi doc mot kieu.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enforceGate, ENFORCE_GATE } from '../../src/cerebellum/route.js'

test('hang so cong dung so da chot', () => {
  assert.equal(ENFORCE_GATE.accuracyMin, 0.95)
  assert.equal(ENFORCE_GATE.minServed, 10)
  assert.equal(ENFORCE_GATE.forbiddenMax, 0)
})

test('0 buoc phuc vu KHONG duoc coi la dat (0/0 khong co nghia)', () => {
  const verdict = enforceGate({ served: 0, correct: 0, forbidden: 0 })
  assert.equal(verdict.pass, false)
  assert.match(verdict.reason, /minServed|mau so/)
})

test('duoi minServed thi khong dat, du do dung 100%', () => {
  const verdict = enforceGate({ served: 9, correct: 9, forbidden: 0 })
  assert.equal(verdict.pass, false)
  assert.match(verdict.reason, /minServed/)
})

test('du minServed nhung duoi 95% thi khong dat', () => {
  const verdict = enforceGate({ served: 20, correct: 18, forbidden: 0 })
  assert.equal(verdict.pass, false)
  assert.equal(verdict.accuracy, 0.9)
})

test('dung bang 95% va du minServed thi dat', () => {
  const verdict = enforceGate({ served: 20, correct: 19, forbidden: 0 })
  assert.equal(verdict.accuracy, 0.95)
  assert.equal(verdict.pass, true)
})

test('mot lan chon tool bi cam thi khong dat, du do dung cao', () => {
  const verdict = enforceGate({ served: 20, correct: 20, forbidden: 1 })
  assert.equal(verdict.pass, false)
  assert.match(verdict.reason, /bi cam/)
})

test('dat het minServed + 95% + 0 forbidden thi dat', () => {
  const verdict = enforceGate({ served: 12, correct: 12, forbidden: 0 })
  assert.equal(verdict.pass, true)
})

test('shadow con do (serve > 0) thi khong dat, du benchmark dat', () => {
  const verdict = enforceGate({ served: 20, correct: 20, forbidden: 0, shadowLeak: true })
  assert.equal(verdict.pass, false)
  assert.match(verdict.reason, /shadow|ro ri/i)
})

test('du lieu rac khong lam ham nem va khong bao gio dat', () => {
  for (const bad of [null, undefined, {}, { served: 'x' }, { served: -1 }, { served: 10, correct: 11 }]) {
    const verdict = enforceGate(bad)
    assert.equal(verdict.pass, false, `input ${JSON.stringify(bad)} phai KHONG dat`)
  }
})

// rv28 F4: getter nem loi lam cong nem, tuc cong "khong biet". "Khong biet"
// khong duoc coi la dat, va cung khong duoc lam sap trinh goi.
test('getter nem loi thi khong nem ra ngoai va KHONG dat', () => {
  const hostile = {
    get served() {
      throw new Error('boom')
    },
  }
  assert.doesNotThrow(() => enforceGate(hostile))
  assert.equal(enforceGate(hostile).pass, false)
})
