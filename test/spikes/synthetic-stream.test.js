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

import { apply } from '../../spikes/synthetic-stream/index.js'

const TOOL_ARGS = { file_path: 'package.json' }

// ---------------------------------------------------------------- ctx gia

/** ctx toi thieu: chi can `on` de bat listener va tra ve ham dispose. */
function createFakeCtx() {
  const handlers = []
  return {
    handlers,
    on(event, callback, options) {
      handlers.push({ event, callback, options })
      return () => {}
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
