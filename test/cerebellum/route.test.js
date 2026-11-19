/** Test cho route.js: first-win, reason an dinh, direct luon co toolCall. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeDecision } from '../../src/cerebellum/route.js'

const REASON = {
  stop: 'stop: khong co cau tra loi hoac turn da ket thuc',
  passthrough: 'passthrough: con dau vao nguoi dung hoac ket qua tool chua xu ly',
  clarify: 'clarify: thieu cau tra loi cho cau hoi bat buoc',
  delegate: 'delegate: context nang voi network/shell va messageCount vuot nguong',
  direct: 'direct: khong khop nhanh truoc; tra loi truc tiep bang tool an toan',
}

function answers(overrides = {}) {
  return [
    {
      id: 'tool-choice',
      text: 'which tool?',
      choice: 'read',
      confidence: 0.9,
      probabilities: { read: 1 },
      ...overrides,
    },
  ]
}

function view(overrides = {}) {
  return {
    sessionId: 's1',
    turn: 2,
    step: 1,
    toolNames: ['read', 'grep'],
    lastToolName: null,
    lastRole: 'assistant',
    messageCount: 3,
    hasUserText: false,
    ...overrides,
  }
}

function summary(overrides = {}) {
  return {
    classes: ['read'],
    counts: { read: 1 },
    hasRunCode: false,
    hasPtc: false,
    ...overrides,
  }
}

test('nhanh 1: answers rong/null va turn ket thuc -> stop', () => {
  for (const value of [undefined, null, [], {}]) {
    const result = routeDecision(value, view(), summary())
    assert.equal(result.kind, 'stop')
    assert.equal(result.reason, REASON.stop)
    assert.equal(result.toolCall, null)
  }

  for (const turn of ['done', 'ENDED', { status: 'completed' }, true, { active: false }]) {
    const result = routeDecision(
      answers(),
      view({ turn, hasUserText: true, messageCount: 100 }),
      summary({ classes: ['network'] }),
    )
    assert.equal(result.kind, 'stop')
    assert.equal(result.reason, REASON.stop)
    assert.equal(result.toolCall, null)
  }
})

test('nhanh 2a: con van ban nguoi dung chua xu ly -> passthrough', () => {
  const result = routeDecision(answers(), view({ lastRole: 'user', hasUserText: true }), summary())
  assert.equal(result.kind, 'passthrough')
  assert.equal(result.reason, REASON.passthrough)
  assert.equal(result.toolCall, null)
})

test('nhanh 2b: tool vua tra ket qua thi KHONG phai passthrough', () => {
  // Day la cho contract tung sai: ban dau nhanh 2 khop khi BAT KY tool nao vua
  // tra ket qua, nen trong hoi thoai that no an toan bo va cerebellum khong
  // bao gio duoc phep phuc vu. Sau khi sua, chi message cuoi la cua nguoi dung
  // moi chan.
  for (const patch of [{ lastToolName: 'read' }, { lastRole: 'tool' }, { lastRole: 'tool_result' }]) {
    const result = routeDecision(answers(), view(patch), summary())
    assert.notEqual(result.kind, 'passthrough', `khong duoc passthrough voi ${JSON.stringify(patch)}`)
    assert.equal(result.kind, 'direct')
    assert.ok(result.toolCall, 'direct phai co toolCall')
  }
})

test('first-win: khop ca nhanh 2 va nhanh 4 -> passthrough, khong phai delegate', () => {
  const result = routeDecision(
    answers(),
    view({ lastRole: 'user', hasUserText: true, lastToolName: 'shell', messageCount: 100 }),
    summary({ classes: ['network', 'shell'], hasRunCode: true }),
  )
  assert.equal(result.kind, 'passthrough')
  assert.equal(result.reason, REASON.passthrough)
  assert.notEqual(result.kind, 'delegate')
  assert.equal(result.toolCall, null)
})

test('nhanh 3: thieu cau tra loi cho cau hoi bat buoc -> clarify', () => {
  for (const missing of [undefined, null, '', '   ', [], {}]) {
    const list = [answers()[0], { id: 'risk', text: 'rui ro', answer: missing }]
    const result = routeDecision(list, view(), summary())
    assert.equal(result.kind, 'clarify')
    assert.equal(result.reason, REASON.clarify)
    assert.equal(result.toolCall, null)
  }

  const noField = [answers()[0], { id: 'risk', text: 'rui ro' }]
  assert.equal(routeDecision(noField, view(), summary()).kind, 'clarify')

  const badEntry = [answers()[0], null]
  assert.equal(routeDecision(badEntry, view(), summary()).kind, 'clarify')

  const optional = [answers()[0], { id: 'extra', text: 'tuy chon', answer: '', required: false }]
  assert.equal(routeDecision(optional, view(), summary()).kind, 'direct')
})

test('nhanh 4: network/shell va messageCount vuot nguong -> delegate', () => {
  for (const classes of [['network'], ['shell'], new Set(['network']), { network: true }]) {
    const result = routeDecision(answers(), view({ messageCount: 13 }), summary({ classes }))
    assert.equal(result.kind, 'delegate')
    assert.equal(result.reason, REASON.delegate)
    assert.equal(result.toolCall, null)
  }
})

test('nguong delegate la 12: bang 12 thi chua, 13 thi delegate', () => {
  const heavy = summary({ classes: ['network'] })
  assert.equal(routeDecision(answers(), view({ messageCount: 12 }), heavy).kind, 'direct')
  assert.equal(routeDecision(answers(), view({ messageCount: 13 }), heavy).kind, 'delegate')
})

test('nhanh 5: con lai -> direct, luon co toolCall hop le', () => {
  const result = routeDecision(answers(), view(), summary())
  assert.equal(result.kind, 'direct')
  assert.equal(result.reason, REASON.direct)
  assert.ok(result.toolCall)
  assert.equal(typeof result.toolCall.name, 'string')
  assert.ok(result.toolCall.name.trim().length > 0)
  assert.equal(typeof result.toolCall.arguments, 'object')
  assert.notEqual(result.toolCall.arguments, null)
  assert.equal(Array.isArray(result.toolCall.arguments), false)
  assert.equal(result.toolCall.name, 'read')
  assert.deepEqual(result.toolCall.arguments, {})
})

test('direct: choice chon tool va arguments tren entry duoc chuyen tiep', () => {
  const list = [
    {
      id: 'tool-choice',
      choice: 'grep',
      confidence: 0.9,
      probabilities: { read: 0.2, grep: 0.8 },
      arguments: { pattern: 'x' },
    },
  ]
  const result = routeDecision(list, view({ toolNames: ['read', 'grep'] }), summary())
  assert.equal(result.kind, 'direct')
  assert.equal(result.toolCall.name, 'grep')
  assert.deepEqual(result.toolCall.arguments, { pattern: 'x' })
})

test('direct: khong co tool nao thi khong doan read', () => {
  const result = routeDecision(answers(), view({ toolNames: [] }), summary())
  assert.equal(result.kind, 'clarify')
  assert.equal(result.toolCall, null)
})

test('direct: PTC -> run_code', () => {
  const result = routeDecision(answers(), view({ toolNames: ['run_code'] }), summary({ hasPtc: true }))
  assert.equal(result.kind, 'direct')
  assert.equal(result.toolCall.name, 'run_code')
})

test('direct: choice khong co trong toolNames thi khong phuc vu', () => {
  const result = routeDecision(answers({ choice: 'shell' }), view({ toolNames: ['read', 'grep'] }), summary())
  assert.equal(result.kind, 'clarify')
  assert.equal(result.toolCall, null)
})

test('dau vao rac: khong nem, kind hop le, direct luon co toolCall', () => {
  const answerSets = [
    undefined,
    null,
    [],
    {},
    0,
    '',
    'abc',
    [null],
    [{ id: 'a' }],
    [{ id: 'a', text: 't', answer: '' }],
    answers(),
    [answers()[0], null],
  ]
  const viewSets = [
    undefined,
    null,
    0,
    '',
    'x',
    [],
    {},
    view(),
    view({ turn: 'done' }),
    view({ hasUserText: true }),
    view({ lastToolName: 'read' }),
    view({ messageCount: 100 }),
    view({ messageCount: 'abc' }),
    view({ toolNames: 'read,grep' }),
    view({ toolNames: [null, 42, { name: 'grep' }] }),
  ]
  const summarySets = [
    undefined,
    null,
    0,
    '',
    [],
    {},
    summary(),
    summary({ classes: ['network'] }),
    summary({ classes: null }),
    summary({ hasPtc: true }),
    summary({ classes: ['shell'], counts: null }),
  ]

  for (const rawAnswers of answerSets) {
    for (const rawView of viewSets) {
      for (const rawSummary of summarySets) {
        let result
        assert.doesNotThrow(() => {
          result = routeDecision(rawAnswers, rawView, rawSummary)
        })
        assert.ok(['stop', 'passthrough', 'clarify', 'delegate', 'direct'].includes(result.kind))
        assert.equal(typeof result.reason, 'string')
        assert.ok(result.reason.length > 0)
        if (result.kind === 'direct') {
          assert.ok(result.toolCall, 'direct phai co toolCall')
          assert.equal(typeof result.toolCall.name, 'string')
          assert.ok(result.toolCall.name.trim().length > 0)
          assert.equal(typeof result.toolCall.arguments, 'object')
          assert.notEqual(result.toolCall.arguments, null)
          assert.equal(Array.isArray(result.toolCall.arguments), false)
        } else {
          assert.equal(result.toolCall, null)
        }
      }
    }
  }

  for (const [rawAnswers, rawView, rawSummary] of [
    [Symbol('x'), Symbol('y'), Symbol('z')],
    [10n, new Map(), new Set()],
    [() => {}, () => {}, () => {}],
  ]) {
    assert.doesNotThrow(() => routeDecision(rawAnswers, rawView, rawSummary))
  }
})

test('getter nem khong lam routeDecision nem', () => {
  const badView = {
    get hasUserText() {
      throw new Error('boom')
    },
  }
  const badSummary = {
    get classes() {
      throw new Error('boom')
    },
  }
  const badAnswers = [
    {
      get answer() {
        throw new Error('boom')
      },
    },
  ]

  let result
  assert.doesNotThrow(() => {
    result = routeDecision(badAnswers, badView, badSummary)
  })
  assert.equal(result.kind, 'clarify')
  assert.equal(result.toolCall, null)
})

test('chap nhan wrapper { answers: [...] }, khong chap nhan map id', () => {
  assert.equal(routeDecision({ answers: answers(), usage: null }, view(), summary()).kind, 'direct')
  // answers["0"] la vi tri duy nhat duoc doc; map theo id khong phai hop dong.
  assert.equal(routeDecision({ op: { text: 't', choice: 'read' } }, view(), summary()).kind, 'clarify')
})

test('khong thay doi dau vao', () => {
  const list = [{ id: 'op', text: 't', answer: { tool: 'grep', arguments: { pattern: 'x' } } }]
  const rawView = view()
  const rawSummary = summary()
  const before = JSON.stringify({ list, rawView, rawSummary })

  routeDecision(list, rawView, rawSummary)
  assert.equal(JSON.stringify({ list, rawView, rawSummary }), before)
})
