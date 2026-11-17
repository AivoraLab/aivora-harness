/**
 * Test cho spike `spikes/synthetic-stream`.
 *
 * Phan A chay thuan voi mot ctx gia toi thieu, luon chay. Phan B dua dung bo
 * chunk do qua implementation that cua host (`AssistantStreamAccumulator` +
 * `BlockAssembler` trong `dsh-llm`) va chi chay khi co bien moi truong
 * `AIVORA_DSH_CORE`.
 *
 * Khong hard-code duong dan tuyet doi: guard `hygiene` cua CI se bat va fail.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

import { apply, DEFAULTS } from '../../spikes/synthetic-stream/index.js'

const TOOL_ARGS = { file_path: 'package.json' }

// ---------------------------------------------------------------- ctx gia

/** ctx toi thieu: `on` bat listener, `effect` thu disposer nhu cordis. */
function createFakeCtx() {
  const handlers = []
  const effects = []
  return {
    handlers,
    effects,
    on(event, callback, options) {
      // Disposer dem so lan bi goi: `ctx.on` da tu thu listener theo fiber, goi
      // tay la go hai lan.
      const record = { event, callback, options, disposed: 0 }
      handlers.push(record)
      return () => {
        record.disposed += 1
      }
    },
    // `ctx.effect(execute, label)`: chay `execute` ngay, thu disposer no tra ve.
    // Cordis lam dung nhu vay (fiber.effect) — `'dispose'` khong phai event.
    effect(execute, label) {
      const disposer = execute()
      effects.push({ label, disposer })
      return disposer
    },
  }
}

/** Bat dung mot listener `llm/stream`; nhieu hon hoac it hon deu la loi. */
function getStreamListener(ctx) {
  const streamHandlers = ctx.handlers.filter((handler) => handler.event === 'llm/stream')
  assert.equal(streamHandlers.length, 1, 'phai co dung mot listener llm/stream')
  return streamHandlers[0].callback
}

/** Chay plugin voi config cho truoc tren mot ctx gia moi. */
function arm(config) {
  const ctx = createFakeCtx()
  apply(ctx, config)
  return ctx
}

/** `next()` gia: tra mot AsyncIterable co dinh va ghi lai so lan bi goi. */
function createNext(iterable) {
  const calls = []
  const next = () => {
    calls.push(true)
    return iterable
  }
  next.calls = calls
  return next
}

/** Stream gia cua adapter that, dung lam sentinel de so sanh bang `===`. */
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

/** Goi listener nhu cordis goi: dong bo, tham so la (options, next). */
async function intervene(listener, options = {}) {
  const next = createNext(passthroughIterable())
  const chunks = await collect(listener(options, next))
  return { chunks, next }
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

// ------------------------------------------------------- Phan A: ctx gia

test('enabled: false khong dang ky listener llm/stream nao', () => {
  const ctx = arm({ enabled: false })
  assert.equal(ctx.handlers.length, 0)
  assert.equal(ctx.effects.length, 0, 'tat thi khong duoc dang ky effect nao')
})

test('plan passthrough: goi next() va tra dung object cua next(), khong boc lai', async () => {
  const ctx = arm({ enabled: true, plan: 'passthrough' })
  const sentinel = passthroughIterable()
  const next = createNext(sentinel)

  const result = getStreamListener(ctx)({ provider: 'p', model: 'm' }, next)

  assert.equal(result, sentinel, 'phai la dung object next() tra ve')
  assert.equal(next.calls.length, 1, 'phai goi next() dung mot lan')
  await collect(result)
})

test('lan can thiep 1: block-start -> tool-call-delta -> block-end -> finish tool-calls', async () => {
  const ctx = arm({
    enabled: true,
    plan: 'tool-then-text',
    toolName: 'read',
    toolArguments: TOOL_ARGS,
  })

  const { chunks, next } = await intervene(getStreamListener(ctx), { provider: 'p', model: 'm' })

  assert.deepEqual(chunks.map((chunk) => chunk.type), [
    'block-start',
    'tool-call-delta',
    'block-end',
    'finish',
  ])
  assert.equal(next.calls.length, 0, 'khi can thiep thi khong duoc goi next()')
  assert.deepEqual(chunks[0], { type: 'block-start', index: 0, blockType: 'tool-call' })
  assert.deepEqual(chunks[3], { type: 'finish', reason: { kind: 'tool-calls' } })

  const delta = chunks[1]
  assert.equal(typeof delta.id, 'string')
  assert.ok(delta.id.length > 0, 'id cua tool call phai khong rong')
  assert.equal(delta.name, 'read')
  assert.equal(delta.argumentsDelta, JSON.stringify(TOOL_ARGS))

  const block = chunks[2].block
  assert.equal(block.type, 'tool-call')
  assert.equal(block.name, 'read')
  assert.equal(block.arguments, JSON.stringify(TOOL_ARGS))
  assert.equal(block.id, delta.id)
})

test('khong co chunk usage o bat ky lan can thiep nao: cost-meter vi the im lang', async () => {
  const ctx = arm({ enabled: true })
  const listener = getStreamListener(ctx)

  const first = await intervene(listener, { provider: 'p', model: 'm' })
  const second = await intervene(listener, { provider: 'p', model: 'm' })

  for (const { chunks } of [first, second]) {
    assert.equal(
      chunks.some((chunk) => chunk.type === 'usage'),
      false,
      'khong duoc co chunk type usage',
    )
    for (const chunk of chunks) {
      // cost-meter chi ghi chi phi khi thay chunk usage; thieu han key la co che.
      assert.equal(Object.hasOwn(chunk, 'usage'), false, `chunk ${chunk.type} khong duoc co key usage`)
      assert.equal(chunk.usage, undefined)
    }
  }
})

test('lan can thiep 2: text + finish stop', async () => {
  const ctx = arm({ enabled: true, finalText: 'xong roi' })
  const listener = getStreamListener(ctx)

  await intervene(listener)
  const { chunks } = await intervene(listener)

  assert.deepEqual(chunks.map((chunk) => chunk.type), [
    'block-start',
    'text-delta',
    'block-end',
    'finish',
  ])
  assert.equal(chunks[0].blockType, 'text')
  assert.equal(chunks[1].text, 'xong roi')
  assert.deepEqual(chunks[2].block, { type: 'text', text: 'xong roi' })
  assert.deepEqual(chunks[3].reason, { kind: 'stop' })
})

test('het maxInterventions: goi next() thay vi can thiep tiep', async () => {
  const ctx = arm({ enabled: true, maxInterventions: 2 })
  const listener = getStreamListener(ctx)

  await intervene(listener)
  await intervene(listener)

  const sentinel = passthroughIterable()
  const next = createNext(sentinel)
  const result = listener({ provider: 'p', model: 'm' }, next)

  assert.equal(result, sentinel)
  assert.equal(next.calls.length, 1, 'lan thu ba phai di thang xuong adapter')
})

test('options.purpose khac undefined: goi next(), khong pha loi goi phu', () => {
  for (const purpose of ['session-title', 'compaction', '']) {
    const ctx = arm({ enabled: true })
    const next = createNext(passthroughIterable())

    getStreamListener(ctx)({ purpose }, next)

    assert.equal(
      next.calls.length,
      1,
      `purpose ${JSON.stringify(purpose)} phai di thang, khong bi can thiep`,
    )
  }
})

test('sessionAllowList: session ngoai danh sach di thang, session trong danh sach bi can thiep', async () => {
  const ctx = arm({ enabled: true, sessionAllowList: ['s-allow'] })
  const listener = getStreamListener(ctx)

  const skipped = createNext(passthroughIterable())
  listener({ sessionId: 's-deny' }, skipped)
  assert.equal(skipped.calls.length, 1, 'session ngoai danh sach phai di thang')

  const { chunks, next } = await intervene(listener, { sessionId: 's-allow' })
  assert.equal(next.calls.length, 0)
  assert.equal(chunks[1].type, 'tool-call-delta')
})

test('callId cua hai lan can thiep khac nhau va la string khong rong', async () => {
  // Trong mot instance, chi lan can thiep 1 sinh tool-call (lan 2 la text), nen
  // hai callId duoc lay tu hai instance can thiep o hai thoi diem khac nhau.
  async function firstCallId() {
    const ctx = arm({ enabled: true })
    const { chunks } = await intervene(getStreamListener(ctx), { provider: 'p', model: 'm' })
    const delta = chunks.find((chunk) => chunk.type === 'tool-call-delta')
    assert.ok(delta, 'phai co tool-call-delta')
    return delta.id
  }

  const first = await firstCallId()
  await delay(10)
  const second = await firstCallId()

  assert.equal(typeof first, 'string')
  assert.ok(first.length > 0)
  assert.equal(typeof second, 'string')
  assert.ok(second.length > 0)
  assert.notEqual(first, second)
  // Hau to ngau nhien la co y: `Date.now()` mot minh se trung khi hai instance
  // arm cung mot mili-giay, va id la khoa ghep `tool/call` voi `tool/result`.
  assert.match(first, /^spike-call-\d+-\d+-[a-z0-9]+$/)
})

test('logPath: ghi JSONL co ban ghi armed va intervene', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aivora-spike-'))
  try {
    const logPath = join(dir, 'evidence.jsonl')
    const ctx = arm({ enabled: true, logPath })

    await intervene(getStreamListener(ctx), { provider: 'p', model: 'm' })

    const lines = readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const events = lines.map((record) => record.event)

    assert.ok(events.includes('armed'), `thieu ban ghi armed, co ${JSON.stringify(events)}`)
    assert.ok(events.includes('intervene'), `thieu ban ghi intervene, co ${JSON.stringify(events)}`)

    const armed = lines.find((record) => record.event === 'armed')
    assert.equal(armed.plan, 'tool-then-text')
    assert.equal(armed.maxInterventions, 2)

    const intervention = lines.find((record) => record.event === 'intervene')
    assert.equal(intervention.step, 1)
    assert.equal(intervention.kind, 'tool-call')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('config rac: khong nem, va enabled dang string khong duoc coi la bat', () => {
  for (const config of [undefined, null, [], { enabled: 'true' }]) {
    const ctx = createFakeCtx()
    assert.doesNotThrow(() => apply(ctx, config))
    assert.equal(
      ctx.handlers.filter((handler) => handler.event === 'llm/stream').length,
      0,
      `config ${JSON.stringify(config)} khong duoc bat listener`,
    )
  }

  const ctx = arm({ enabled: 'true', plan: 'tool-then-text', maxInterventions: 2 })
  assert.equal(ctx.handlers.length, 0, 'enabled string khong duoc coi la bat')
})

// -------------------------------- Nhom A: ep kieu config (khong can host)

/**
 * Duyet de quy, tra ve duong dan cua gia tri null/undefined dau tien (hoac null).
 *
 * Day dung la lop loi ma host trung phat: `AssistantStreamAccumulator` tu choi
 * `null`/`undefined` o BAT KY key nao, ke ca `name: undefined`, va loi no ra ben
 * trong vong lap agent chu khong phai trong plugin. Test chi kiem tra bang host
 * gia nen khong the bo qua lop bao ve nay.
 */
function findNullish(value, path = 'chunk') {
  if (value === null || value === undefined) return path
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findNullish(value[index], `${path}[${index}]`)
      if (found !== null) return found
    }
    return null
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const found = findNullish(child, `${path}.${key}`)
      if (found !== null) return found
    }
  }
  return null
}

/** Khang dinh moi chunk khong co null/undefined o bat ky key nao. */
function assertNoNullish(chunks, label) {
  assert.ok(chunks.length > 0, `${label}: phai co chunk`)
  for (const chunk of chunks) {
    const found = findNullish(chunk)
    assert.equal(found, null, `${label}: chunk ${chunk.type} co null/undefined tai ${found}`)
  }
}

// Config tu YAML de trong se thanh `null`, va chuoi rong/so la gia tri nguoi
// dung go nham. Ca ba phai roi ve mac dinh truoc khi vao chunk.
for (const [label, toolName] of [
  ['null', null],
  ['chuoi rong', ''],
  ['so 42', 42],
]) {
  test(`toolName ${label} roi ve mac dinh 'read', khong co null/undefined`, async () => {
    const ctx = arm({ enabled: true, toolName })
    const { chunks } = await intervene(getStreamListener(ctx), { provider: 'p', model: 'm' })

    const delta = chunks.find((chunk) => chunk.type === 'tool-call-delta')
    assert.ok(delta, 'phai co tool-call-delta')
    assert.equal(delta.name, 'read', 'toolName khong hop le phai roi ve mac dinh')
    assert.equal(chunks.find((chunk) => chunk.type === 'block-end').block.name, 'read')
    assertNoNullish(chunks, `toolName ${label}`)
  })
}

test('finalText null roi ve chuoi mac dinh: lan 2 phat text-delta la string', async () => {
  const ctx = arm({ enabled: true, finalText: null })
  const listener = getStreamListener(ctx)

  await intervene(listener, { provider: 'p', model: 'm' })
  const { chunks } = await intervene(listener, { provider: 'p', model: 'm' })

  const delta = chunks.find((chunk) => chunk.type === 'text-delta')
  assert.ok(delta, 'phai co text-delta')
  assert.equal(typeof delta.text, 'string')
  assert.equal(delta.text, DEFAULTS.finalText)
  assert.ok(delta.text.length > 0, 'text mac dinh khong duoc rong')
  assert.equal(chunks.find((chunk) => chunk.type === 'block-end').block.text, DEFAULTS.finalText)
  assertNoNullish(chunks, 'finalText null')
})

test('moi chunk o ca hai lan can thiep khong co null/undefined o bat ky key nao', async () => {
  const ctx = arm({ enabled: true, toolName: null, finalText: null, toolArguments: null })
  const listener = getStreamListener(ctx)

  const first = await intervene(listener, { provider: 'p', model: 'm' })
  const second = await intervene(listener, { provider: 'p', model: 'm' })

  assertNoNullish(first.chunks, 'lan 1')
  assertNoNullish(second.chunks, 'lan 2')
  assert.ok(first.chunks.some((chunk) => chunk.type === 'tool-call-delta'))
  assert.ok(second.chunks.some((chunk) => chunk.type === 'text-delta'))
})

// --------------------------- Nhom B: thu tu dang ky (khong env-gated)

test('listener llm/stream dang ky voi global: true va prepend: true', () => {
  const ctx = arm({ enabled: true })
  const streamHandlers = ctx.handlers.filter((handler) => handler.event === 'llm/stream')

  assert.equal(streamHandlers.length, 1)
  const options = streamHandlers[0].options
  assert.ok(options, 'phai truyen options khi dang ky')
  assert.equal(options.global, true, 'phai dang ky global: true')
  // `prepend: true` dat spike o lop NGOAI CUNG. Doi thanh false thi spike dang
  // ky SAU cost-meter va co che im lang bi dao nguoc. Test nay chi can ctx gia
  // nen chay o moi noi, khong phu thuoc bien moi truong nhu phan B.
  assert.equal(options.prepend, true, 'phai dang ky prepend: true')
})

test('dispose: apply dang ky ctx.effect, khong dang ky event dispose', () => {
  const ctx = arm({ enabled: true })
  assert.equal(ctx.effects.length, 1, 'phai dang ky dung mot effect')
  assert.equal(ctx.effects[0].label, 'aivora-spike: dispose log')
  // `'dispose'` khong phai event cordis phat; dang ky listener ten nay la code
  // chet. Da do tren runtime that: `ctx.effect` chay, `ctx.on('dispose')` khong.
  assert.equal(
    ctx.handlers.filter((handler) => handler.event === 'dispose').length,
    0,
    'khong duoc dang ky listener event dispose',
  )
})

test('dispose: disposer cua effect goi duoc, khong nem, va ghi log tong ket', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aivora-spike-'))
  try {
    const logPath = join(dir, 'evidence.jsonl')
    const ctx = arm({ enabled: true, logPath })

    await intervene(getStreamListener(ctx), { provider: 'p', model: 'm' })
    assert.doesNotThrow(() => ctx.effects[0].disposer())

    // `ctx.on` da tu thu listener theo fiber; plugin khong duoc goi tay.
    const streamHandler = ctx.handlers.find((handler) => handler.event === 'llm/stream')
    assert.equal(streamHandler.disposed, 0, 'khong duoc goi tay disposer: ctx.on da tu thu')

    const events = readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const dispose = events.find((record) => record.event === 'dispose')
    assert.ok(
      dispose,
      `thieu ban ghi dispose, co ${JSON.stringify(events.map((record) => record.event))}`,
    )
    assert.equal(dispose.interventions, 1)
    assert.equal(dispose.passthroughs, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------ Phan B: host DSH that

const coreDir = process.env.AIVORA_DSH_CORE
const skipPartB = coreDir ? false : 'thieu bien moi truong AIVORA_DSH_CORE'

/** Import dong implementation that; khong hard-code duong dan may. */
async function loadLlm() {
  const url = pathToFileURL(join(coreDir, 'dsh-llm', 'lib', 'index.js')).href
  return import(url)
}

/** Dua tung chunk qua dung hai bo ma host dung: accumulator roi assembler. */
function feedRealHost(llm, chunks) {
  const accumulator = new llm.AssistantStreamAccumulator()
  const assembler = new llm.BlockAssembler()
  let time = 1_000

  for (const chunk of chunks) {
    const timed = accumulator.push({ time, chunk })
    time += 1
    assembler.push(timed.chunk)
  }

  return assembler
}

test('phan B: chunk can thiep 1 qua AssistantStreamAccumulator + BlockAssembler that', { skip: skipPartB }, async () => {
  const llm = await loadLlm()
  assert.equal(typeof llm.AssistantStreamAccumulator, 'function')
  assert.equal(typeof llm.BlockAssembler, 'function')

  const ctx = arm({ enabled: true, toolName: 'read', toolArguments: TOOL_ARGS })
  const { chunks } = await intervene(getStreamListener(ctx))

  const assembler = feedRealHost(llm, chunks)
  const blocks = assembler.blocks()

  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].type, 'tool-call')
  assert.equal(blocks[0].name, 'read')
  assert.equal(blocks[0].arguments, JSON.stringify(TOOL_ARGS))
  assert.deepEqual(assembler.finish, { kind: 'tool-calls' })
})

test('phan B: name: undefined trong tool-call-delta lam accumulator nem TypeError', { skip: skipPartB }, async () => {
  const llm = await loadLlm()

  const ctx = arm({ enabled: true })
  const { chunks } = await intervene(getStreamListener(ctx))
  const delta = chunks.find((chunk) => chunk.type === 'tool-call-delta')
  assert.ok(delta, 'phai co tool-call-delta de tao ban hong')

  // Key `name` CO MAT voi gia tri undefined: accumulator tu choi o buoc
  // snapshot JSON, truoc ca khi kiem tra kieu cua `name`.
  const broken = { ...delta, name: undefined }
  const accumulator = new llm.AssistantStreamAccumulator()

  assert.throws(() => accumulator.push({ time: 1, chunk: broken }), TypeError)
})

test('phan B: chunk text cua lan 2 ra message co mot block text dung noi dung', { skip: skipPartB }, async () => {
  const llm = await loadLlm()

  const ctx = arm({ enabled: true, finalText: 'xong roi' })
  const listener = getStreamListener(ctx)
  await intervene(listener)
  const { chunks } = await intervene(listener)

  const assembler = feedRealHost(llm, chunks)
  const message = assembler.message({ provider: 'spike', model: 'synthetic' })

  assert.equal(message.role, 'assistant')
  assert.equal(message.content.length, 1)
  assert.equal(message.content[0].type, 'text')
  assert.equal(message.content[0].text, 'xong roi')
})
