/**
 * Do co che: vi sao `dsh-cost-meter` im lang truoc stream tong hop cua spike.
 *
 * "Ledger rong" mot minh khong chung minh duoc gi — no co the do plugin khong
 * mount, ghi sai cho, model khong co gia... Test nay do THANG vao code cua
 * cost-meter: handler that `createLlmStreamBilling` chi goi `account(...)` khi
 * chinh no bat gap mot chunk `{ type: 'usage' }` trong stream ma no boc.
 *
 * Ba phep do:
 *   A. Im lang: handler that boc stream cua spike (khong co `usage`) -> `account`
 *      khong duoc goi lan nao.
 *   B. Doi chung duong: cung handler, stream CO `usage` -> `account` goi dung
 *      mot lan, voi dung usage/model/session/provider/thoi diem bat dau.
 *   C. Thu tu: tren mot `Context` that cua cordis, spike dang ky `prepend: true`
 *      va khong goi `next()` -> handler cost-meter khong bao gio chay. Dang ky
 *      sau cost-meter -> handler chay, boc stream cua spike, nhung van khong ghi
 *      vi stream do khong co `usage`.
 *
 * Khong hard-code duong dan may nao (guard `hygiene` cua CI cam):
 *   - `AIVORA_COST_METER_DIR` -> thu muc `dsh-cost-meter` da cai (bat buoc cho A/B/C).
 *   - `AIVORA_DSH_CORE`       -> thu muc `node_modules/@deepseek-ai` cua DSH (cho C).
 * Thieu bien tuong ung thi test `skip`, khong doan duong dan.
 *
 * `createLlmStreamBilling({ account, now, bridge, activity })`: `bridge` va
 * `activity` duoc doc bang optional chaining (`bridge?.createScope`,
 * `activity?.enter`) nen khong truyen thi khong nem; chi `account` la bat buoc.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { apply } from '../../spikes/synthetic-stream/index.js'
import { apply as applyPositiveControl } from '../../spikes/synthetic-stream/positive-control.js'

const costMeterDir = process.env.AIVORA_COST_METER_DIR
const skipBilling = costMeterDir ? false : 'thieu bien moi truong AIVORA_COST_METER_DIR'
const coreDir = process.env.AIVORA_DSH_CORE
const skipOrder = coreDir ? false : 'thieu bien moi truong AIVORA_DSH_CORE'

const OPTIONS = { provider: 'spike', model: 'synthetic', sessionId: 's-1' }

// ------------------------------------------------------------- tien ich

/** Import module that cua cost-meter; khong hard-code duong dan. */
let billingModule
async function loadBilling() {
  billingModule ??= await import(pathToFileURL(join(costMeterDir, 'lib', 'billing-stream.js')).href)
  return billingModule
}

/** Import cordis cua ban DSH da cai. */
async function loadCordis() {
  const url = pathToFileURL(join(coreDir, 'cordis', 'lib', 'index.js')).href
  return import(url)
}

/** `account` gia: ghi lai moi lan bi goi, de dem va kiem tra tham so. */
function createAccount() {
  const calls = []
  const account = (...args) => {
    calls.push(args)
  }
  account.calls = calls
  return account
}

/**
 * ctx toi thieu de bat listener.
 *
 * Phai co ca `effect`: plugin dang ky cleanup qua `ctx.effect(execute, label)`
 * vi `'dispose'` khong phai event cordis phat. Mot ctx gia chi co `on` se khong
 * dung voi Context that, va se buoc plugin phai them guard `typeof` chi de
 * chieu theo test — do la test dang boi nguoc vao code san pham.
 */
function createFakeCtx() {
  const handlers = []
  const effects = []
  return {
    handlers,
    effects,
    on(event, callback, options) {
      handlers.push({ event, callback, options })
      return () => {}
    },
    effect(execute, label) {
      const disposer = execute()
      effects.push({ label, disposer })
      return disposer
    },
  }
}

/** Bat dung mot listener `llm/stream` tu ctx gia. */
function getStreamListener(ctx) {
  const streamHandlers = ctx.handlers.filter((handler) => handler.event === 'llm/stream')
  assert.equal(streamHandlers.length, 1, 'phai co dung mot listener llm/stream')
  return streamHandlers[0].callback
}

/**
 * Lay chinh listener ma `apply` cua spike sinh ra, khong sua plugin.
 *
 * Can listener tran nay cho phep do C dang ky lai no tren `Context` that voi
 * `prepend: false` — `apply` hard-code `prepend: true` nen khong the lam khac.
 */
function captureSpikeListener(config = { enabled: true }) {
  const ctx = createFakeCtx()
  apply(ctx, config)
  return getStreamListener(ctx)
}

/** Stream gia cua adapter that: sentinel cho `next()`. */
function passthroughIterable() {
  return {
    async *[Symbol.asyncIterator]() {
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

const SPIKE_CHUNK_TYPES = ['block-start', 'tool-call-delta', 'block-end', 'finish']

// ------------------------------------------------- A. co che im lang

test('im lang: handler that boc stream cua spike (khong usage) -> account khong duoc goi', { skip: skipBilling }, async () => {
  const { createLlmStreamBilling } = await loadBilling()

  const spikeListener = captureSpikeListener()
  let spikeNextCalls = 0
  // Chinh stream ma plugin spike sinh ra; no khong bao gio phat `usage`.
  const spikeStream = spikeListener(OPTIONS, () => {
    spikeNextCalls += 1
    return passthroughIterable()
  })
  assert.equal(spikeNextCalls, 0, 'spike can thiep thi khong goi next()')

  const account = createAccount()
  const handler = createLlmStreamBilling({ account })

  // `next()` tra ve dung stream cua spike: day la cai handler that se boc.
  let handlerNextCalls = 0
  const output = await collect(handler(OPTIONS, () => {
    handlerNextCalls += 1
    return spikeStream
  }))

  assert.equal(handlerNextCalls, 1, 'handler phai goi next() dung mot lan')
  assert.equal(account.calls.length, 0, 'khong co usage thi account khong duoc goi lan nao')

  // Chunk di qua nguyen ven, chung minh handler da that su doc het stream.
  assert.deepEqual(output.map((chunk) => chunk.type), SPIKE_CHUNK_TYPES)
  assert.equal(
    output.some((chunk) => chunk.type === 'usage'),
    false,
    'tien de: stream cua spike khong co chunk usage',
  )
})

// ------------------------------------------- B. doi chung duong

test('doi chung duong: cung handler, stream co usage -> account goi dung mot lan', { skip: skipBilling }, async () => {
  const { createLlmStreamBilling } = await loadBilling()

  const usage = { inputTokens: 100, outputTokens: 20 }
  const account = createAccount()
  const handler = createLlmStreamBilling({ account, now: () => 424242 })

  const stream = (async function* withUsage() {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'x' }
    yield { type: 'usage', usage }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()

  const output = await collect(handler(OPTIONS, () => stream))

  assert.equal(account.calls.length, 1, 'co usage thi account phai duoc goi dung mot lan')
  const [recordedUsage, model, sessionId, startedAtMs, provider] = account.calls[0]
  assert.deepEqual(recordedUsage, usage)
  assert.equal(model, 'synthetic')
  assert.equal(sessionId, 's-1')
  assert.equal(startedAtMs, 424242)
  assert.equal(provider, 'spike')
  assert.equal(output.filter((chunk) => chunk.type === 'usage').length, 1)
})

test('doi chung duong: positive-control cua repo cung di qua dung duong ghi', { skip: skipBilling }, async () => {
  const { createLlmStreamBilling } = await loadBilling()

  const controlCtx = createFakeCtx()
  applyPositiveControl(controlCtx, {})
  const controlStream = getStreamListener(controlCtx)(OPTIONS, passthroughIterable)

  const account = createAccount()
  const handler = createLlmStreamBilling({ account })

  await collect(handler(OPTIONS, () => controlStream))

  assert.equal(account.calls.length, 1, 'positive-control phat usage thi account phai ghi')
  assert.deepEqual(account.calls[0][0], { inputTokens: 100, outputTokens: 20 })
})

// ------------------------------------------- C. thu tu dang ky quyet dinh

test('thu tu: spike prepend:true khong goi next() -> cost-meter khong bao gio chay', { skip: skipOrder }, async () => {
  const { Context } = await loadCordis()
  const { createLlmStreamBilling } = await loadBilling()

  const ctx = new Context()
  const account = createAccount()
  const billing = createLlmStreamBilling({ account })
  let handlerCalls = 0
  // Wrapper cua test: dem so lan handler cost-meter duoc goi, roi moi uy quyen.
  ctx.on('llm/stream', (options, next) => {
    handlerCalls += 1
    return billing(options, next)
  })

  // Dang ky y het code hien tai cua spike: prepend: true -> lop NGOAI CUNG.
  apply(ctx, { enabled: true })

  let nextCalls = 0
  const result = ctx.waterfall(ctx, 'llm/stream', OPTIONS, () => {
    nextCalls += 1
    return passthroughIterable()
  })
  const chunks = await collect(result)

  assert.equal(handlerCalls, 0, 'cost-meter khong duoc goi khi spike dung truoc va khong goi next()')
  assert.equal(account.calls.length, 0, 'khong co lan ghi nao')
  assert.equal(nextCalls, 0, 'spike khong goi next() nen adapter that cung khong chay')
  assert.deepEqual(chunks.map((chunk) => chunk.type), SPIKE_CHUNK_TYPES, 'stream tra ve la cua spike')
})

test('thu tu: spike dang ky SAU cost-meter -> cost-meter chay, boc stream, van khong ghi', { skip: skipOrder }, async () => {
  const { Context } = await loadCordis()
  const { createLlmStreamBilling } = await loadBilling()

  const ctx = new Context()
  const account = createAccount()
  const billing = createLlmStreamBilling({ account })
  let handlerCalls = 0
  ctx.on('llm/stream', (options, next) => {
    handlerCalls += 1
    return billing(options, next)
  })

  // `apply` cua spike hard-code `prepend: true`, va rang buoc la khong sua plugin.
  // Vi vay lay dung listener ma `apply` sinh ra roi dang ky lai voi prepend:false
  // (tuc la sau cost-meter trong mang waterfall).
  const spikeListener = captureSpikeListener()
  let spikeReturns = null
  ctx.on('llm/stream', (options, next) => {
    spikeReturns = spikeListener(options, next)
    return spikeReturns
  }, { prepend: false })

  let nextCalls = 0
  const result = ctx.waterfall(ctx, 'llm/stream', OPTIONS, () => {
    nextCalls += 1
    return passthroughIterable()
  })
  const chunks = await collect(result)

  assert.equal(handlerCalls, 1, 'cost-meter phai chay khi no dung truoc spike')
  assert.equal(account.calls.length, 0, 'handler chay nhung stream khong co usage nen khong ghi')
  assert.equal(nextCalls, 0, 'spike van la noi cuoi, khong goi next()')
  assert.notEqual(result, spikeReturns, 'cost-meter phai boc stream cua spike, khong tra thang no')
  assert.deepEqual(chunks.map((chunk) => chunk.type), SPIKE_CHUNK_TYPES, 'stream cua spike di qua cost-meter')
})
