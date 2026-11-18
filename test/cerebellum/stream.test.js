/**
 * Test cho cerebellum/stream.js.
 *
 * Phan lon test chay thuan. Rieng hai test `host that` can bien moi truong
 * AIVORA_DSH_CORE tro toi thu muc node_modules/@deepseek-ai cua ban DSH da
 * cai; thieu bien thi skip, khong gia vo pass.
 *
 * Khong hard-code duong dan tuyet doi: guard hygiene cua CI se bat va fail.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { buildChunks, buildStream } from '../../src/cerebellum/stream.js'

const TOOL_ARGS = { file_path: 'package.json' }

const DIRECT_ROUTE = {
  kind: 'direct',
  reason: 'direct: tra loi bang tool an toan',
  toolCall: { name: 'read', arguments: TOOL_ARGS },
}

const BRANCH_ROUTES = [
  ['direct', DIRECT_ROUTE],
  ['direct thieu toolCall', { kind: 'direct', reason: 'direct', toolCall: null }],
  ['passthrough', { kind: 'passthrough', reason: 'passthrough', toolCall: null }],
  ['delegate', { kind: 'delegate', reason: 'delegate', toolCall: null }],
  ['clarify', { kind: 'clarify', reason: 'clarify', toolCall: null }],
  ['stop', { kind: 'stop', reason: 'stop', toolCall: null }],
  ['route undefined', undefined],
  ['route null', null],
  ['route mang rong', []],
  ['route chuoi', 'direct'],
]

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

/**
 * Tra ve duong dan cua gia tri khong hop le dau tien, hoac null.
 *
 * Host tu choi undefined/null o bat ky key nao, va con tu choi NaN/Infinity/
 * -0. Test quet ca bon loai de khong chi tin vao accumulator.
 */
function badValuePath(value, path = 'chunk') {
  if (value === undefined || value === null) return path
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Object.is(value, -0)) return path
    return null
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = badValuePath(value[index], `${path}[${index}]`)
      if (found !== null) return found
    }
    return null
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const found = badValuePath(child, `${path}.${key}`)
      if (found !== null) return found
    }
  }
  return null
}

function assertClean(chunks, label) {
  assert.ok(chunks.length > 0, `${label}: phai co chunk`)
  for (const chunk of chunks) {
    const found = badValuePath(chunk)
    assert.equal(found, null, `${label}: chunk ${chunk.type} co gia tri khong hop le tai ${found}`)
    if (Object.hasOwn(chunk, 'index')) {
      assert.ok(
        Number.isSafeInteger(chunk.index) && chunk.index >= 0,
        `${label}: index phai la so nguyen an toan >= 0`,
      )
      assert.equal(Object.is(chunk.index, -0), false, `${label}: index khong duoc la -0`)
    }
  }
}

test('direct: bon loai chunk dung thu tu, id va argumentsDelta hop le', () => {
  const chunks = buildChunks(DIRECT_ROUTE)

  assert.deepEqual(chunks.map((chunk) => chunk.type), [
    'block-start',
    'tool-call-delta',
    'block-end',
    'finish',
  ])
  assert.deepEqual(chunks[0], { type: 'block-start', index: 0, blockType: 'tool-call' })

  const delta = chunks[1]
  assert.equal(typeof delta.id, 'string')
  assert.ok(delta.id.length > 0, 'id cua tool call phai khac rong')
  assert.equal(delta.name, 'read')
  assert.equal(delta.argumentsDelta, JSON.stringify(TOOL_ARGS))

  const block = chunks[2].block
  assert.deepEqual(block, {
    type: 'tool-call',
    id: delta.id,
    name: 'read',
    arguments: JSON.stringify(TOOL_ARGS),
  })
  assert.deepEqual(chunks[3], { type: 'finish', reason: { kind: 'tool-calls' } })
  assertClean(chunks, 'direct')
})

test('buildChunks thuan: cung route cho cung chunk, khong dung dong ho', () => {
  const first = buildChunks(DIRECT_ROUTE)
  const second = buildChunks(DIRECT_ROUTE)

  assert.notEqual(first, second, 'phai tra mang moi moi lan')
  assert.deepEqual(first, second)
})

test('buildStream boc buildChunks thanh async iterable', async () => {
  const stream = buildStream(DIRECT_ROUTE)

  assert.equal(typeof stream[Symbol.asyncIterator], 'function')
  assert.equal(stream instanceof Promise, false, 'listener dong bo phai dung duoc ngay')
  assert.deepEqual(await collect(stream), buildChunks(DIRECT_ROUTE))
})

test('khong co chunk usage o bat ky nhanh nao, va luon ket thuc bang tool-calls', () => {
  for (const [label, route] of BRANCH_ROUTES) {
    const chunks = buildChunks(route)

    assert.equal(chunks.some((chunk) => chunk.type === 'usage'), false, `${label}: khong duoc co usage`)
    for (const chunk of chunks) {
      assert.equal(Object.hasOwn(chunk, 'usage'), false, `${label}: ${chunk.type} khong duoc co key usage`)
    }

    const last = chunks[chunks.length - 1]
    assert.equal(last.type, 'finish', `${label}: phai ket thuc bang finish`)
    assert.deepEqual(last.reason, { kind: 'tool-calls' }, `${label}: finish phai la tool-calls`)
    assertClean(chunks, label)
  }
})

test('khong co undefined/null/NaN/-0 o bat ky key nao (quet de quy)', () => {
  const circular = {}
  circular.self = circular

  const routes = [
    DIRECT_ROUTE,
    { kind: 'direct', reason: 'direct', toolCall: { name: 'read', arguments: circular } },
    { kind: 'direct', reason: 'direct', toolCall: { name: 'read', arguments: { empty: undefined, value: null } } },
    ...BRANCH_ROUTES.map(([, route]) => route),
  ]

  for (const route of routes) {
    assertClean(buildChunks(route), 'quet de quy')
  }
})

test('nhanh khong phai direct khong phat tool-call du route co toolCall', () => {
  const chunks = buildChunks({
    kind: 'passthrough',
    reason: 'passthrough',
    toolCall: { name: 'read', arguments: TOOL_ARGS },
  })

  assert.deepEqual(chunks, [{ type: 'finish', reason: { kind: 'tool-calls' } }])
})

// ------------------------------------------------ host DSH that (env-gated)

const coreDir = process.env.AIVORA_DSH_CORE
const skipHost = coreDir ? false : 'thieu bien moi truong AIVORA_DSH_CORE'

/** Import dong implementation that; khong hard-code duong dan may. */
async function loadLlm() {
  const url = pathToFileURL(join(coreDir, 'dsh-llm', 'lib', 'index.js')).href
  return import(url)
}

/** Dua tung chunk qua dung hai bo ma host dung: accumulator roi assembler. */
function feedHost(llm, chunks) {
  const accumulator = new llm.AssistantStreamAccumulator()
  const assembler = new llm.BlockAssembler()
  let time = 1000

  for (const chunk of chunks) {
    const timed = accumulator.push({ time, chunk })
    time += 1
    assembler.push(timed.chunk)
  }

  return assembler
}

test('host that: chunk direct qua AssistantStreamAccumulator + BlockAssembler khong nem', { skip: skipHost }, async () => {
  const llm = await loadLlm()
  assert.equal(typeof llm.AssistantStreamAccumulator, 'function')
  assert.equal(typeof llm.BlockAssembler, 'function')

  const assembler = feedHost(llm, buildChunks(DIRECT_ROUTE))
  const blocks = assembler.blocks()

  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].type, 'tool-call')
  assert.equal(blocks[0].name, 'read')
  assert.equal(blocks[0].arguments, JSON.stringify(TOOL_ARGS))
  assert.deepEqual(assembler.finish, { kind: 'tool-calls' })

  const message = assembler.message({ provider: 'aivora', model: 'cerebellum' })
  assert.equal(message.role, 'assistant')
  assert.equal(message.content.length, 1)
  assert.equal(message.content[0].type, 'tool-call')
})

test('host that: moi nhanh, ke ca route rac, khong lam accumulator nem', { skip: skipHost }, async () => {
  const llm = await loadLlm()

  for (const [label, route] of BRANCH_ROUTES) {
    assert.doesNotThrow(() => feedHost(llm, buildChunks(route)), `${label}: khong duoc nem`)
  }
})
