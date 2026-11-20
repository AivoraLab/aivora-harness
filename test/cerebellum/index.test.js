/**
 * Test cho phan noi nao cua cerebellum: dang ky listener, shadow, enforce,
 * tran can thiep, va cac duong lui.
 *
 * Day la phan quyet dinh cua L1 nen no phai co test rieng, khong chi dua vao
 * test cua tung module le.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, DEFAULTS, name } from '../../src/cerebellum/index.js'

const SESSION = 'session-test-1'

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
  assert.equal(found.length, 1, 'phai dang ky dung mot listener llm/stream')
  return found[0]
}

function options(overrides = {}) {
  return {
    provider: 'p',
    model: 'm',
    sessionId: SESSION,
    // Message cuoi la tool result: van ban nguoi dung da duoc xu ly, nen route
    // khong roi vao nhanh passthrough. Day la dang cua buoc thu hai tro di,
    // dung luc cerebellum duoc phep phuc vu.
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'read the file' }] },
      { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{}' }] },
      { role: 'tool', content: [{ type: 'tool-result', id: 'c1', content: 'ok' }] },
    ],
    tools: [{ name: 'read' }, { name: 'grep' }],
    ...overrides,
  }
}

/**
 * Service L0 gia: tra loi dep, khong degraded.
 *
 * Cau tra loi dau tien la cau hoi chon tool (index 0), va no la mot tool-call
 * HOP LE (co du tham so bat buoc), vi cong phuc vu se tu choi mot `direct`
 * khong thuc thi duoc.
 */
function goodService() {
  return {
    decide: async (request) => ({
      answers: (request?.questions ?? []).map((question, index) => {
        if (index !== 0) return { id: question.id, confidence: 0.9 }
        const criteria = Array.isArray(question.criteria) ? question.criteria : ['read']
        return {
          id: question.id,
          choice: 'read',
          confidence: 0.9,
          probabilities: Object.fromEntries(criteria.map((name) => [name, name === 'read' ? 1 : 0])),
          arguments: { file_path: 'package.json' },
        }
      }),
      degraded: null,
      usage: null,
      latencyMs: 1,
    }),
  }
}

/** Nhu tren nhung tool-call thieu tham so bat buoc. */
function unusableService() {
  return {
    decide: async (request) => ({
      answers: (request?.questions ?? []).map((question, index) => {
        if (index !== 0) return { id: question.id, confidence: 0.9 }
        const criteria = Array.isArray(question.criteria) ? question.criteria : ['read']
        return {
          id: question.id,
          choice: 'read',
          confidence: 0.9,
          probabilities: Object.fromEntries(criteria.map((name) => [name, name === 'read' ? 1 : 0])),
          arguments: {},
        }
      }),
      degraded: null,
      usage: null,
      latencyMs: 1,
    }),
  }
}

async function drain(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

const downstream = async function* downstreamStream() {
  yield { type: 'text-delta', index: 0, text: 'real' }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

test('name la aivora-cerebellum', () => {
  assert.equal(name, 'aivora-cerebellum')
})

test('enabled=false khong dang ky listener nao', () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: false })
  assert.equal(ctx.handlers.filter((entry) => entry.event === 'llm/stream').length, 0)
  assert.equal(ctx.effects.length, 0)
})

test('dang ky voi global va prepend', () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: true, enabledSessions: [SESSION] })
  const handler = streamHandler(ctx)
  assert.equal(handler.options?.global, true, 'phai la global')
  assert.equal(handler.options?.prepend, true, 'phai prepend de thanh lop ngoai cung')
})

test('dang ky cleanup bang ctx.effect, khong phai event dispose', () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: true, enabledSessions: [SESSION] })
  assert.equal(ctx.effects.length, 1, 'phai co dung mot effect')
  assert.equal(typeof ctx.effects[0].disposer, 'function')
  assert.ok(!ctx.handlers.some((entry) => entry.event === 'dispose'), 'khong duoc dang ky event dispose')
})

test('purpose khac undefined thi tra thang next(), khong chay generator', async () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: true, enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let called = 0
  const handed = downstream()
  const next = () => {
    called += 1
    return handed
  }

  const result = handler(options({ purpose: 'title' }), next)
  assert.equal(called, 1, 'next() phai duoc goi ngay')
  assert.equal(result, handed, 'phai tra ve dung object cua next(), khong boc lai')
})

test('session khong nam trong danh sach bat thi khong phuc vu', async () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: ['other-session'] })
  const handler = streamHandler(ctx).callback

  let called = 0
  const next = () => {
    called += 1
    return downstream()
  }

  const chunks = await drain(handler(options(), next))
  assert.equal(called, 1)
  assert.equal(chunks[0].text, 'real', 'phai la stream cua downstream')
})

test('shadow: quyet dinh nhu that nhung khong phat stream tong hop', async () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: true, mode: 'shadow', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let called = 0
  const next = () => {
    called += 1
    return downstream()
  }

  const chunks = await drain(handler(options(), next))
  assert.equal(called, 1, 'shadow phai goi next()')
  assert.equal(chunks[0].text, 'real')
  assert.ok(!chunks.some((chunk) => chunk.type === 'tool-call-delta'), 'shadow khong duoc phat tool-call')
})

test('enforce: phat stream tong hop va KHONG goi next()', async () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let called = 0
  const next = () => {
    called += 1
    return downstream()
  }

  const chunks = await drain(handler(options(), next))
  assert.equal(called, 0, 'enforce khong duoc goi next()')
  const delta = chunks.find((chunk) => chunk.type === 'tool-call-delta')
  assert.ok(delta, 'phai co tool-call-delta')
  assert.equal(typeof delta.id, 'string')
  assert.ok(delta.id.length > 0)
  assert.equal(chunks.at(-1).type, 'finish')
  assert.equal(chunks.at(-1).reason.kind, 'tool-calls')
})

test('enforce khong bao gio phat chunk usage', async () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  const chunks = await drain(handler(options(), () => downstream()))
  assert.equal(chunks.filter((chunk) => chunk.type === 'usage').length, 0)
})

test('tran maxInterventions: vuot thi quay ve next()', async () => {
  const ctx = fakeCtx(goodService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION], maxInterventions: 1 })
  const handler = streamHandler(ctx).callback

  let called = 0
  const next = () => {
    called += 1
    return downstream()
  }

  const first = await drain(handler(options(), next))
  assert.equal(called, 0, 'lan dau phai phuc vu')
  assert.ok(first.some((chunk) => chunk.type === 'tool-call-delta'))

  const second = await drain(handler(options(), next))
  assert.equal(called, 1, 'lan hai phai goi next()')
  assert.equal(second[0].text, 'real')
})

test('khong co aivoraJev thi goi next(), khong nem', async () => {
  const ctx = fakeCtx(undefined)
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let called = 0
  const next = () => {
    called += 1
    return downstream()
  }

  const chunks = await drain(handler(options(), next))
  assert.equal(called, 1)
  assert.equal(chunks[0].text, 'real')
})

test('ctx.get lookup error is reported while stream falls through safely', async () => {
  const ctx = fakeCtx(goodService())
  const failures = []
  ctx.logger.warn = (...args) => failures.push(args)
  ctx.get = () => { throw new Error('service lookup failed') }
  apply(ctx, { enabled: true, mode: 'shadow', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let called = 0
  const next = () => {
    called += 1
    return downstream()
  }

  const chunks = await drain(handler(options(), next))
  assert.equal(called, 1, 'lookup failure must still fall through to the real model')
  assert.equal(chunks[0].text, 'real')
  assert.equal(failures.length, 1, 'lookup failure must not be silently swallowed')
  assert.match(failures[0].join(' '), /service lookup failed/)
})

test('aivoraJev.decide nem thi goi next() — middleware khong duoc giet turn', async () => {
  const ctx = fakeCtx({ decide: async () => { throw new Error('L0 down') } })
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let called = 0
  const next = () => {
    called += 1
    return downstream()
  }

  // Neu test nay nem, cerebellum da giet ca turn khi L0 loi.
  const chunks = await drain(handler(options(), next))
  assert.equal(called, 1)
  assert.equal(chunks[0].text, 'real')
})

test('direct nhung tool-call khong thuc thi duoc thi KHONG phuc vu', async () => {
  // `read` can `file_path`. Mot call thieu tham so se that bai ngay lan dau,
  // nen cong phuc vu phai tu choi — o CA shadow lan enforce.
  const ctx = fakeCtx(unusableService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const handler = streamHandler(ctx).callback

  let called = 0
  const next = () => {
    called += 1
    return downstream()
  }

  const chunks = await drain(handler(options(), next))
  assert.equal(called, 1, 'phai nhuong cho model lon')
  assert.ok(!chunks.some((chunk) => chunk.type === 'tool-call-delta'), 'khong duoc phat tool-call')
})

test('DEFAULTS: shadow la mac dinh, enforce phai bat tay', () => {
  assert.equal(DEFAULTS.mode, 'shadow')
  assert.ok(Number.isInteger(DEFAULTS.maxInterventions))
})
