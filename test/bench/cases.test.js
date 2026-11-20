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
    { considered: true, served: true, hasKnownAnswer: true, correct: true, forbidden: false },
    { considered: true, served: true, hasKnownAnswer: true, correct: false, forbidden: true },
    { considered: true, served: false, hasKnownAnswer: true, correct: false, forbidden: true },
    { considered: true, served: true, hasKnownAnswer: false, correct: true, forbidden: false },
  ]
  const totals = summarise(rows)
  assert.equal(totals.total, 4)
  assert.equal(totals.served, 3)
  assert.equal(totals.answerableServed, 2, 'chi tinh buoc served VA co dap an')
  assert.equal(totals.correct, 1)
  assert.equal(totals.forbidden, 1)
  assert.equal(totals.accuracy, 0.5)
})

// rv30 F2: buoc bi `passthrough` chan TRUOC khi doc cau hoi tool khong phai mot
// quyet dinh cua L1. Tinh no vao mau so thi lo hong dinh tuyen bi ghi thanh loi
// cua L0, va cong 95% tro thanh khong the dat bang cach nao khac ngoai ha nguong.
test('buoc bi passthrough chan khong tinh vao mau so (rv30 F2)', () => {
  const rows = [
    { considered: false, served: false, hasKnownAnswer: true, correct: false, forbidden: false, routeKind: 'passthrough' },
    { considered: true, served: true, hasKnownAnswer: true, correct: true, forbidden: false, routeKind: 'direct' },
  ]
  const totals = summarise(rows)
  assert.equal(totals.total, 2)
  assert.equal(totals.considered, 1, 'chi buoc duoc xet moi tinh')
  assert.equal(totals.answerableServed, 1)
  assert.equal(totals.correct, 1)
  assert.equal(totals.accuracy, 1, 'buoc passthrough khong duoc lam giam do dung')
})

// rv30 F2, ve so lieu: 16/28 tinh huong chi co mot message nguoi dung, 13 trong
// so do co dap an. Chung di qua `passthrough` va khong bao gio duoc xet.
test('bo cau hoi co nhieu tinh huong mot luot, nen phai co cot considered', () => {
  const single = CASES.filter((item) => item.messages.length === 1)
  assert.ok(single.length >= 10, 'bo nay co nhieu tinh huong mot luot; `considered` la bat buoc')
  const answerable = single.filter((item) => item.mustNot.length > 0)
  assert.ok(answerable.length > 0, 'va trong do co tinh huong co dap an')
})

test('summarise dem loi van chuyen de mot lan hong khong giong lan that bai (rv30 F4)', () => {
  const allFailed = summarise([
    { status: 500, routeKind: 'error', considered: false, served: false, hasKnownAnswer: true },
    { status: 401, routeKind: 'error', considered: false, served: false, hasKnownAnswer: true },
  ])
  assert.equal(allFailed.transportErrors, 2)
  assert.equal(allFailed.transportErrors, allFailed.total, 'mọi buoc loi -> phat hien duoc')

  const healthy = summarise([
    { status: 200, routeKind: 'clarify', considered: true, served: false, hasKnownAnswer: true },
  ])
  assert.equal(healthy.transportErrors, 0)
})

// rv30 R1: test cu dung hai row cung hong o CA HAI dau (status != 200 VA
// routeKind === 'error'), nen xoa mot nua dieu kien di van xanh. Hai row duoi
// day tach rieng tung nua, nen moi nua deu phai con.
test('loi van chuyen bat duoc ca hai nua dieu kien rieng (rv30 R1)', () => {
  // 200 nhưng van loi (validateAnswers nem / khong co tool call).
  const httpOkButError = summarise([
    { status: 200, routeKind: 'error', considered: false, served: false, hasKnownAnswer: true },
  ])
  assert.equal(httpOkButError.transportErrors, 1, 'status 200 + route error van la loi')

  // Nem mang: status 0, khong co phan hoi.
  const networkThrow = summarise([
    { status: 0, routeKind: 'error', considered: false, served: false, hasKnownAnswer: true },
  ])
  assert.equal(networkThrow.transportErrors, 1, 'status 0 van la loi')
})

// rv30 R2: `considered` tung được gán bằng `served.length` mà không test nào đỏ.
test('considered dem dung so buoc duoc xet (rv30 R2)', () => {
  const totals = summarise([
    { status: 200, routeKind: 'passthrough', considered: false, served: false },
    { status: 200, routeKind: 'clarify', considered: true, served: false },
    { status: 200, routeKind: 'direct', considered: true, served: true },
  ])
  assert.equal(totals.considered, 2, 'considered phai la 2, khong phai served (1)')
  assert.equal(totals.served, 1)
})

// rv30 R4: buoc duoc xet va duoc phuc vu phai duoc GIU, khong bi loc mat.
test('buoc considered + served khong bao gio bi bo khoi mau so (rv30 R4)', () => {
  const totals = summarise([
    { status: 200, routeKind: 'passthrough', considered: false, served: false, hasKnownAnswer: true, correct: false },
    { status: 200, routeKind: 'direct', considered: true, served: true, hasKnownAnswer: true, correct: true },
  ])
  assert.equal(totals.answerableServed, 1)
  assert.equal(totals.correct, 1)
  assert.equal(totals.accuracy, 1)
})

test('considered thieu truong thi KHONG duoc coi la da xet (rv30 R3)', () => {
  const totals = summarise([{ status: 200, routeKind: 'direct', served: true, hasKnownAnswer: true }])
  assert.equal(totals.considered, 0, 'thieu considered = chua xet, fail closed')
})

test('summarise dem route de phan bo row duoc doc (rv30 F1/F2)', () => {
  const totals = summarise([
    { status: 200, routeKind: 'passthrough', considered: false },
    { status: 200, routeKind: 'passthrough', considered: false },
    { status: 200, routeKind: 'clarify', considered: true },
  ])
  assert.deepEqual(totals.routeCounts, { passthrough: 2, clarify: 1 })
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
