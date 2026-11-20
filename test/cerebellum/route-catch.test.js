/**
 * `routeDecision` khong duoc nuot loi noi bo (issue #25, follow-up).
 *
 * Chuyen da xay ra that: `hashCallKey` goi `callKeyOf` ma khong import. `catch`
 * trong `routeDecision` bien `ReferenceError` do thanh mot quyet dinh `clarify`
 * hop le — nen MOI buoc deu bi chan im lang, trong khi toan bo test van xanh.
 * Chi lo ra khi chay voi L0 that.
 *
 * Rule khong phai "catch phai nem". Rule la: mot loi noi bo phai PHAN BIET DUOC
 * voi mot quyet dinh `clarify` binh thuong. Cach lam: tra `clarify` nhu cu (de
 * mot middleware loi khong giet ca turn — rang buoc cua issue #8), nhung reason
 * phai khac `REASONS.clarify` va phai mang ma loi, de no hien ra trong log va
 * trong test.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeDecision, REASONS, INTERNAL_ERROR_PREFIX } from '../../src/cerebellum/route.js'

const view = { toolNames: ['read', 'grep'], messageCount: 4 }
const goodAnswers = { 0: { choice: 'read', confidence: 0.9 } }

test('duong binh thuong khong bi anh huong', () => {
  const route = routeDecision(goodAnswers, view, { classes: ['read'], counts: { read: 1 } })
  assert.equal(route.kind, 'direct')
  assert.equal(route.reason, REASONS.direct)
})

test('clarify binh thuong (khong co dap an) KHONG mang ma loi noi bo', () => {
  const route = routeDecision({}, view, {})
  assert.equal(route.kind, 'stop')
  assert.equal(route.reason, REASONS.stop)
})

test('loi noi bo KHONG duoc giong clarify binh thuong', () => {
  const { routeDecision: fresh } = { routeDecision }
  // Dap an doc ac: getter nem loi khi routeDecision doc confidence.
  const hostile = {
    0: {
      get choice() {
        return 'read'
      },
      get confidence() {
        throw new Error('boom-noi-bo')
      },
    },
  }
  const route = fresh(hostile, view, {})
  assert.equal(route.kind, 'clarify', 'van tra clarify: mot middleware loi khong duoc giet turn')
  assert.notEqual(
    route.reason,
    REASONS.clarify,
    'nhung reason PHAI khac clarify binh thuong, neu khong loi bi nuot',
  )
  assert.match(route.reason, new RegExp(`^${INTERNAL_ERROR_PREFIX}`))
  assert.match(route.reason, /boom-noi-bo/, 'phai mang thong diep loi de con doc duoc')
})

test('ma loi noi bo duoc xuat ra nhu mot hang so co ten', () => {
  assert.equal(typeof INTERNAL_ERROR_PREFIX, 'string')
  assert.ok(INTERNAL_ERROR_PREFIX.length > 0)
  // Khong duoc trung voi bat ky reason binh thuong nao, neu khong lai lan lon.
  for (const value of Object.values(REASONS)) {
    assert.equal(
      value.startsWith(INTERNAL_ERROR_PREFIX),
      false,
      `reason binh thuong "${value}" khong duoc bat dau bang ma loi`,
    )
  }
})

test('loi noi bo van tra mot Route hop le (khong nem ra ngoai)', () => {
  const hostile = {
    0: {
      get choice() {
        throw new Error('x')
      },
    },
  }
  assert.doesNotThrow(() => routeDecision(hostile, view, {}))
  const route = routeDecision(hostile, view, {})
  assert.equal(typeof route.kind, 'string')
  assert.equal(route.toolCall, null)
})
