/**
 * `routeDecision` khong duoc nuot loi noi bo (issue #25, follow-up).
 *
 * Chuyen da xay ra that: `hashCallKey` goi `callKeyOf` ma khong import.
 *
 * Ghi CHINH XAC, vi ban dau toi da ke sai: bo import do lam **do 35 test**,
 * khong phai "toan bo test van xanh" (do lai tren `main`). Loi do ON, chi la
 * duong `direct` thong thuong khong co test nao cham toi `hashCallKey`, nen tren
 * may that no hien ra thanh mot `clarify` khong ai phan biet duoc.
 *
 * Vi vay test o day phai lam DUNG hai viec: (a) chay qua duong `direct` co
 * `toolCallHistory` de `hashCallKey` thuc su duoc goi, va (b) khang dinh reason
 * cua loi noi bo KHONG trung voi `REASONS.clarify`.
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

// rv31 F3: duong "thanh cong" PHAI chay qua `hashCallKey` (diem da tung hong),
// neu khong test khong bao gio cham toi cho do va khong bat duoc bug lich su.
// `toolCallHistory` la truong ma cong LAP doc; thieu no thi `safetyGate` khong
// bao gio goi hash.
const viewWithHistory = () => ({
  ...view,
  toolCallHistory: [{ name: 'grep', callKey: 'aaaaaaaaaaaaaaaa' }],
})

test('duong binh thuong khong bi anh huong', () => {
  const route = routeDecision(goodAnswers, viewWithHistory(), { classes: ['read'], counts: { read: 1 } })
  assert.equal(route.kind, 'direct')
  assert.equal(route.reason, REASONS.direct)
})

test('dac biet: duong thanh cong PHAI chay cong lap (diem hong cua callKeyOf)', () => {
  // Neu `hashCallKey`/`callKeyOf` hong, `routeDecision` nem va roi vao reason
  // INTERNAL_ERROR thay vi `direct`. Test nay khang dinh duong do thuc su chay.
  const route = routeDecision(goodAnswers, viewWithHistory(), { classes: ['read'], counts: { read: 1 } })
  assert.equal(route.kind, 'direct', 'duong thanh cong khong duoc roi vao catch')
  assert.equal(route.reason, REASONS.direct, 'khong duoc la INTERNAL_ERROR')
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

// rv31 F3: cat 200 ky tu tung khong duoc test nao giam sat.
test('thong diep loi bi cat con 200 ky tu', () => {
  const long = 'x'.repeat(10240)
  const hostile = {
    0: {
      get choice() {
        throw new Error(long)
      },
    },
  }
  const route = routeDecision(hostile, view, {})
  assert.equal(route.kind, 'clarify')
  const detail = route.reason.slice(INTERNAL_ERROR_PREFIX.length + 1)
  assert.equal(detail.length, 200, 'phai cat dung 200 ky tu, khong hon')
})

test('thong diep ngan hon 200 giu nguyen van', () => {
  const hostile = {
    0: {
      get choice() {
        throw new Error('ngan')
      },
    },
  }
  const route = routeDecision(hostile, view, {})
  assert.match(route.reason, /ngan$/)
})

// rv31 F1: khoi catch tung TU NEM khi gap object loi doc ac, tuc doi mot
// `clarify` lay mot exception — te hon han truoc. Gio phai luon tra route.
test('object loi doc ac khong lam routeDecision nem (rv31 F1)', () => {
  const badMessage = {
    0: {
      get choice() {
        throw {
          get message() {
            throw new Error('NESTED')
          },
        }
      },
    },
  }
  assert.doesNotThrow(() => routeDecision(badMessage, view, {}))
  const first = routeDecision(badMessage, view, {})
  assert.equal(first.kind, 'clarify')
  assert.match(first.reason, new RegExp(`^${INTERNAL_ERROR_PREFIX}`))

  const badToString = {
    0: {
      get choice() {
        throw {
          toString() {
            throw new Error('TOSTRING_TRAP')
          },
        }
      },
    },
  }
  assert.doesNotThrow(() => routeDecision(badToString, view, {}))
  assert.equal(routeDecision(badToString, view, {}).kind, 'clarify')
})

test('nem khong phai Error van doc duoc', () => {
  for (const [thrown, expected] of [
    ['chuoi', /chuoi/],
    [42, /42/],
    [null, /null/],
    [undefined, /undefined/],
  ]) {
    const hostile = {
      0: {
        get choice() {
          throw thrown
        },
      },
    }
    const route = routeDecision(hostile, view, {})
    assert.match(route.reason, new RegExp(`^${INTERNAL_ERROR_PREFIX}`))
    assert.match(route.reason, expected)
  }
})

// rv31 F6: sentinel "khong doc duoc loi" phai KHONG THE trung voi mot message
// that. Truoc day mot `new Error('<khong doc duoc loi>')` that tao ra reason y
// het, nen khong phan biet duoc "loi khong doc duoc" voi "loi ten nhu the".
function unreadableRoute() {
  return routeDecision(
    {
      0: {
        get choice() {
          throw {
            get message() {
              throw new Error('latent')
            },
          }
        },
      },
    },
    view,
    {},
  )
}

test('sentinel cua "khong doc duoc loi" co so thu tu, khong lap lai (rv31 F6)', () => {
  const first = unreadableRoute().reason
  const second = unreadableRoute().reason
  assert.notEqual(first, second, 'hai lan khong doc duoc khong duoc giong nhau')
  assert.match(first, /^INTERNAL_ERROR: \[\[unreadable#\d+\]\]$/)
  assert.match(second, /^INTERNAL_ERROR: \[\[unreadable#\d+\]\]$/)
})

// GIOI HAN DA BIET, ghi lai thay vi gia vo da dong:
// Mot message THAT chep lai dung mot sentinel da thay thi VAN trung. Khong sua
// duoc bang noi dung chuoi — phan biet tuyet doi phai mang tin hieu ngoai chuoi
// (vd them `error: true` vao Route), tuc doi hop dong Route, ngoai pham vi PR
// nay. Test khang dinh gioi han con do de khong ai doc code cho la da xong.
test('GIOI HAN: message that chep sentinel van trung (rv31 F6 chua dong het)', () => {
  const sentinel = unreadableRoute().reason
  const text = sentinel.slice(INTERNAL_ERROR_PREFIX.length + 1)
  const copycat = routeDecision(
    {
      0: {
        get choice() {
          throw new Error(text)
        },
      },
    },
    view,
    {},
  ).reason
  assert.equal(copycat, sentinel, 'gioi han nay CHUA duoc dong; xem comment ngay tren')
})
