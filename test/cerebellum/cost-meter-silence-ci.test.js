/**
 * Doi chung DUONG cho tuyen bo "cerebellum khong lam `dsh-cost-meter` ghi chi
 * phi", chay duoc tren CI ma KHONG can bien moi truong nao.
 *
 * Vi sao can tep nay: `test/spikes/cost-meter-silence.test.js` do THANG vao
 * handler that cua `dsh-cost-meter`, nhung no can `AIVORA_COST_METER_DIR` (va
 * `AIVORA_DSH_CORE`), nen tren CI no `skip`. Mot test `skip` la mot test khong
 * co gia tri - dung cai bay ma `docs/PLAYBOOK.md` muc 7 cam.
 *
 * DAY LA DIEU KIEN CAN, KHONG PHAI CHUNG MINH TRUC TIEP. Tep nay khong chay
 * handler cua `dsh-cost-meter`. No chung minh hai dieu kien ma, cung lai, la
 * du theo hop dong da do o `test/spikes/cost-meter-silence.test.js`:
 *
 *   1. Khong co chunk `{ type: 'usage' }` trong BAT KY stream nao do
 *      cerebellum sinh ra - o moi nhanh va moi `Route`. Do la dieu kien can
 *      de `account()` khong duoc goi: handler that cua cost-meter chi ghi khi
 *      bat gap chunk `usage` trong stream ma no boc.
 *   2. Khi can thiep, cerebellum KHONG goi `next()`, va listener cua no duoc
 *      dang ky `prepend: true` (lop NGOAI CUNG). Do la dieu kien can de
 *      cost-meter khong bao gio duoc goi cho luot do - nen no khong co co hoi
 *      boc stream, ke ca khi stream do co usage.
 *
 * Gioi han phai noi ro, de nguoi sau khong tuong no manh hon thuc te:
 *   (a) cost-meter o day duoc thay bang mot stand-in chi mo hinh dung MOT quy
 *       tac "thay usage thi ghi". Hinh dang ban ghi that khong duoc kiem o day.
 *   (b) waterfall duoc mo hinh theo tai lieu cordis (`cordis/lib/index.js:920`
 *       - `prepend ? unshift : push` - va `:903` - chay tu ngoai vao trong,
 *       listener khong goi `next()` thi chan phan con lai), khong phai cordis
 *       that. Cordis that duoc kiem o test can bien moi truong.
 * Vi vay tep nay KHONG duoc dung de thay the test do; no chi de tren CI khong
 * con `skip`.
 *
 * Doi chung duong cua chinh phep do nam ngay trong tep nay:
 *   - mot stream CO `usage` phai lam stand-in ghi (nen no khong phai may do
 *     luon tra "khong ghi");
 *   - dao thu tu dang ky phai lam cost-meter duoc goi (nen no khong phai phep
 *     do luon tra "0 lan").
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { apply } from '../../src/cerebellum/index.js'
import { buildChunks } from '../../src/cerebellum/stream.js'

const SESSION = 'session-ci-1'

/**
 * Stream cua adapter that: sentinel de biet cerebellum co nhuong cho hay
 * khong. Khong co chunk `usage` - day la stream cua MOT NGUON KHAC, khong
 * phai stream tong hop cua cerebellum.
 */
const DOWNSTREAM = [
  { type: 'text-delta', index: 0, text: 'real' },
  { type: 'finish', reason: { kind: 'stop' } },
]

/** Bon loai chunk duy nhat ma builder duoc phep phat (xem `stream.js`). */
const SYNTHETIC_TYPES = ['block-start', 'tool-call-delta', 'block-end', 'finish']

function downstream() {
  return {
    async *[Symbol.asyncIterator]() {
      yield DOWNSTREAM[0]
      yield DOWNSTREAM[1]
    },
  }
}

async function drain(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

/**
 * ctx toi thieu de bat listener.
 *
 * Phai co ca `effect`: plugin dang ky cleanup qua `ctx.effect`, va mot ctx gia
 * chi co `on` se buoc plugin phai them guard `typeof` chi de chieu theo test -
 * do la test dang boi nguoc vao code san pham.
 */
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
    get(name) {
      return name === 'aivoraJev' ? service : undefined
    },
  }
}

/** Bat dung mot listener `llm/stream` tu ctx gia. */
function streamHandler(ctx) {
  const found = ctx.handlers.filter((entry) => entry.event === 'llm/stream')
  assert.equal(found.length, 1, 'phai dang ky dung mot listener llm/stream')
  return found[0]
}

/** Mot buoc hoi thoai binh thuong: message cuoi cung la ket qua tool. */
function conversation(overrides = {}) {
  return {
    provider: 'p',
    model: 'm',
    sessionId: SESSION,
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'read the file' }] },
      { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{}' }] },
      { role: 'tool', content: [{ type: 'tool-result', id: 'c1', content: 'ok' }] },
    ],
    tools: [{ name: 'read' }, { name: 'grep' }],
    ...overrides,
  }
}

/** Nhieu message, message cuoi cung la `tool` - de route khong roi vao passthrough. */
function manyMessages(count) {
  const roles = ['user', 'assistant', 'tool']
  const out = []
  for (let index = 0; index < count; index += 1) {
    const role = index === count - 1 ? 'tool' : roles[index % roles.length]
    out.push({ role, content: [{ type: 'text', text: `m${index}` }] })
  }
  return out
}

/**
 * Service L0 gia: moi cau hoi deu co cau tra loi, cau dau la mot tool-call HOP
 * LE (du tham so bat buoc) - neu khong, cong phuc vu tu choi mot `direct`.
 *
 * Dang tra ve dung hinh dang THAT cua L0 (`validate.js`): `answers` la object
 * khoa theo chi so cau hoi dang chuoi ("0".."n"), entry cua cau chon tool co
 * `choice`, `confidence`, `probabilities`, va `arguments` nam TREN entry.
 */
function directService() {
  return {
    decide: async (request) => ({
      answers: Object.fromEntries(
        (request?.questions ?? []).map((question, index) => {
          if (index !== 0) return [String(index), { confidence: 0.9 }]
          const criteria = Array.isArray(question.criteria) ? question.criteria : ['read']
          return [
            String(index),
            {
              choice: 'read',
              confidence: 0.9,
              probabilities: Object.fromEntries(
                criteria.map((name) => [name, name === 'read' ? 1 : 0]),
              ),
              arguments: { file_path: 'package.json' },
            },
          ]
        }),
      ),
      degraded: null,
      usage: null,
      latencyMs: 1,
    }),
  }
}

/** Khong co cau tra loi nao. */
function stopService() {
  return {
    decide: async () => ({ answers: [], degraded: null, usage: null, latencyMs: 1 }),
  }
}

/** Cau dau thieu `answer` - duong dan toi route `clarify`. */
function clarifyService() {
  return {
    decide: async (request) => ({
      answers: (request?.questions ?? []).map((question, index) =>
        index === 0
          ? { id: question.id, text: question.text }
          : { id: question.id, text: question.text, answer: 'yes' },
      ),
      degraded: null,
      usage: null,
      latencyMs: 1,
    }),
  }
}

function countingService(factory, onCall) {
  if (!factory) return undefined
  return {
    decide: async (request) => {
      onCall()
      return factory().decide(request)
    },
  }
}

/**
 * Ma tran nhanh. Moi hang la mot duong di qua `apply`, va ky vong ve hai
 * dieu kien: co can thiep hay khong, va co goi `decide` hay khong.
 *
 * `serve: true` = cerebellum phat stream tong hop (nen khong duoc goi
 * `next()`). `serve: false` = nhuong cho adapter that (nen phai goi `next()`
 * dung mot lan va stream tra ve phai NGUYEN VEN cua downstream).
 */
const ROUTES = [
  {
    label: 'direct (enforce)',
    config: { mode: 'enforce' },
    options: () => conversation(),
    service: directService,
    serve: true,
  },
  {
    label: 'direct (shadow)',
    config: { mode: 'shadow' },
    options: () => conversation(),
    service: directService,
    serve: false,
  },
  {
    label: 'stop',
    config: { mode: 'enforce' },
    options: () => conversation(),
    service: stopService,
    serve: false,
  },
  {
    label: 'passthrough',
    config: { mode: 'enforce' },
    options: () =>
      conversation({
        messages: [
          { role: 'assistant', content: [{ type: 'text', text: 'oke' }] },
          { role: 'user', content: [{ type: 'text', text: 'doc tep di' }] },
        ],
      }),
    service: directService,
    serve: false,
  },
  {
    label: 'clarify',
    config: { mode: 'enforce' },
    options: () => conversation(),
    service: clarifyService,
    serve: false,
  },
  {
    label: 'delegate',
    config: { mode: 'enforce' },
    options: () => conversation({ messages: manyMessages(13), tools: [{ name: 'web_search' }] }),
    service: directService,
    serve: false,
  },
  {
    label: 'ptc (guard 4 chan truoc L0)',
    config: { mode: 'enforce' },
    options: () => conversation({ tools: [{ name: 'run_code' }] }),
    service: directService,
    serve: false,
    decideCalls: 0,
  },
  {
    label: 'purpose khac undefined',
    config: { mode: 'enforce' },
    options: () => conversation({ purpose: 'title' }),
    service: directService,
    serve: false,
    decideCalls: 0,
  },
  {
    label: 'khong co aivoraJev',
    config: { mode: 'enforce' },
    options: () => conversation(),
    service: undefined,
    serve: false,
    decideCalls: 0,
  },
  {
    label: 'session khong duoc bat',
    config: { mode: 'enforce', enabledSessions: ['other-session'] },
    options: () => conversation(),
    service: directService,
    serve: false,
    decideCalls: 0,
  },
]

// ------------------------------------------- 1. moi Route cua builder

/**
 * Moi hinh dang `Route` ma `buildChunks` co the gap: du, thieu, sai kieu, va
 * ca route khong phai `direct`. Khong can host, khong can bien moi truong.
 */
const ROUTE_SHAPES = [
  { kind: 'direct', reason: 'r', toolCall: { name: 'read', arguments: { file_path: 'a.txt' } } },
  { kind: 'direct', reason: 'r', toolCall: { name: 'grep', arguments: { pattern: 'x' } } },
  { kind: 'direct', reason: 'r', toolCall: { name: 'web_search', arguments: { queries: ['q'] } } },
  { kind: 'direct', reason: 'r', toolCall: { name: 'read', arguments: '{}' } },
  { kind: 'direct', reason: 'r', toolCall: { name: 'read', arguments: null } },
  { kind: 'direct', reason: 'r', toolCall: { name: 'read', arguments: undefined } },
  { kind: 'direct', reason: 'r', toolCall: { name: '', arguments: {} } },
  { kind: 'direct', reason: 'r', toolCall: null },
  { kind: 'direct', reason: 'r' },
  { kind: 'stop', reason: 'r', toolCall: { name: 'read', arguments: { file_path: 'a.txt' } } },
  { kind: 'passthrough', reason: 'r', toolCall: null },
  { kind: 'clarify', reason: 'r', toolCall: null },
  { kind: 'delegate', reason: 'r', toolCall: null },
  null,
  undefined,
]

test('moi Route cua buildChunks khong phat chunk usage', () => {
  for (const route of ROUTE_SHAPES) {
    const chunks = buildChunks(route)
    assert.equal(
      chunks.some((chunk) => chunk.type === 'usage'),
      false,
      `route ${JSON.stringify(route)} khong duoc phat usage`,
    )
    assert.equal(chunks.at(-1).type, 'finish', 'chunk cuoi luon la finish')
    assert.deepEqual(chunks.at(-1).reason, { kind: 'tool-calls' })
  }
})

test('route khong phai direct khong bao gio phat tool-call', () => {
  const chunks = buildChunks({ kind: 'stop', reason: 'r', toolCall: { name: 'read', arguments: {} } })
  assert.deepEqual(chunks, [{ type: 'finish', reason: { kind: 'tool-calls' } }])
})

// ------------------------------------------- 2. ma tran qua apply that

for (const row of ROUTES) {
  test(`khong co chunk usage va khong goi next() sai cho: ${row.label}`, async () => {
    let decideCalls = 0
    const ctx = fakeCtx(
      countingService(row.service, () => {
        decideCalls += 1
      }),
    )
    apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION], ...row.config })

    const handler = streamHandler(ctx).callback
    let nextCalls = 0
    const handed = downstream()
    const chunks = await drain(
      handler(row.options(), () => {
        nextCalls += 1
        return handed
      }),
    )

    // (1) Khong mot chunk usage nao, o moi nhanh.
    assert.equal(
      chunks.some((chunk) => chunk.type === 'usage'),
      false,
      `route ${row.label}: cerebellum khong duoc phat usage`,
    )

    if (row.serve) {
      // (2) Can thiep thi KHONG goi next(): cost-meter khong co co hoi boc.
      assert.equal(nextCalls, 0, `route ${row.label}: can thiep thi khong duoc goi next()`)
      assert.deepEqual(
        chunks.map((chunk) => chunk.type),
        SYNTHETIC_TYPES,
        `route ${row.label}: dung bon loai chunk`,
      )
    } else {
      assert.equal(nextCalls, 1, `route ${row.label}: phai nhuong cho adapter that dung mot lan`)
      assert.deepEqual(chunks, DOWNSTREAM, `route ${row.label}: stream tra ve phai nguyen ven cua downstream`)
    }

    assert.equal(decideCalls, row.decideCalls ?? 1, `route ${row.label}: so lan goi L0`)
  })
}

test('tran can thiep: luot sau khi vuot tran quay ve next() va van khong co usage', async () => {
  const ctx = fakeCtx(directService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION], maxInterventions: 1 })
  const handler = streamHandler(ctx).callback

  const first = await drain(handler(conversation(), () => downstream()))
  assert.equal(first.some((chunk) => chunk.type === 'usage'), false)

  let nextCalls = 0
  const second = await drain(
    handler(conversation(), () => {
      nextCalls += 1
      return downstream()
    }),
  )
  assert.equal(nextCalls, 1, 'vuot tran thi phai goi next()')
  assert.deepEqual(second, DOWNSTREAM, 'stream cua downstream nguyen ven')
  assert.equal(second.some((chunk) => chunk.type === 'usage'), false)
})

// ------------------------------------------- 3. thu tu dang ky

/**
 * Mo hinh waterfall cua cordis, dung dung hai quy tac da doc trong
 * `cordis/lib/index.js`: `prepend` doi `unshift`/`push`, va listener khong
 * goi `next()` thi chan phan con lai.
 *
 * Mo hinh nay khong phai cordis that. Gia tri cua no: neu `prepend` bi bo,
 * bien dem `billingCalls` doi tu 0 sang 1 - tuc phep do PHAN BIET duoc hai
 * truong hop, dung nhu `docs/PLAYBOOK.md` muc 4 doi hoi.
 */
function createWaterfall() {
  const hooks = []
  return {
    hooks,
    on(callback, options = {}) {
      if (options.prepend === true) hooks.unshift(callback)
      else hooks.push(callback)
      return () => {}
    },
    run(options, inner) {
      const queue = [...hooks]
      const dispatch = () => {
        const callback = queue.shift()
        if (callback === undefined) return inner()
        let called = false
        const next = () => {
          if (called) throw new Error('next() called multiple times')
          called = true
          return dispatch()
        }
        return callback(options, next)
      }
      return dispatch()
    },
  }
}

/**
 * Stand-in cho `dsh-cost-meter`: mo hinh dung MOT quy tac cua handler that -
 * boc stream ben trong bang `next()`, va chi ghi khi bat gap chunk `usage`.
 * Hinh dang ban ghi that duoc do o `test/spikes/cost-meter-silence.test.js`.
 */
function createBilling() {
  const calls = []
  return {
    calls,
    handler(options, next) {
      const inner = next()
      return {
        async *[Symbol.asyncIterator]() {
          for await (const chunk of inner) {
            if (chunk?.type === 'usage') calls.push(chunk.usage)
            yield chunk
          }
        },
      }
    },
  }
}

test('thu tu: cerebellum prepend thi billing khong bao gio duoc goi', async () => {
  const ctx = fakeCtx(directService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const registration = streamHandler(ctx)
  const cerebellum = registration.callback

  const waterfall = createWaterfall()
  const billing = createBilling()
  let billingCalls = 0
  // cost-meter dang ky TRUOC, nhu khi plugin mount truoc cerebellum.
  waterfall.on((options, next) => {
    billingCalls += 1
    return billing.handler(options, next)
  })
  // cerebellum dang ky SAU, voi dung options ma no khai bao.
  waterfall.on(cerebellum, registration.options)

  let nextCalls = 0
  const chunks = await drain(
    waterfall.run(conversation(), () => {
      nextCalls += 1
      return downstream()
    }),
  )

  // Kiem hanh vi TRUOC, kiem hop dong dang ky SAU: neu `prepend` bi bo thi
  // chinh `billingCalls` doi tu 0 sang 1, tuc phep do phan biet duoc hai
  // truong hop - khong phai chi mot assertion ve chuoi cau hinh.
  assert.equal(billingCalls, 0, 'cerebellum o ngoai cung va khong goi next() nen cost-meter khong chay')
  assert.equal(billing.calls.length, 0, 'khong co lan ghi nao')
  assert.equal(nextCalls, 0, 'khong goi next()')
  assert.equal(chunks.some((chunk) => chunk.type === 'usage'), false)

  // Dieu kien can: dang ky lop NGOAI CUNG, va ap cho moi agent.
  assert.equal(registration.options?.prepend, true, 'phai prepend: true de thanh lop ngoai cung')
  assert.equal(registration.options?.global, true, 'phai global de ap cho moi agent')
})

test('doi chung duong cua phep do thu tu: dao thu tu thi billing PHAI chay', async () => {
  const ctx = fakeCtx(directService())
  apply(ctx, { enabled: true, mode: 'enforce', enabledSessions: [SESSION] })
  const cerebellum = streamHandler(ctx).callback

  const waterfall = createWaterfall()
  const billing = createBilling()
  let billingCalls = 0
  // cerebellum o TRONG, billing o ngoai cung.
  waterfall.on(cerebellum, { prepend: false })
  waterfall.on(
    (options, next) => {
      billingCalls += 1
      return billing.handler(options, next)
    },
    { prepend: true },
  )

  const chunks = await drain(waterfall.run(conversation(), () => downstream()))

  assert.equal(billingCalls, 1, 'billing phai chay khi no o ngoai cung')
  assert.equal(billing.calls.length, 0, 'stream khong co usage nen van khong ghi')
  assert.equal(chunks.some((chunk) => chunk.type === 'usage'), false)
})

test('doi chung duong: stand-in CO ghi khi stream co usage', async () => {
  const billing = createBilling()
  const stream = {
    async *[Symbol.asyncIterator]() {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 20 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }

  let nextCalls = 0
  await drain(
    billing.handler(conversation(), () => {
      nextCalls += 1
      return stream
    }),
  )

  assert.equal(nextCalls, 1)
  assert.deepEqual(billing.calls, [{ inputTokens: 100, outputTokens: 20 }], 'stand-in phai ghi khi thay usage')
})
