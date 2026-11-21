/** Test cho compile.js: cau hoi an dinh, toi da 8, khong nem voi dau vao rac. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileQuestions } from '../../src/cerebellum/compile.js'

function view(overrides = {}) {
  return {
    sessionId: 's1',
    turn: 2,
    step: 3,
    toolNames: ['read'],
    lastToolName: 'read',
    lastRole: 'assistant',
    messageCount: 4,
    hasUserText: false,
    ...overrides,
  }
}

function summary(overrides = {}) {
  return {
    classes: ['read'],
    counts: { read: 2 },
    hasRunCode: false,
    hasPtc: false,
    ...overrides,
  }
}

function ids(list) {
  return list.map((question) => question.id)
}

test('cung dau vao goi hai lan cho cung ket qua', () => {
  const first = compileQuestions(view(), summary())
  const second = compileQuestions(view(), summary())
  assert.deepEqual(first, second)
  assert.deepEqual(JSON.stringify(first), JSON.stringify(second))
})

test('tool khac nhau thi cau hoi khac nhau va id khac nhau', () => {
  const a = compileQuestions(view({ toolNames: ['read'], lastToolName: 'read' }), summary())
  const b = compileQuestions(view({ toolNames: ['bash'], lastToolName: 'bash' }), summary())

  assert.notDeepEqual(a, b)
  const qa = a.find((question) => question.text.includes('Last tool'))
  const qb = b.find((question) => question.text.includes('Last tool'))
  assert.ok(qa && qb)
  assert.notEqual(qa.text, qb.text)
  assert.notEqual(qa.id, qb.id)
})

test('doi toolNames trong khi lastToolName giu nguyen van doi id', () => {
  const a = compileQuestions(view({ toolNames: ['read'], lastToolName: 'read' }), summary())
  const b = compileQuestions(view({ toolNames: ['bash'], lastToolName: 'read' }), summary())

  assert.notDeepEqual(a, b)
  const qa = a.find((question) => question.text.includes('Last tool'))
  const qb = b.find((question) => question.text.includes('Last tool'))
  assert.ok(qa && qb)
  assert.notEqual(qa.id, qb.id)
})

test('id sinh tu noi dung, khong tu vi tri trong mang', () => {
  const a = compileQuestions(view({ toolNames: ['read'], lastToolName: 'read' }), summary())
  // Cung toolNames de cau hoi chon tool giong het nhau; chi lastToolName doi.
  const b = compileQuestions(view({ toolNames: ['read'], lastToolName: 'grep' }), summary())

  const changed = a
    .map((question, index) => (question.text !== b[index].text ? index : -1))
    .filter((index) => index >= 0)

  // Chi cau hoi ve tool la doi, cac cau con lai giu nguyen text va id.
  assert.equal(changed.length, 1)
  const index = changed[0]
  assert.notEqual(a[index].id, b[index].id)
  for (let other = 0; other < a.length; other += 1) {
    if (other === index) continue
    assert.equal(a[other].id, b[other].id, `id tai vi tri ${other} khong duoc doi`)
  }
  assert.deepEqual(ids(a), [...new Set(ids(a))])
})

test('luon co toi da 9 cau hoi voi moi kieu view', () => {
  const cases = [
    [undefined, undefined],
    [{}, {}],
    [view(), summary()],
    [
      view({
        turn: 999,
        step: 1000,
        toolNames: Array.from({ length: 50 }, (_, index) => `tool${index}`),
        messageCount: 5000,
        lastRole: 'tool',
        hasUserText: true,
      }),
      summary({
        classes: ['write', 'network', 'run_code', 'ptc', 'other'],
        counts: { read: 3000 },
        hasRunCode: true,
        hasPtc: true,
      }),
    ],
    [view({ toolNames: 'read', messageCount: '999' }), summary({ classes: { write: true, network: false, ptc: true } })],
  ]

  for (const [rawView, rawSummary] of cases) {
    const out = compileQuestions(rawView, rawSummary)
    assert.ok(Array.isArray(out))
    assert.ok(out.length > 0)
    assert.ok(out.length <= 9, `khong duoc qua 9, nhan duoc ${out.length}`)
    assert.equal(new Set(ids(out)).size, out.length, 'id phai duy nhat')
    for (const question of out) {
      assert.equal(typeof question.id, 'string')
      if (question.id !== 'tool-choice') {
        assert.match(question.id, /^q-[0-9a-f]{16}$/)
      }
      assert.equal(typeof question.text, 'string')
      assert.ok(question.text.length > 0)
    }
  }
})

test('dau vao rac khong nem, tra mang hop le', () => {
  const garbage = [
    [undefined, undefined],
    [null, null],
    [0, 'x'],
    ['abc', []],
    [[], [1, 2]],
    [Symbol('x'), Symbol('y')],
    [() => {}, new Map()],
    [10n, new Set()],
    [
      view({
        toolNames: 'read',
        messageCount: -1,
        turn: Number.NaN,
        step: Infinity,
        lastRole: 42,
        hasUserText: 'yes',
      }),
      summary({
        classes: { write: true, net: false },
        counts: { read: '3', bad: -2 },
        hasRunCode: 'true',
      }),
    ],
    [
      {
        get sessionId() {
          throw new Error('boom')
        },
        get toolNames() {
          throw new Error('boom')
        },
      },
      {
        get classes() {
          throw new Error('boom')
        },
      },
    ],
  ]

  for (const [rawView, rawSummary] of garbage) {
    let out
    assert.doesNotThrow(() => {
      out = compileQuestions(rawView, rawSummary)
    })
    assert.ok(Array.isArray(out))
    assert.ok(out.length <= 9)
    for (const question of out) {
      assert.equal(typeof question.id, 'string')
      assert.equal(typeof question.text, 'string')
    }
  }
})

test('summary.classes doi thi cau hoi nhom doi va id doi', () => {
  const a = compileQuestions(view(), summary({ classes: ['read'] }))
  const b = compileQuestions(view(), summary({ classes: ['write', 'network'] }))

  const qa = a.find((question) => question.text.includes('Change classes'))
  const qb = b.find((question) => question.text.includes('Change classes'))
  assert.ok(qa && qb)
  assert.notEqual(qa.text, qb.text)
  assert.notEqual(qa.id, qb.id)
  assert.ok(qb.text.includes('write/edit=yes'))
  assert.ok(qb.text.includes('network=yes'))
})

test('summary.hasRunCode va hasPtc doi thi id doi', () => {
  const a = compileQuestions(view(), summary({ hasRunCode: false, hasPtc: false }))
  const b = compileQuestions(view(), summary({ hasRunCode: true, hasPtc: true }))

  const runA = a.find((question) => question.text.startsWith('run_code='))
  const runB = b.find((question) => question.text.startsWith('run_code='))
  const ptcA = a.find((question) => question.text.startsWith('PTC='))
  const ptcB = b.find((question) => question.text.startsWith('PTC='))

  assert.ok(runA && runB && ptcA && ptcB)
  assert.notEqual(runA.id, runB.id)
  assert.notEqual(ptcA.id, ptcB.id)
  assert.ok(runB.text.includes('run_code=yes'))
  assert.ok(ptcB.text.includes('PTC=yes'))
})

test('only explicit synthetic intent summary is echoed into the tool-choice question', () => {
  const ordinary = compileQuestions(view(), summary())
  const experimental = compileQuestions(view({ intentSummary: 'Open the known URL content.' }), summary())

  assert.doesNotMatch(ordinary[0].text, /Open the known URL content/)
  assert.match(experimental[0].text, /Synthetic task intent: Open the known URL content\./)
})

test('tool-choice guidance requires complete grounded arguments without guessing', () => {
  const question = compileQuestions(view(), summary())[0]
  assert.match(question.text, /complete arguments/i)
  assert.match(question.text, /required key/i)
  assert.match(question.text, /never guess/i)
})

test('tool-choice guidance abstains when the remaining action is unsupported', () => {
  const question = compileQuestions(view(), summary())[0]
  assert.match(question.text, /remaining action/i)
  assert.match(question.text, /cannot be performed by any listed tool/i)
  assert.match(question.text, /earlier step/i)
  assert.match(question.text, /search is not email delivery/i)
})

test('summary.counts duoc dung khi view.messageCount thieu', () => {
  const rawView = view({ messageCount: undefined })
  const a = compileQuestions(rawView, summary({ counts: { read: 2 } }))
  const b = compileQuestions(rawView, summary({ counts: { read: 40 } }))

  const qa = a.find((question) => question.text.startsWith('Messages '))
  const qb = b.find((question) => question.text.startsWith('Messages '))
  assert.ok(qa && qb)
  assert.notEqual(qa.text, qb.text)
  assert.notEqual(qa.id, qb.id)
  assert.ok(qa.text.includes('Messages 2'))
  assert.ok(qa.text.includes('over=no'))
  assert.ok(qb.text.includes('Messages 40'))
  assert.ok(qb.text.includes('over=yes'))
})

test('summary.counts dang so hoac mang van duoc dung', () => {
  const rawView = view({ messageCount: undefined })
  const numeric = compileQuestions(rawView, summary({ counts: 30 }))
  const listed = compileQuestions(rawView, summary({ counts: [10, 20] }))

  const qn = numeric.find((question) => question.text.startsWith('Messages '))
  const ql = listed.find((question) => question.text.startsWith('Messages '))
  assert.ok(qn && ql)
  assert.ok(qn.text.includes('Messages 30'))
  assert.ok(ql.text.includes('Messages 30'))
  assert.deepEqual(numeric, listed)
})

test('messageCount = 0 la gia tri that, khong roi ve summary.counts', () => {
  const out = compileQuestions(view({ messageCount: 0 }), summary({ counts: { read: 40 } }))
  const question = out.find((item) => item.text.startsWith('Messages '))
  assert.ok(question)
  assert.ok(question.text.includes('Messages 0'))
  assert.ok(question.text.includes('over=no'))
})

test('view.messageCount duoc uu tien hon summary.counts', () => {
  const out = compileQuestions(view({ messageCount: 3 }), summary({ counts: { read: 40 } }))
  const question = out.find((item) => item.text.startsWith('Messages '))
  assert.ok(question)
  assert.ok(question.text.includes('Messages 3'))
  assert.ok(question.text.includes('over=no'))
})

test('van ban nguoi dung va vai tro buoc truoc di vao cau hoi', () => {
  const a = compileQuestions(view({ hasUserText: false, lastRole: 'user' }), summary())
  const b = compileQuestions(view({ hasUserText: true, lastRole: 'assistant' }), summary())

  const userA = a.find((question) => question.text.startsWith('User text'))
  const userB = b.find((question) => question.text.startsWith('User text'))
  const roleA = a.find((question) => question.text.startsWith('Previous step role'))
  const roleB = b.find((question) => question.text.startsWith('Previous step role'))

  assert.ok(userA && userB && roleA && roleB)
  assert.notEqual(userA.id, userB.id)
  assert.notEqual(roleA.id, roleB.id)
  assert.ok(userB.text.includes('pending=yes'))
  assert.ok(roleB.text.includes('assistant'))
})

test('classes tu map va mang cho cung ket qua', () => {
  const a = compileQuestions(view(), summary({ classes: ['write', 'network'] }))
  const b = compileQuestions(view(), summary({ classes: { network: true, write: true } }))
  assert.deepEqual(a, b)
})

test('khong thay doi dau vao', () => {
  const rawView = view({ toolNames: ['read', 'bash'] })
  const rawSummary = summary({ classes: ['write'] })
  const viewCopy = JSON.parse(JSON.stringify(rawView))
  const summaryCopy = JSON.parse(JSON.stringify(rawSummary))

  compileQuestions(rawView, rawSummary)
  assert.deepEqual(rawView, viewCopy)
  assert.deepEqual(rawSummary, summaryCopy)
})
