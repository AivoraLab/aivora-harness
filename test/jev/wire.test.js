/** Test cho wire.js: POST tới System One với fetchImpl giả. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { postDecision, WireError } from '../../src/jev/wire.js'

const base = {
  endpoint: 'https://api.example.test/v1',
  apiKey: 'k-123',
  model: 'jev-latest',
  state: { goal: 'x' },
  questions: { op: { criteria: ['read'] } },
}

function okResponse(body) {
  return {
    ok: true,
    status: 200,
    async text() { return JSON.stringify(body) },
  }
}

test('gửi đúng URL, method, header, body', async () => {
  let captured
  const fetchImpl = async (url, init) => {
    captured = { url, init }
    return okResponse({ answers: {}, usage: { input_tokens: 1 } })
  }
  await postDecision({ ...base, fetchImpl })

  assert.equal(captured.url, 'https://api.example.test/v1/systemone')
  assert.equal(captured.init.method, 'POST')
  assert.equal(captured.init.headers.authorization, 'Bearer k-123')
  assert.equal(captured.init.headers['content-type'], 'application/json')

  const body = JSON.parse(captured.init.body)
  assert.equal(body.model, 'jev-latest')
  assert.deepEqual(body.state, { goal: 'x' })
})

test('endpoint có dấu / cuối vẫn không tạo //', async () => {
  let url
  await postDecision({
    ...base,
    endpoint: 'https://api.example.test/v1///',
    fetchImpl: async (u) => { url = u; return okResponse({}) },
  })
  assert.equal(url, 'https://api.example.test/v1/systemone')
})

test('200 trả JSON đã parse', async () => {
  const result = await postDecision({
    ...base,
    fetchImpl: async () => okResponse({ answers: { a: 1 } }),
  })
  assert.deepEqual(result, { answers: { a: 1 } })
})

test('HTTP lỗi ném WireError mã HTTP', async () => {
  await assert.rejects(
    postDecision({
      ...base,
      fetchImpl: async () => ({ ok: false, status: 401, async text() { return 'unauthorized' } }),
    }),
    (error) => {
      assert.ok(error instanceof WireError)
      assert.equal(error.code, 'HTTP')
      assert.match(error.message, /401/)
      return true
    },
  )
})

test('response không phải JSON ném TRANSPORT', async () => {
  await assert.rejects(
    postDecision({
      ...base,
      fetchImpl: async () => ({ ok: true, status: 200, async text() { return '<html>' } }),
    }),
    (error) => error.code === 'TRANSPORT',
  )
})

test('fetch ném lỗi mạng thì thành TRANSPORT', async () => {
  await assert.rejects(
    postDecision({ ...base, fetchImpl: async () => { throw new Error('ECONNRESET') } }),
    (error) => error.code === 'TRANSPORT' && /ECONNRESET/.test(error.message),
  )
})

test('quá deadline thì abort và ném TIMEOUT', async () => {
  const fetchImpl = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      })
    })
  await assert.rejects(
    postDecision({ ...base, fetchImpl, timeoutMs: 20 }),
    (error) => error.code === 'TIMEOUT',
  )
})

test('AbortSignal bên ngoài cũng huỷ được', async () => {
  const controller = new AbortController()
  const fetchImpl = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      })
    })
  const pending = postDecision({ ...base, fetchImpl, signal: controller.signal, timeoutMs: 5000 })
  controller.abort()
  await assert.rejects(pending, (error) => error.code === 'TIMEOUT' || error.code === 'TRANSPORT')
})

test('không có fetch thì ném TRANSPORT ngay', async () => {
  await assert.rejects(
    postDecision({ ...base, fetchImpl: undefined }),
    (error) => error.code === 'TRANSPORT' && /fetch/.test(error.message),
  )
})
