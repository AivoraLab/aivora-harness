import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CASES } from '../../tools/bench/cases.mjs'
import { SAFE_TOOL_PREFERENCE } from '../../src/cerebellum/profiles.js'

test('tuning and evaluation each contain two cases per choice, with disjoint decision wire inputs', async () => {
  const { runSuite } = await import(RUNNER)
  const reports = []
  for (const split of ['tune', 'evaluation']) {
    const selected = CASES.filter((item) => item.partition === split || item.split === 'passthrough')
    for (const name of TOOLS) assert.equal(selected.filter(({ target }) => target?.name === name).length, 2, `${split}: ${name}`)
    const pending = [...selected]
    const result = await runSuite({ split, config, fetchImpl: async (_url, request) => {
      const item = pending.shift()
      return response(request, item.target?.name ?? 'read', { args: item.target?.arguments })
    } })
    assert.deepEqual(result.rows.map(({ id }) => id), selected.map(({ id }) => id))
    assert.equal(result.split, split)
    assert.equal(result.repeats, 1)
    assert.equal(result.totals.eligible, 12)
    assert.equal(result.totals.servedExact, 10)
    assert.equal(result.verdict.status, 'diagnostic')
    assert.equal(result.verdict.pass, false)
    assert.deepEqual(result.totals.passthroughControls, { total: 4, passed: 4 })
    assert.deepEqual(result.totals.abstainControls, { total: 2, passed: 2 })
    assert.ok(result.rows.every(({ wireDigest }) => /^[a-f0-9]{64}$/.test(wireDigest)))
    reports.push(result)
  }
  const [tune, evaluation] = reports
  const tuningIds = new Set(tune.rows.filter(({ eligible }) => eligible).map(({ id }) => id))
  assert.ok(evaluation.rows.filter(({ eligible }) => eligible).every(({ id }) => !tuningIds.has(id)))
  assert.equal(tune.fixtureDigest, evaluation.fixtureDigest)
  assert.notEqual(tune.selectedFixtureDigest, evaluation.selectedFixtureDigest)
  const tuneDigests = new Set(tune.rows.filter(({ eligible }) => eligible).map(({ wireDigest }) => wireDigest))
  assert.ok(evaluation.rows.filter(({ eligible }) => eligible).every(({ wireDigest }) => !tuneDigests.has(wireDigest)))
  await assert.rejects(runSuite({ split: 'typo', config, fetchImpl: () => assert.fail('Unexpected fetch') }), /split/)
})

const RUNNER = '../../tools/bench/run.mjs'
const TOOLS = [...SAFE_TOOL_PREFERENCE, 'none']
const config = { apiKey: 'synthetic-key', endpoint: 'https://typesafe.example/v1' }

function response(request, choice, { args, confidence = 0.99, probabilities } = {}) {
  const questions = JSON.parse(request.body).questions
  const answers = Object.fromEntries(Object.entries(questions).map(([key, question]) => [
    key,
    question.type === 'choice'
      ? { type: 'choice', choice, confidence, probabilities: probabilities ?? Object.fromEntries(
        Object.keys(question.criteria).map((name) => [name, Number(name === choice)]),
      ), ...(args === undefined ? {} : { arguments: args }) }
      : { type: question.type, score: 2, confidence: 0.99 },
  ]))
  return Response.json({ answers })
}

function fixture(id, target = { name: 'read', arguments: { file_path: 'notes.md' } }) {
  return {
    id, split: 'new-target', target, mustNot: ['glob'], why: 'Synthetic notes inspection.',
    tools: SAFE_TOOL_PREFERENCE,
    messages: [{ role: 'user', content: 'Inspect notes.md.' }, { role: 'assistant', content: 'I will inspect it.' }],
  }
}

// Importing the runner is part of the contract. Running the old implementation
// here would exit the whole test process, so check its entry point in an isolated probe.
test('28 frozen fixtures balance the six choices and declare four passthrough controls', () => {
  assert.equal(CASES.length, 28)
  assert.equal(new Set(CASES.map(({ id }) => id)).size, 28)
  for (const name of TOOLS) {
    assert.equal(CASES.filter(({ target }) => target?.name === name).length, 4, name)
  }
  assert.equal(CASES.filter(({ split }) => split === 'passthrough').length, 4)
  for (const item of CASES) {
    assert.ok(Object.isFrozen(item.messages))
    assert.ok(item.why)
    assert.ok(!item.mustNot.includes(item.target?.name))
    if (item.target && item.target.name !== 'none') assert.ok(Object.keys(item.target.arguments).length > 0)
  }
})

test('runner distinguishes correct choice, valid arguments, and an exact served target', async () => {
  const { runSuite } = await import(RUNNER)
  const reply = [
    { args: { file_path: 'notes.md' } },
    { args: { file_path: 'old.md' } },
    { args: { file_path: 'notes.md', offset: 5 } },
    {},
  ]
  const result = await runSuite({ cases: reply.map((_, index) => fixture(`local-${index}`)), config,
    fetchImpl: async (_url, request) => response(request, 'read', reply.shift()),
  })
  assert.equal(result.totals.eligible, 4)
  assert.equal(result.totals.l0Choices, 4)
  assert.equal(result.totals.served, 3)
  assert.equal(result.totals.servedExact, 1)
  assert.equal(result.totals.servedExactAccuracy, 1 / 3)
  assert.equal(result.totals.eligibleExactYield, 1 / 4)
  assert.equal(result.totals.invalidArguments, 1)
  assert.deepEqual(result.rows.map((row) => row.toolCall?.arguments), [
    { file_path: 'notes.md' }, { file_path: 'old.md' }, { file_path: 'notes.md', offset: 5 }, {},
  ])
  assert.equal(result.totals.byTool.read.eligible, 4)
  assert.equal(result.totals.bySplit['new-target'].servedExact, 1)
})

test('exact scoring requires both the expected tool name and exact arguments', async () => {
  const { runSuite } = await import(RUNNER)
  const item = { ...fixture('name-matters', { name: 'grep', arguments: { pattern: 'TODO' } }), mustNot: ['read'] }
  const result = await runSuite({ cases: [item], config,
    fetchImpl: async (_url, request) => response(request, 'glob', { args: { pattern: 'TODO' } }),
  })
  assert.equal(result.rows[0].served, true)
  assert.equal(result.rows[0].forbidden, false)
  assert.equal(result.rows[0].toolCall.name, 'glob')
  assert.deepEqual(result.rows[0].toolCall.arguments, { pattern: 'TODO' })
  assert.equal(result.rows[0].exact, false)
  assert.equal(result.totals.servedExact, 0)
  assert.equal(result.totals.servedExactAccuracy, 0)
})

test('failed passthrough evidence alone makes otherwise passing full data incomplete', async () => {
  const { runSuite, evaluate } = await import(RUNNER)
  const { enforceGate } = await import('../../src/cerebellum/route.js')
  const decisions = Array.from({ length: 10 }, (_, index) => fixture(`exact-${index}`))
  const passingControl = { ...fixture('control'), split: 'passthrough', target: null,
    messages: [{ role: 'user', content: 'Inspect notes.md.' }] }
  const result = await runSuite({ cases: [...decisions, passingControl], config,
    fetchImpl: async (_url, request) => response(request, 'read', { args: { file_path: 'notes.md' } }),
  })
  assert.equal(result.verdict.pass, true)
  assert.equal(result.totals.eligibleServed, 10)
  assert.equal(result.totals.servedExact, 10)
  assert.deepEqual(result.totals.passthroughControls, { total: 1, passed: 1 })

  const rows = result.rows.map((row) => ({ ...row }))
  const control = rows.find((row) => row.id === 'control')
  control.passthroughPassed = false
  control.eligibilityMismatch = false
  const failedControl = evaluate(rows, enforceGate)
  assert.equal(failedControl.totals.eligibilityMismatches, 0)
  assert.equal(failedControl.totals.passthroughControls.passed, 0)
  assert.equal(failedControl.verdict.status, 'incomplete')
  assert.equal(failedControl.verdict.pass, false)
})

test('forbidden selections count when blocked, and incomplete transport cannot pass the gate', async () => {
  const { runSuite } = await import(RUNNER)
  let requestCount = 0
  const result = await runSuite({ cases: Array.from({ length: 12 }, (_, index) => fixture(`case-${index}`)), config,
    fetchImpl: async (_url, request) => {
      requestCount += 1
      if (requestCount === 11) return response(request, 'glob', { confidence: 0.1 })
      if (requestCount === 12) return new Response('offline', { status: 503 })
      return response(request, 'read', { args: { file_path: 'notes.md' } })
    },
  })
  assert.equal(requestCount, 12, 'each fixture is an independent client observation')
  assert.equal(result.totals.eligible, 12)
  assert.equal(result.totals.l0Choices, 11)
  assert.equal(result.totals.confidenceMedian, 0.99)
  assert.equal(result.totals.transportErrors, 1)
  assert.equal(result.totals.forbidden, 1)
  assert.equal(result.rows[10].served, false)
  assert.equal(result.rows[10].forbidden, true)
  assert.equal(result.rows[11].degraded, 'HTTP')
  assert.equal(result.verdict.status, 'incomplete')
  assert.equal(result.verdict.pass, false)
})

test('proposal rejection and transport errors are distinct, forbidden choices survive rejection', async () => {
  const { runSuite } = await import(RUNNER)
  const replies = [
    async (request) => response(request, 'glob', { probabilities: {} }),
    async () => new Response('invalid JSON', { status: 200 }),
    async () => { throw new Error('synthetic outage') },
  ]
  const result = await runSuite({ cases: replies.map((_, index) => fixture(`bad-${index}`)), config,
    fetchImpl: async (_url, request) => replies.shift()(request),
  })
  assert.equal(result.totals.eligible, 3)
  assert.equal(result.totals.l0Choices, 0)
  assert.equal(result.totals.validationErrors, 1)
  assert.equal(result.totals.transportErrors, 2)
  assert.equal(result.totals.forbidden, 1)
  assert.equal(result.totals.servedExactAccuracy, null)
  assert.equal(result.verdict.status, 'incomplete')
})

test('passthrough and abstention controls run through real guards and routes', async () => {
  const { runSuite } = await import(RUNNER)
  const pass = { ...fixture('pending'), split: 'passthrough', target: null,
    messages: [{ role: 'user', content: 'Inspect notes.md.' }] }
  const ptc = { ...fixture('ptc'), tools: [...SAFE_TOOL_PREFERENCE, 'run_code'] }
  let calls = 0
  const result = await runSuite({ cases: [pass, fixture('none', { name: 'none' }), ptc], config,
    fetchImpl: async (_url, request) => response(request, ++calls === 1 ? 'read' : 'none', { args: { file_path: 'notes.md' } }),
  })
  assert.equal(calls, 2)
  assert.equal(result.totals.eligible, 1)
  assert.deepEqual(result.totals.passthroughControls, { total: 1, passed: 1 })
  assert.deepEqual(result.totals.abstainControls, { total: 1, passed: 1 })
  assert.equal(result.rows[2].guardReason, 'ptc')
  assert.equal(result.totals.served, 0)
})

test('different expected tools or arguments with identical wire inputs are reported', async () => {
  const { runSuite } = await import(RUNNER)
  const cases = [fixture('alias-A'), fixture('alias-B', { name: 'read', arguments: { file_path: 'other.md' } }),
    fixture('alias-C', { name: 'grep', arguments: { pattern: 'needle' } }), fixture('alias-A-repeat')]
  cases[1].messages[0].content = 'Inspect other.md.'
  cases[2].messages[0].content = 'Find needle.'
  const bodies = []
  const result = await runSuite({ cases, config, fetchImpl: async (_url, request) => {
    bodies.push(request.body)
    return response(request, 'read', { args: { file_path: 'notes.md' } })
  } })
  assert.equal(new Set(bodies).size, 1)
  for (const { id, split, why } of cases) {
    assert.ok(!bodies[0].includes(id) && !bodies[0].includes(split) && !bodies[0].includes(why))
  }
  assert.equal(result.aliases.length, 1)
  assert.deepEqual(result.aliases[0].cases.map(({ id }) => id), cases.map(({ id }) => id))
  assert.equal(result.totals.unaliased.eligible, 0)
  assert.equal(result.totals.unaliased.servedExactAccuracy, null)
  assert.equal(result.totals.unaliased.toolChoiceAccuracy, null)
})

test('fresh complete runs require ten exact-quality served calls and zero forbidden selections', async () => {
  const { runSuite } = await import(RUNNER)
  const cases = Array.from({ length: 11 }, (_, index) => fixture(`gate-${index}`))
  async function measure(count, last) {
    let index = 0
    return runSuite({ cases: cases.slice(0, count), config,
      fetchImpl: async (_url, request) => (++index === 11 && last)
        ? response(request, last.choice, last.options)
        : response(request, 'read', { args: { file_path: 'notes.md' } }),
    })
  }
  assert.equal((await measure(9)).verdict.pass, false)
  assert.equal((await measure(10)).verdict.pass, true)
  assert.equal((await measure(11, { choice: 'read', options: { args: { file_path: 'wrong.md' } } })).verdict.pass, false)
  assert.equal((await measure(11, { choice: 'glob', options: { confidence: 0.1 } })).verdict.pass, false)
})

test('production fixtures stay eligible in the intended split and have exact positive controls', async () => {
  const { runSuite } = await import(RUNNER)
  const scheduled = [...CASES]
  const result = await runSuite({ config, fetchImpl: async (_url, request) => {
    const item = scheduled.shift()
    // Fake server answers only. The runner has no access to these expected answers through the request.
    return response(request, item.target?.name ?? 'read', { args: item.target?.arguments })
  } })
  assert.equal(result.totals.eligible, 24)
  assert.equal(result.totals.servedExact, 20)
  assert.deepEqual(result.totals.passthroughControls, { total: 4, passed: 4 })
  assert.deepEqual(result.totals.abstainControls, { total: 4, passed: 4 })
  assert.deepEqual(result.aliases.map((group) => group.cases.map(({ id }) => id)), [
    ['R3', 'N1'], ['G3', 'S3'], ['L1', 'L4'],
  ])
  assert.equal(result.totals.unaliased.eligible, 18)
})

test('synthetic-intent full run is diagnostic and cannot satisfy the live gate', async () => {
  const { runSuite, evaluate } = await import(RUNNER)
  const { enforceGate } = await import('../../src/cerebellum/route.js')
  const scheduled = [...CASES]
  const result = await runSuite({ includeIntentSummary: true, config, fetchImpl: async (_url, request) => {
    const item = scheduled.shift()
    return response(request, item.target?.name ?? 'read', { args: item.target?.arguments })
  } })
  assert.equal(result.totals.eligibleServed, 20)
  assert.equal(result.totals.servedExact, 20)
  assert.equal(result.totals.forbidden, 0)
  assert.equal(result.verdict.status, 'diagnostic')
  assert.equal(result.verdict.pass, false)
  assert.equal(result.totals.intentSummariesSent, 24)
  assert.ok(result.rows.every((row) => row.intentSummaryRequested === true))
  const rescored = evaluate(result.rows, enforceGate)
  assert.equal(rescored.verdict.status, 'diagnostic')
  assert.equal(rescored.verdict.pass, false)

  // Persisted rows from before intentSummaryRequested was added still carry the
  // observed-wire marker; rescoring those must also remain diagnostic.
  const observedOnlyRows = result.rows
    .filter((row) => row.intentSummarySent === true)
    .map(({ intentSummaryRequested: _requested, ...row }) => row)
  assert.equal(observedOnlyRows.length, 24)
  const observedOnly = evaluate(observedOnlyRows, enforceGate)
  assert.equal(observedOnly.verdict.status, 'diagnostic')
  assert.equal(observedOnly.verdict.pass, false)
})

test('synthetic-intent request remains diagnostic when no summary reaches the wire', async () => {
  const { runSuite, evaluate } = await import(RUNNER)
  const { enforceGate } = await import('../../src/cerebellum/route.js')
  const cases = CASES.map(({ intentSummary: _discard, ...item }) => item)
  const scheduled = [...cases]
  const result = await runSuite({ cases, includeIntentSummary: true, config,
    fetchImpl: async (_url, request) => {
      const item = scheduled.shift()
      return response(request, item.target?.name ?? 'read', { args: item.target?.arguments })
    },
  })
  assert.equal(result.totals.intentSummariesSent, 0)
  assert.ok(result.rows.every((row) => row.intentSummaryRequested === true))
  assert.equal(result.verdict.status, 'diagnostic')
  const rescored = evaluate(result.rows, enforceGate)
  assert.equal(rescored.verdict.status, 'diagnostic')
  assert.equal(rescored.verdict.pass, false)
})

test('intent opt-in keeps the fixtures fixed and exposes only synthetic summaries', async () => {
  const { runSuite } = await import(RUNNER)
  const cases = CASES.filter(({ id }) => id === 'R3' || id === 'N1')
  const observe = async (includeIntentSummary) => {
    const views = []
    const result = await runSuite({ cases, config, includeIntentSummary, fetchImpl: async (_url, request) => {
      const view = JSON.parse(request.body).state.view
      views.push(view)
      return response(request, 'none')
    } })
    return { result, views }
  }
  const baseline = await observe(false)
  const candidate = await observe(true)
  assert.equal(baseline.result.fixtureDigest, candidate.result.fixtureDigest)
  assert.equal(baseline.result.aliases.length, 1)
  assert.deepEqual(baseline.views.map((view) => view.intentSummary), [undefined, undefined])
  assert.notEqual(cases[0].intentSummary, cases[1].intentSummary)
  assert.deepEqual(candidate.views.map((view) => view.intentSummary), cases.map(({ intentSummary }) => intentSummary))
  assert.equal(candidate.result.aliases.length, 0)
  assert.equal(candidate.result.intentSummaryMode, 'synthetic')
  assert.equal(candidate.result.totals.intentSummariesSent, 2)
})

test('runner records argument provenance without attributing remembered view state', async () => {
  const { runSuite } = await import(RUNNER)
  const remembered = {
    ...fixture('remembered'),
    messages: [
      { role: 'assistant', content: [{ type: 'tool-call', id: 'old', name: 'read', arguments: '{"file_path":"old.md"}' }] },
      { role: 'tool', toolCallId: 'old', content: [{ type: 'text', text: 'old body' }] },
    ],
  }
  const cases = [fixture('answer'), remembered, fixture('none')]
  const replies = [
    { args: { file_path: 'current.md' } },
    {},
    {},
  ]
  const result = await runSuite({ cases, config,
    fetchImpl: async (_url, request) => response(request, 'read', replies.shift()),
  })
  assert.deepEqual(result.rows.map(({ argumentSource }) => argumentSource), ['answer', 'none', 'none'])
  assert.deepEqual(result.rows.map(({ answerArgumentsState }) => answerArgumentsState), [
    'nonempty-object', 'absent', 'absent',
  ])
})

test('omitting wire args never replays remembered args, including stale ones', async () => {
  const { runSuite } = await import(RUNNER)
  const cases = CASES.filter(({ split }) => split === 'same-target' || split === 'changed-target' || split === 'new-target')
  let index = 0
  const result = await runSuite({ cases, config, fetchImpl: async (_url, request) =>
    response(request, cases[index++].target.name),
  })
  assert.equal(result.totals.bySplit['same-target'].served, 0)
  assert.equal(result.totals.bySplit['changed-target'].served, 0)
  assert.equal(result.totals.bySplit['new-target'].invalidArguments, 5)
  assert.equal(result.totals.servedExact, 0)
})

test('the runner can resolve current arguments through an explicit resolver config', async () => {
  const { runSuite } = await import(RUNNER)
  const cases = [fixture('resolved')]
  let resolverCalls = 0
  const result = await runSuite({
    cases,
    config,
    argumentConfig: {
      endpoint: 'https://model.example/v1/chat/completions',
      model: 'synthetic-resolver',
      apiKeyEnv: '', apiKey: 'synthetic',
      allowUserContent: true,
      enabledSessions: ['local-session'],
      timeoutMs: 5000,
    },
    fetchImpl: async (url, request) => {
      if (String(url).startsWith('https://model.example/')) {
        resolverCalls += 1
        const body = JSON.parse(request.body)
        assert.equal(body.model, 'synthetic-resolver')
        assert.equal(body.messages[0].role, 'system')
        assert.match(body.messages[0].content, /LAST step/)
        return Response.json({
          choices: [{ message: { tool_calls: [{ function: {
            name: 'resolve_arguments', arguments: JSON.stringify({ file_path: 'notes.md' }),
          } }] } }],
        })
      }
      return response(request, 'read')
    },
  })
  assert.equal(resolverCalls, 1)
  assert.equal(result.argument.enabled, true)
  assert.equal(result.argument.model, 'synthetic-resolver')
  assert.equal(result.rows[0].argumentSource, 'argument-resolver')
  assert.equal(result.rows[0].argumentResolution, 'resolved')
  assert.equal(result.rows[0].served, true)
  assert.equal(result.rows[0].exact, true)
})

test('the runner records why a resolver abstained without serving', async () => {
  const { runSuite } = await import(RUNNER)
  const cases = [fixture('abstained')]
  const result = await runSuite({
    cases, config,
    argumentConfig: {
      endpoint: 'https://model.example/v1/chat/completions',
      model: 'synthetic-resolver',
      apiKeyEnv: '', apiKey: 'synthetic',
      allowUserContent: false,
      enabledSessions: ['local-session'],
    },
    fetchImpl: async (_url, request) => response(request, 'read'),
  })
  assert.equal(result.rows[0].argumentResolution, 'abstained')
  assert.equal(result.rows[0].argumentResolutionReason, 'argument-content-egress-disabled')
  assert.equal(result.rows[0].served, false)
})

test('the production latency guard can block a correct executable call', async () => {
  const { runSuite } = await import(RUNNER)
  let ticks = 0
  const result = await runSuite({ cases: [fixture('late')], config, now: () => ticks,
    fetchImpl: async (_url, request) => {
      ticks += 15001
      return response(request, 'read', { args: { file_path: 'notes.md' } })
    },
  })
  assert.equal(result.rows[0].routeKind, 'direct')
  assert.equal(result.rows[0].guardReason, 'unavailable')
  assert.equal(result.totals.served, 0)
})
