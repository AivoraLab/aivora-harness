/** Test cho service aivoraJev: apply, provide, va cac nhanh degraded. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, createJevClient, name } from '../../src/jev/index.js'
import { validateConfig } from '../../src/jev/schema.js'

function fakeCtx() {
  const log = []
  const provided = new Map()
  const handlers = new Map()
  const effects = []
  return {
    log,
    provided,
    handlers,
    effects,
    logger: {
      info: (m) => log.push({ level: 'info', m }),
      warn: (m) => log.push({ level: 'warn', m }),
    },
    provide(n, s) {
      provided.set(n, s)
    },
    on(event, fn) {
      handlers.set(event, fn)
    },
    // `ctx.effect(execute, label)`: chay `execute` ngay, thu disposer no tra ve.
    // Cordis lam dung nhu vay (fiber.effect), va day la duong duy nhat de don
    // dep khi go plugin — `ctx.on('dispose')` khong phai event co that.
    effect(execute, label) {
      const disposer = execute()
      effects.push({ label, disposer })
      return disposer
    },
  }
}

function configOf(overrides = {}) {
  return validateConfig({ telemetryEnabled: false, ...overrides }).config
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

test('name la aivora-jev', () => {
  assert.equal(name, 'aivora-jev')
})

test('apply dang ky dung ten service', () => {
  const ctx = fakeCtx()
  apply(ctx, {})
  assert.ok(ctx.provided.has('aivoraJev'), 'phai provide aivoraJev')
  const service = ctx.provided.get('aivoraJev')
  assert.equal(typeof service.decide, 'function')
  assert.equal(typeof service.ready, 'function')
  assert.equal(typeof service.dispose, 'function')
})

test('apply dang ky dispose bang ctx.effect, khong phai ctx.on', () => {
  const ctx = fakeCtx()
  apply(ctx, {})
  // `ctx.on('dispose', ...)` tung duoc dung o day va no KHONG BAO GIO chay:
  // `'dispose'` khong phai ten event cua cordis. Test cu chi kiem
  // `ctx.handlers.has('dispose')` nen no chung minh dung cai bug do.
  assert.equal(ctx.effects.length, 1, 'phai dang ky dung mot effect')
  assert.equal(typeof ctx.effects[0].disposer, 'function', 'effect phai tra ve disposer')
  assert.ok(!ctx.handlers.has('dispose'), 'khong duoc dang ky event dispose khong co that')
})

test('disposer cua effect goi service.dispose va khong nem', () => {
  const ctx = fakeCtx()
  apply(ctx, {})
  assert.doesNotThrow(() => ctx.effects[0].disposer())
})

test('apply voi config sai van chay (chi canh bao)', () => {
  const ctx = fakeCtx()
  assert.doesNotThrow(() => apply(ctx, { mode: 'rac', bogus: true }))
  assert.ok(ctx.log.some((l) => l.level === 'warn' && l.m.includes('bogus')))
})

test('apply voi config khong phai object van chay', () => {
  for (const bad of [undefined, null, 'x', 7, true]) {
    const ctx = fakeCtx()
    assert.doesNotThrow(() => apply(ctx, bad), `khong duoc nem voi ${String(bad)}`)
  }
})

// ─── cac nhanh degraded ──────────────────────────────────────────────────

test('mode=off thi khong goi mang', async () => {
  let called = false
  const client = createJevClient(configOf({ mode: 'off' }), {
    fetchImpl: async () => {
      called = true
      throw new Error('khong duoc goi')
    },
  })
  const result = await client.decide({ label: 't', state: {}, questions: {} })
  assert.equal(result.degraded, 'MODE_OFF')
  assert.equal(called, false)
})

test('khong co API key thi NO_CREDENTIAL', async () => {
  let called = false
  const client = createJevClient(configOf(), {
    fetchImpl: async () => {
      called = true
      throw new Error('khong duoc goi')
    },
  })
  const result = await client.decide({ label: 't', state: {}, questions: {} })
  assert.equal(result.degraded, 'NO_CREDENTIAL')
  assert.equal(called, false)
})

test('ready() phan anh trang thai key', () => {
  const without = createJevClient(configOf())
  assert.equal(without.ready().apiKey, false)

  const withKey = createJevClient(configOf({ apiKey: 'abc' }))
  assert.equal(withKey.ready().apiKey, true)
})

test('state qua lon thi STATE_TOO_LARGE', async () => {
  const client = createJevClient(
    configOf({ apiKey: 'k', stateBudgetTokens: 5 }),
    { fetchImpl: async () => { throw new Error('khong duoc goi') } },
  )
  const result = await client.decide({ label: 't', state: { big: 'x'.repeat(5000) }, questions: {} })
  assert.equal(result.degraded, 'STATE_TOO_LARGE')
})

test('cau hoi qua lon thi QUESTIONS_TOO_LARGE', async () => {
  const client = createJevClient(
    configOf({ apiKey: 'k', requestBudgetTokens: 2 }),
    { fetchImpl: async () => { throw new Error('khong duoc goi') } },
  )
  const result = await client.decide({
    label: 't',
    state: {},
    questions: { q: { type: 'score', instructions: 'danh gia', criteria: ['a'.repeat(500)] } },
  })
  assert.equal(result.degraded, 'QUESTIONS_TOO_LARGE')
})

test('thanh cong thi tra answers va cache lai', async () => {
  let calls = 0
  const client = createJevClient(configOf({ apiKey: 'k' }), {
    fetchImpl: async () => {
      calls += 1
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            answers: { op: { choice: 'read', confidence: 0.9, probabilities: { read: 0.9, write: 0.1 } } },
            usage: { input_tokens: 5, output_tokens: 1 },
          })
        },
      }
    },
  })
  const req = { label: 'cerebellum.step', state: { goal: 'g' }, questions: { op: { type: 'choice', instructions: 'chon mot lua chon', criteria: { read: 'read description', write: 'write description' } } } }

  const first = await client.decide(req)
  assert.equal(first.answers.op.choice, 'read')
  assert.equal(first.usage.inputTokens, 5)
  assert.equal(calls, 1)

  const second = await client.decide(req)
  assert.equal(second.cache, true, 'lan hai phai lay tu cache')
  assert.equal(calls, 1, 'khong duoc goi mang lan hai')
})

test('HTTP loi thi degraded co ma HTTP', async () => {
  const client = createJevClient(configOf({ apiKey: 'k' }), {
    fetchImpl: async () => ({ ok: false, status: 500, async text() { return 'boom' } }),
  })
  const result = await client.decide({ label: 't', state: {}, questions: {} })
  assert.equal(result.degraded, 'HTTP')
})

test('proposal sai hop dong thi INVALID_PROPOSAL', async () => {
  const client = createJevClient(configOf({ apiKey: 'k' }), {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async text() {
        // argmax la 'write' nhung choice la 'read' -> phai bi tu choi
        return JSON.stringify({
          answers: { op: { choice: 'read', confidence: 0.9, probabilities: { read: 0.1, write: 0.9 } } },
        })
      },
    }),
  })
  const result = await client.decide({
    label: 't',
    state: {},
    questions: { op: { type: 'choice', instructions: 'chon mot lua chon', criteria: { read: 'read description', write: 'write description' } } },
  })
  assert.equal(result.degraded, 'INVALID_PROPOSAL')
})

test('loi lap lai thi vao cooldown', async () => {
  let calls = 0
  const client = createJevClient(
    configOf({ apiKey: 'k', errorStreak: 2, errorCooldownMs: 60000 }),
    {
      fetchImpl: async () => {
        calls += 1
        throw new Error('mang hong')
      },
    },
  )
  const req = { label: 't', state: { i: Math.random() }, questions: {} }

  assert.equal((await client.decide(req)).degraded, 'TRANSPORT')
  assert.equal((await client.decide({ ...req, state: { i: 2 } })).degraded, 'TRANSPORT')
  const third = await client.decide({ ...req, state: { i: 3 } })
  assert.equal(third.degraded, 'COOLDOWN', 'lan thu ba phai bi cooldown')
  assert.equal(calls, 2, 'cooldown khong duoc goi mang')
})

test('telemetry ghi khi bat', async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'aivora-svc-'))
  try {
    const client = createJevClient(
      validateConfig({ apiKey: 'k', telemetryEnabled: true, telemetryDir: dir }).config,
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ answers: {}, usage: { input_tokens: 1 } })
          },
        }),
      },
    )
    await client.decide({ label: 't', state: {}, questions: {} })
    await flush()
    const lines = readFileSync(join(dir, 'telemetry.jsonl'), 'utf8').trim().split('\n')
    assert.equal(lines.length, 1)
    assert.equal(JSON.parse(lines[0]).label, 't')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ─── regression: 4 phat hien cua code review ─────────────────────────────

test('enabled=false thi KHONG cung cap service', () => {
  const ctx = fakeCtx()
  apply(ctx, { enabled: false })
  assert.equal(ctx.provided.has('aivoraJev'), false, 'khong duoc provide khi enabled=false')
  assert.equal(ctx.handlers.has('dispose'), false, 'khong duoc dang ky dispose')
  assert.ok(
    ctx.log.some((l) => l.level === 'info' && l.m.includes('enabled=false')),
    'phai log ly do khong mount',
  )
})

test('enabled=true (mac dinh) van cung cap service', () => {
  const ctx = fakeCtx()
  apply(ctx, {})
  assert.equal(ctx.provided.has('aivoraJev'), true)
})

test('cache hit van ghi mot dong telemetry', async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'aivora-cache-tel-'))
  try {
    let calls = 0
    const client = createJevClient(
      validateConfig({ apiKey: 'k', telemetryEnabled: true, telemetryDir: dir }).config,
      {
        fetchImpl: async () => {
          calls += 1
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({
                answers: { op: { choice: 'a', confidence: 0.9, probabilities: { a: 0.9, b: 0.1 } } },
                usage: { input_tokens: 3 },
              })
            },
          }
        },
      },
    )
    const req = { label: 'cerebellum.step', state: { g: 1 }, questions: { op: { type: 'choice', instructions: 'chon mot lua chon', criteria: { a: 'a description', b: 'b description' } } } }

    await client.decide(req)
    await client.decide(req)
    await flush()

    assert.equal(calls, 1, 'lan hai phai lay tu cache')
    const rows = readFileSync(join(dir, 'telemetry.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(rows.length, 2, 'moi lan goi phai co mot dong, ke ca cache hit')
    assert.equal(rows[1].outcome, 'CACHE_HIT')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('INVALID_PROPOSAL KHONG kich hoat cooldown', async () => {
  let calls = 0
  const client = createJevClient(
    validateConfig({ apiKey: 'k', errorStreak: 2, errorCooldownMs: 60000, telemetryEnabled: false }).config,
    {
      fetchImpl: async () => {
        calls += 1
        // argmax lech choice -> INVALID_PROPOSAL, khong phai loi mang
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              answers: { op: { choice: 'a', confidence: 0.9, probabilities: { a: 0.1, b: 0.9 } } },
            })
          },
        }
      },
    },
  )

  for (let i = 0; i < 3; i += 1) {
    const r = await client.decide({
      label: 't',
      state: { i },
      questions: { op: { type: 'choice', instructions: 'chon mot lua chon', criteria: { a: 'a description', b: 'b description' } } },
    })
    assert.equal(r.degraded, 'INVALID_PROPOSAL', `lan ${i + 1} phai la INVALID_PROPOSAL`)
  }
  assert.equal(calls, 3, 'ca ba lan deu phai goi mang: khong duoc vao cooldown')
})

test('loi mang that su VAN kich hoat cooldown', async () => {
  const client = createJevClient(
    validateConfig({ apiKey: 'k', errorStreak: 2, errorCooldownMs: 60000, telemetryEnabled: false }).config,
    { fetchImpl: async () => { throw new Error('mang hong') } },
  )
  await client.decide({ label: 't', state: { i: 1 }, questions: {} })
  await client.decide({ label: 't', state: { i: 2 }, questions: {} })
  const third = await client.decide({ label: 't', state: { i: 3 }, questions: {} })
  assert.equal(third.degraded, 'COOLDOWN')
})

// ─── vong 2: dong cac diem con lai cua review ────────────────────────────

test('cac nhanh ha cap deu ghi telemetry, tru MODE_OFF', async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'aivora-degraded-tel-'))
  try {
    const client = createJevClient(
      validateConfig({ apiKey: '', telemetryEnabled: true, telemetryDir: dir }).config,
      { fetchImpl: async () => { throw new Error('khong duoc goi') } },
    )

    // NO_CREDENTIAL
    const a = await client.decide({ label: 't', state: {}, questions: {} })
    assert.equal(a.degraded, 'NO_CREDENTIAL')
    await flush()

    // STATE_TOO_LARGE
    const small = createJevClient(
      validateConfig({ apiKey: 'k', stateBudgetTokens: 5, telemetryEnabled: true, telemetryDir: dir }).config,
      { fetchImpl: async () => { throw new Error('khong duoc goi') } },
    )
    const b = await small.decide({ label: 't2', state: { big: 'x'.repeat(5000) }, questions: {} })
    assert.equal(b.degraded, 'STATE_TOO_LARGE')
    await flush()

    // QUESTIONS_TOO_LARGE
    const tiny = createJevClient(
      validateConfig({ apiKey: 'k', requestBudgetTokens: 2, telemetryEnabled: true, telemetryDir: dir }).config,
      { fetchImpl: async () => { throw new Error('khong duoc goi') } },
    )
    const c = await tiny.decide({ label: 't3', state: {}, questions: { q: { type: 'score', instructions: 'danh gia', criteria: ['a'.repeat(500)] } } })
    assert.equal(c.degraded, 'QUESTIONS_TOO_LARGE')
    await flush()

    // MODE_OFF -> KHONG ghi
    const off = createJevClient(validateConfig({ mode: 'off', telemetryEnabled: true, telemetryDir: dir }).config)
    const d = await off.decide({ label: 't4', state: {}, questions: {} })
    assert.equal(d.degraded, 'MODE_OFF')
    await flush()

    const rows = readFileSync(join(dir, 'telemetry.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const outcomes = rows.map((r) => r.outcome)
    assert.deepEqual(outcomes, ['NO_CREDENTIAL', 'STATE_TOO_LARGE', 'QUESTIONS_TOO_LARGE'])
    assert.equal(outcomes.includes('MODE_OFF'), false, 'MODE_OFF khong duoc ghi telemetry')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cooldown KHONG chan cache hit', async () => {
  let calls = 0
  const client = createJevClient(
    validateConfig({ apiKey: 'k', errorStreak: 2, errorCooldownMs: 60000, telemetryEnabled: false }).config,
    {
      fetchImpl: async () => {
        calls += 1
        if (calls === 1) {
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({
                answers: { op: { choice: 'a', confidence: 0.9, probabilities: { a: 0.9, b: 0.1 } } },
                usage: { input_tokens: 1 },
              })
            },
          }
        }
        throw new Error('mang hong')
      },
    },
  )
  const cachedReq = { label: 'cached', state: { g: 1 }, questions: { op: { type: 'choice', instructions: 'chon mot lua chon', criteria: { a: 'a description', b: 'b description' } } } }

  const first = await client.decide(cachedReq)
  assert.equal(first.answers.op.choice, 'a')

  // Hai loi mang -> vao cooldown
  await client.decide({ label: 'x', state: { i: 2 }, questions: {} })
  await client.decide({ label: 'x', state: { i: 3 }, questions: {} })

  // Request da co trong cache van phai duoc tra loi, khong bi COOLDOWN chan
  const again = await client.decide(cachedReq)
  assert.equal(again.cache, true, 'cache hit phai duoc phuc vu trong cooldown')
  assert.equal(again.degraded, undefined)

  // Request moi thi van bi cooldown
  const fresh = await client.decide({ label: 'y', state: { i: 9 }, questions: {} })
  assert.equal(fresh.degraded, 'COOLDOWN')
})

test('digest la hash, khong chua state cua agent', async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'aivora-digest-'))
  try {
    const secret = 'TOP-SECRET-AGENT-STATE'
    const client = createJevClient(
      validateConfig({ apiKey: 'k', telemetryEnabled: true, telemetryDir: dir }).config,
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ answers: {}, usage: { input_tokens: 1 } })
          },
        }),
      },
    )
    await client.decide({ label: 't', state: { secret }, questions: {} })
    await flush()

    const raw = readFileSync(join(dir, 'telemetry.jsonl'), 'utf8')
    assert.equal(raw.includes(secret), false, 'state khong duoc xuat hien trong telemetry')
    const row = JSON.parse(raw.trim())
    assert.match(row.digest, /^[0-9a-f]{32}$/, 'digest phai la hash hex 32 ky tu')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
