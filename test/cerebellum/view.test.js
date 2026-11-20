/** Test cho view.js: view nho, tat dinh, khong nem voi options xau. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildView } from '../../src/cerebellum/view.js'

const EMPTY_VIEW = {
  sessionId: null,
  turn: null,
  step: null,
  toolNames: [],
  lastToolName: null,
  toolArguments: {},
  lastRole: null,
  messageCount: 0,
  hasUserText: false,
  // Ba truong cho cong an toan cua issue #25: lich su goi tool (de phat hien
  // lap), so lan loi gan nhat cua tung tool, va chuoi buoc khong tien.
  toolCallHistory: [],
  consecutiveErrors: new Map(),
  noProgressStreak: 0,
}

test('khong co message nao thi tra ve view rong', () => {
  assert.deepEqual(buildView({}), EMPTY_VIEW)
  assert.deepEqual(buildView(), EMPTY_VIEW)
  assert.deepEqual(buildView({ messages: [] }), EMPTY_VIEW)
})

test('mot message: messageCount va lastRole dung', () => {
  const view = buildView({ messages: [{ role: 'assistant', content: 'chao' }] })
  assert.equal(view.messageCount, 1)
  assert.equal(view.lastRole, 'assistant')
  assert.equal(view.hasUserText, false)
})

test('nhieu luot: lastRole lay tu message cuoi, hasUserText quet ca danh sach', () => {
  const messages = [
    { role: 'user', content: 'doc file di' },
    { role: 'assistant', content: '' },
    { role: 'tool', content: 'ok' },
  ]
  const view = buildView({ messages })
  assert.equal(view.messageCount, 3)
  assert.equal(view.lastRole, 'tool')
  assert.equal(view.hasUserText, true)
})

test('hasUserText chi dung khi user co van ban khac rong', () => {
  const cases = [
    [[{ role: 'user', content: '' }], false],
    [[{ role: 'user', content: '   ' }], false],
    [[{ role: 'user', content: [{ type: 'text', text: '  ' }] }], false],
    [[{ role: 'user', content: [{ type: 'text', text: 'xin chao' }] }], true],
    [[{ role: 'user', content: ['', 'xin chao'] }], true],
    [[{ role: 'assistant', content: 'xin chao' }], false],
  ]
  for (const [messages, expected] of cases) {
    assert.equal(buildView({ messages }).hasUserText, expected)
  }
})

test('toolNames lay tu options.tools, sap xep va loai trung', () => {
  const view = buildView({
    tools: ['write', { name: 'read' }, { name: 'read' }, 'grep', null, 42],
    messages: [{ role: 'assistant', content: '', tool_calls: [{ name: 'web_search' }] }],
  })
  assert.deepEqual(view.toolNames, ['grep', 'read', 'write'])
  // `tool_calls` khong phai hinh dang that; tool-call that nam trong `content`
  // voi `type: 'tool-call'`. Khong co no thi khong co tool nao da chay.
  assert.equal(view.lastToolName, null)
  assert.deepEqual(view.toolArguments, {})
})

test('khong co tool-call: toolNames rong, lastToolName null', () => {
  const view = buildView({ tools: [] })
  assert.deepEqual(view.toolNames, [])
  assert.equal(view.lastToolName, null)
})

test('options rac khong nem va tra ve view hop le', () => {
  const inputs = [
    undefined,
    null,
    [],
    { messages: 'khong phai mang' },
    { messages: null },
    { messages: 42 },
    { tools: 'read' },
  ]
  for (const input of inputs) {
    const view = buildView(input)
    assert.deepEqual(Object.keys(view), Object.keys(EMPTY_VIEW))
    assert.equal(view.messageCount, 0)
    assert.equal(view.lastRole, null)
    assert.deepEqual(view.toolNames, [])
  }
})

test('view khong chua message hay noi dung', () => {
  const view = buildView({
    sessionId: 's-1',
    turn: 2,
    step: 3,
    tools: ['read'],
    messages: [{ role: 'user', content: 'bi mat' }],
  })
  assert.equal(view.sessionId, 's-1')
  assert.equal(view.turn, 2)
  assert.equal(view.step, 3)
  assert.equal(view.messageCount, 1)
  const serialized = JSON.stringify(view)
  assert.equal(serialized.includes('bi mat'), false)
  assert.equal('messages' in view, false)
})

test('synthetic intent summary is opt-in, normalized, and bounded', () => {
  const options = {
    tools: ['read'],
    messages: [{ role: 'user', content: 'real user content stays private' }],
    intentSummary: '  Open   the known file: package.json  ',
  }
  const live = buildView(options)
  assert.equal(Object.hasOwn(live, 'intentSummary'), false)
  assert.equal(JSON.stringify(live).includes(options.intentSummary), false)

  const synthetic = buildView(options, { includeIntentSummary: true })
  assert.equal(synthetic.intentSummary, 'Open the known file: package.json')
  assert.equal(JSON.stringify(synthetic).includes('real user content stays private'), false)

  const long = buildView({ intentSummary: 'x'.repeat(500) }, { includeIntentSummary: true })
  assert.equal(long.intentSummary.length, 240)
})

test('tat dinh va khong sua options', () => {
  const tools = ['write', 'read']
  const options = { tools, messages: [{ role: 'user', content: 'x' }] }
  const first = buildView(options)
  const second = buildView(options)
  assert.deepEqual(first, second)
  assert.deepEqual(tools, ['write', 'read'])
})

test('lastRole la null khi message cuoi khong co role hop le', () => {
  const view = buildView({
    messages: [{ role: 'user', content: 'a' }, { role: 'system', content: 'b' }],
  })
  assert.equal(view.lastRole, null)
  assert.equal(buildView({ messages: [{ role: 'user', content: 'a' }, null] }).lastRole, null)
})

test('turn va step chi nhan so huu han', () => {
  assert.equal(buildView({ turn: 1, step: 0 }).turn, 1)
  assert.equal(buildView({ turn: 1, step: 0 }).step, 0)
  assert.equal(buildView({ turn: Number.NaN }).turn, null)
  assert.equal(buildView({ step: Infinity }).step, null)
  assert.equal(buildView({ turn: '2' }).turn, null)
})
