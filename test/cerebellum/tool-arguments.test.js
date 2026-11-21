/**
 * Test cho viec dien tham so o L1 tu transcript (issue #19).
 *
 * Ba dieu duoc ghim o day:
 *   1. `buildView` doc `options.messages` that va chi giu tham so cua lan goi
 *      tool THANH CONG gan nhat, theo tung ten tool.
 *   2. `lastToolName` la tool VUA CHAY, khong phai tool cuoi trong danh sach
 *      `options.tools`.
 *   3. `routeDecision` KHONG doc `view.toolArguments`; L0 thieu tham so thi
 *      fail closed. Resolver rieng (`arguments.js`) moi lay tham so hien tai.
 *
 * Hinh dang message duoc lay tu DSH 0.2.2-rc.3 (source `dsh-llm` va
 * `dsh-session`) va tu mot session that:
 *   - assistant: { role: 'assistant', content: [{ type: 'tool-call', id, name, arguments: '<json string>' }] }
 *   - tool:      { role: 'tool', toolCallId, content: [{ type: 'text', text }] }
 * Tham so la CHUOI JSON, khong phai object. Khong co `isError` nghia la thanh
 * cong (false bi bo khoi message).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildView } from '../../src/cerebellum/view.js'
import { routeDecision, argumentsValid } from '../../src/cerebellum/route.js'
import { compileQuestions } from '../../src/cerebellum/compile.js'
import { toolSummary } from '../../src/cerebellum/profiles.js'
import { apply } from '../../src/cerebellum/index.js'

const SESSION = 'session-w19'

/** Hinh dang that: hai lan goi tool thanh cong, lan cuoi la `grep`. */
const REAL_MESSAGES = [
  { role: 'user', content: [{ type: 'text', text: 'doc file' }] },
  {
    role: 'assistant',
    content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"file_path":"package.json"}' }],
  },
  { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
  {
    role: 'assistant',
    content: [{ type: 'tool-call', id: 'c2', name: 'grep', arguments: '{"pattern":"foo"}' }],
  },
  { role: 'tool', toolCallId: 'c2', content: [{ type: 'text', text: 'ok' }] },
]

function view(overrides = {}) {
  return {
    sessionId: SESSION,
    turn: 2,
    step: 2,
    toolNames: ['read', 'grep'],
    lastToolName: 'grep',
    lastRole: 'tool',
    messageCount: 5,
    hasUserText: true,
    toolArguments: { read: { file_path: 'package.json' } },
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

// ---------------------------------------------------------------- view

test('view: lastToolName la tool VUA CHAY, khong phai tool cuoi trong tools', () => {
  const built = buildView({ tools: ['grep', 'read'], messages: REAL_MESSAGES })
  assert.equal(built.lastToolName, 'grep', 'lan cuoi da chay la grep')
})

test('view: toolArguments giu tham so cua lan thanh cong gan nhat theo tung tool', () => {
  const built = buildView({ tools: ['read', 'grep'], messages: REAL_MESSAGES })
  assert.deepEqual(built.toolArguments, {
    read: { file_path: 'package.json' },
    grep: { pattern: 'foo' },
  })
})

test('view: tool call that bai khong duoc giu', () => {
  const messages = [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"file_path":"package.json"}' }],
    },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'loi' }], isError: true },
  ]
  const built = buildView({ tools: ['read'], messages })
  assert.deepEqual(built.toolArguments, {})
  assert.equal(built.lastToolName, 'read', 'tool da chay, du that bai')
})

test('view: tool call chua co ket qua khong duoc coi la thanh cong', () => {
  const messages = [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"file_path":"package.json"}' }],
    },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c2', name: 'grep', arguments: '{"pattern":"foo"}' }],
    },
  ]
  const built = buildView({ tools: ['read', 'grep'], messages })
  assert.deepEqual(built.toolArguments, { read: { file_path: 'package.json' } })
  assert.equal(built.lastToolName, 'read', 'grep chua chay nen khong phai last tool')
})

test('view: lan thanh cong moi nhat co arguments hong thi xoa ca entry cu', () => {
  const messages = [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"file_path":"package.json"}' }],
    },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c2', name: 'read', arguments: 'khong phai json' }],
    },
    { role: 'tool', toolCallId: 'c2', content: [{ type: 'text', text: 'ok' }] },
  ]
  const built = buildView({ tools: ['read'], messages })
  assert.deepEqual(built.toolArguments, {}, 'khong duoc roi ve lan cu')
  assert.equal(built.lastToolName, 'read')
})

test('view: lan goi sau that bai xoa entry cua lan thanh cong truoc', () => {
  const messages = [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"file_path":"a.json"}' }],
    },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c2', name: 'read', arguments: '{"file_path":"b.json"}' }],
    },
    { role: 'tool', toolCallId: 'c2', content: [{ type: 'text', text: 'loi' }], isError: true },
  ]
  const built = buildView({ tools: ['read'], messages })
  assert.deepEqual(built.toolArguments, {}, 'khong duoc dung lai a.json')
  assert.equal(built.lastToolName, 'read', 'read da chay, du lan moi that bai')
})

test('view: qua 8 khoa thi tu choi toan bo tham so', () => {
  const args = { file_path: 'package.json' }
  for (let index = 0; index < 8; index += 1) args[`x${index}`] = 'v'
  const messages = [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: JSON.stringify(args) }],
    },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
  ]
  const built = buildView({ tools: ['read'], messages })
  assert.deepEqual(built.toolArguments, {})
})

test('view: qua 2048 ky tu tong thi tu choi toan bo tham so', () => {
  const args = {
    file_path: 'a'.repeat(500),
    x1: 'b'.repeat(500),
    x2: 'c'.repeat(500),
    x3: 'd'.repeat(500),
    x4: 'e'.repeat(500),
  }
  const messages = [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: JSON.stringify(args) }],
    },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
  ]
  const built = buildView({ tools: ['read'], messages })
  assert.deepEqual(built.toolArguments, {})
})

test('view: khong giu tham so cua tool khong nam trong danh sach chi doc', () => {
  const messages = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          id: 'c1',
          name: 'write',
          arguments: '{"file_path":"a.txt","content":"BI MAT"}',
        },
      ],
    },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
  ]
  const built = buildView({ tools: ['write'], messages })
  assert.deepEqual(built.toolArguments, {})
  assert.equal(JSON.stringify(built).includes('BI MAT'), false)
})

test('view: tham so qua dai bi tu choi, khong cat ngan', () => {
  const longPath = 'a'.repeat(600)
  const messages = [
    {
      role: 'assistant',
      content: [
        { type: 'tool-call', id: 'c1', name: 'read', arguments: JSON.stringify({ file_path: longPath }) },
      ],
    },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
  ]
  const built = buildView({ tools: ['read'], messages })
  assert.deepEqual(built.toolArguments, {})
})

test('view: khong chua transcript hay van ban nguoi dung', () => {
  const built = buildView({
    tools: ['read'],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'bi mat' }] }],
  })
  assert.equal('messages' in built, false)
  assert.equal(JSON.stringify(built).includes('bi mat'), false)
})

// ---------------------------------------------------------------- compile

test('compile: cau hoi "Last tool" dung tool vua chay', () => {
  const built = buildView({ tools: ['grep', 'read'], messages: REAL_MESSAGES })
  const questions = compileQuestions(built, toolSummary(built.toolNames))
  const question = questions.find((entry) => entry.text.startsWith('Last tool '))
  assert.ok(question, 'phai co cau hoi Last tool')
  assert.ok(question.text.includes('Last tool grep '), question.text)
})

// ---------------------------------------------------------------- route

test('route: L0 omission never reuses an older same-tool target', () => {
  const result = routeDecision(answers(), view({ toolArguments: { read: { file_path: 'old.md' } } }), summary())
  assert.equal(result.kind, 'direct')
  assert.deepEqual(result.toolCall.arguments, {})
  assert.equal(argumentsValid(result.toolCall.name, result.toolCall.arguments), false)
})

test('route: tham so L0 dua ra duoc uu tien hon view', () => {
  const result = routeDecision(answers({ arguments: { file_path: 'tu-l0.json' } }), view(), summary())
  assert.equal(result.kind, 'direct')
  assert.deepEqual(result.toolCall.arguments, { file_path: 'tu-l0.json' })
})

test('route: khong co tham so o ca hai noi -> {} va argumentsValid false (fail closed)', () => {
  const result = routeDecision(answers(), view({ toolArguments: {} }), summary())
  assert.equal(result.kind, 'direct')
  assert.deepEqual(result.toolCall.arguments, {})
  assert.equal(argumentsValid(result.toolCall.name, result.toolCall.arguments), false)
})

test('route: view.toolArguments rac khong lam nem', () => {
  for (const table of [null, 'x', [], 42, { read: 'x' }, { read: null }]) {
    let result
    assert.doesNotThrow(() => {
      result = routeDecision(answers(), view({ toolArguments: table }), summary())
    })
    assert.equal(result.kind, 'direct')
    assert.deepEqual(result.toolCall.arguments, {})
  }
})

// ---------------------------------------------------------------- index (enforce)

function fakeCtx(service) {
  const handlers = []
  const effects = []
  return {
    handlers,
    effects,
    logger: { info() {}, warn() {} },
    on(event, callback, options) {
      handlers.push({ event, callback, options })
      return () => {}
    },
    effect(execute, label) {
      const disposer = execute()
      effects.push({ label, disposer })
      return disposer
    },
    get(serviceName) {
      return serviceName === 'aivoraJev' ? service : undefined
    },
  }
}

function streamHandler(ctx) {
  const found = ctx.handlers.filter((entry) => entry.event === 'llm/stream')
  assert.equal(found.length, 1)
  return found[0]
}

function downstream() {
  return {
    async *[Symbol.asyncIterator]() {
      yield { type: 'text-delta', index: 0, text: 'real' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

async function drain(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

/** L0 chi chon ten tool, KHONG dua tham so. */
function choiceOnlyService() {
  return {
    decide: async (request) => ({
      answers: (request?.questions ?? []).map((question, index) =>
        index === 0
          ? {
              id: question.id,
              text: question.text,
              choice: 'read',
              confidence: 0.9,
              probabilities: Object.fromEntries(
                (question.criteria ?? ['read']).map((name) => [name, name === 'read' ? 1 : 0]),
              ),
            }
          : { id: question.id, text: question.text, confidence: 0.9 },
      ),
      degraded: null,
      usage: null,
      latencyMs: 1,
    }),
  }
}

function realOptions(overrides = {}) {
  return {
    provider: 'p',
    model: 'm',
    sessionId: SESSION,
    messages: REAL_MESSAGES,
    tools: [{ name: 'read' }, { name: 'grep' }],
    ...overrides,
  }
}

test('enforce: separate argument resolver supplies current args after L0 choice', async () => {
  const ctx = fakeCtx(choiceOnlyService())
  let requests = 0
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] }, {
    argumentResolver: {
      resolve: async (request) => {
        requests += 1
        assert.equal(request.sessionId, SESSION)
        assert.equal(request.toolName, 'read')
        assert.match(request.currentAction, /doc file/)
        return { status: 'resolved', arguments: { file_path: 'current.md' } }
      },
    },
  })
  const chunks = await drain(streamHandler(ctx).callback(realOptions(), () => downstream()))
  assert.equal(requests, 1)
  const delta = chunks.find((chunk) => chunk.type === 'tool-call-delta')
  assert.ok(delta)
  assert.deepEqual(JSON.parse(delta.argumentsDelta), { file_path: 'current.md' })
})

test('enforce: missing current arguments falls through instead of replaying transcript args', async () => {
  const ctx = fakeCtx(choiceOnlyService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let nextCalls = 0
  const chunks = await drain(
    handler(realOptions(), () => {
      nextCalls += 1
      return downstream()
    }),
  )

  assert.equal(nextCalls, 1, 'current arguments are required')
  assert.equal(chunks[0].type, 'text-delta')
  assert.ok(!chunks.some((chunk) => chunk.type === 'tool-call-delta'))
})

test('shadow: resolver is never called because shadow cannot serve', async () => {
  const ctx = fakeCtx(choiceOnlyService())
  let requests = 0
  apply(ctx, { enabled: true, mode: 'shadow', enabledSessions: [SESSION] }, {
    argumentResolver: {
      resolve: async () => {
        requests += 1
        return { status: 'resolved', arguments: { file_path: 'x.md' } }
      },
    },
  })
  let nextCalls = 0
  await drain(streamHandler(ctx).callback(realOptions(), () => {
    nextCalls += 1
    return downstream()
  }))
  assert.equal(requests, 0)
  assert.equal(nextCalls, 1)
})

test('enforce: a degraded decision never pays for argument egress', async () => {
  const service = choiceOnlyService()
  const degraded = {
    decide: async (request) => ({ ...(await service.decide(request)), degraded: 'TIMEOUT' }),
  }
  const ctx = fakeCtx(degraded)
  let requests = 0
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] }, {
    argumentResolver: {
      resolve: async () => {
        requests += 1
        return { status: 'resolved', arguments: { file_path: 'x.md' } }
      },
    },
  })
  let nextCalls = 0
  await drain(streamHandler(ctx).callback(realOptions(), () => {
    nextCalls += 1
    return downstream()
  }))
  assert.equal(requests, 0)
  assert.equal(nextCalls, 1)
})

test('enforce: khong co tham so trong transcript thi van skip', async () => {
  const ctx = fakeCtx(choiceOnlyService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let nextCalls = 0
  const chunks = await drain(
    handler(
      realOptions({
        messages: [
          {
            role: 'assistant',
            content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{}' }],
          },
          { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
        ],
      }),
      () => {
        nextCalls += 1
        return downstream()
      },
    ),
  )

  assert.equal(nextCalls, 1, 'khong duoc doan tham so')
  assert.equal(chunks[0].text, 'real')
})

test('enforce: read moi nhat that bai thi khong phat lai tham so cu', async () => {
  const ctx = fakeCtx(choiceOnlyService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let nextCalls = 0
  const chunks = await drain(
    handler(
      realOptions({
        messages: [
          {
            role: 'assistant',
            content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"file_path":"a.json"}' }],
          },
          { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
          {
            role: 'assistant',
            content: [{ type: 'tool-call', id: 'c2', name: 'read', arguments: '{"file_path":"b.json"}' }],
          },
          { role: 'tool', toolCallId: 'c2', content: [{ type: 'text', text: 'loi' }], isError: true },
        ],
      }),
      () => {
        nextCalls += 1
        return downstream()
      },
    ),
  )

  assert.equal(nextCalls, 1, 'khong duoc phat lai a.json cua lan thanh cong cu')
  assert.ok(!chunks.some((chunk) => chunk.type === 'tool-call-delta'))
})
