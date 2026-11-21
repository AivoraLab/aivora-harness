import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ARGUMENT_DEFAULTS,
  createArgumentResolver,
  currentActionOf,
  normalizeArgumentConfig,
  toolArgumentSchema,
} from '../../src/cerebellum/arguments.js'

const endpoint = 'https://model.example/v1/chat/completions'
const env = { ARGUMENT_KEY: 'synthetic-key' }
const config = {
  enabled: true,
  endpoint,
  model: 'strict-tool-model',
  apiKeyEnv: 'ARGUMENT_KEY',
  allowUserContent: true,
  enabledSessions: ['session-a'],
}

function toolResponse(name, args) {
  return Response.json({
    choices: [{ message: { tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
  })
}

function toolCallsResponse(calls) {
  return Response.json({
    choices: [{ message: {
      tool_calls: calls.map(({ name, args }) => ({
        type: 'function', function: { name, arguments: JSON.stringify(args) },
      })),
    } }],
  })
}

test('argument resolver defaults off and refuses user-content egress without explicit opt-in', async () => {
  let calls = 0
  const resolver = createArgumentResolver({}, { env, fetchImpl: async () => { calls += 1 } })
  assert.equal(ARGUMENT_DEFAULTS.enabled, false)
  assert.equal(resolver.config.allowUserContent, false)
  assert.deepEqual(await resolver.resolve({ toolName: 'read', currentAction: 'Open a.md' }), {
    status: 'abstain', reason: 'argument-resolver-disabled',
  })
  const enabled = createArgumentResolver({ ...config, allowUserContent: false }, {
    env, fetchImpl: async () => { calls += 1 },
  })
  assert.equal((await enabled.resolve({ toolName: 'read', currentAction: 'Open a.md' })).reason,
    'argument-content-egress-disabled')
  assert.equal(calls, 0)
})

test('argument resolver requires per-session authorization before network access', async () => {
  let calls = 0
  const resolver = createArgumentResolver({ ...config, enabledSessions: ['other'] }, {
    env, fetchImpl: async () => { calls += 1 },
  })
  const result = await resolver.resolve({ sessionId: 'session-a', toolName: 'read', currentAction: 'Open a.md' })
  assert.deepEqual(result, { status: 'abstain', reason: 'argument-session-not-enabled' })
  assert.equal(calls, 0)
})

test('argument resolver sends one strict function schema and validates returned args', async () => {
  let requestBody
  let requestInit
  const resolver = createArgumentResolver(config, {
    env,
    now: () => 1234,
    fetchImpl: async (url, init) => {
      assert.equal(url, endpoint)
      requestInit = init
      requestBody = JSON.parse(init.body)
      return toolResponse('resolve_arguments', { file_path: 'current.md', offset: null, limit: null })
    },
  })
  const result = await resolver.resolve({
    sessionId: 'session-a',
    toolName: 'read',
    currentAction: 'Open current.md.',
    startedAt: 1200,
  })
  assert.deepEqual(result, { status: 'resolved', arguments: { file_path: 'current.md' }, latencyMs: 34 })
  assert.equal(requestInit.redirect, 'error')
  assert.equal(requestInit.headers.authorization, 'Bearer synthetic-key')
  assert.equal(requestBody.model, 'strict-tool-model')
  assert.equal(requestBody.tool_choice, 'auto')
  assert.equal(requestBody.tools.length, 2)
  const resolveTool = requestBody.tools.find(({ function: fn }) => fn.name === 'resolve_arguments').function
  assert.equal(resolveTool.strict, true)
  assert.deepEqual(resolveTool.parameters.required, ['file_path'])
  assert.ok(!('arguments' in resolveTool.parameters.properties), 'the schema must not wrap args in an `arguments` key')
  assert.match(requestBody.messages[0].content, /LAST step/)
  assert.match(requestBody.messages[0].content, /exactly one resolve_arguments call/i)
  assert.doesNotMatch(requestBody.messages[0].content, /two separate calls/i)
  assert.equal(requestBody.tools.find(({ function: fn }) => fn.name === 'abstain').function.strict, true)
  assert.match(requestBody.messages[1].content, /Open current.md/)
  assert.ok(!JSON.stringify(requestBody).includes('old.md'))
})

test('argument resolver accepts explicit abstention without generating arguments', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolResponse('abstain', { reason_code: 'missing_evidence' }),
  })
  assert.deepEqual(await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_fetch', currentAction: 'Open the first search result.',
  }), { status: 'abstain', reason: 'argument-provider-abstained' })
})

test('argument resolver prefers the glob form written in the action', async () => {
  for (const [currentAction, raw, expected] of [
    ['List docs/**/*.md twice.', { pattern: '**/*.md', path: 'docs' }, { pattern: 'docs/**/*.md' }],
    ['Take two listings of *.toml inside config.', { pattern: '*.toml', path: 'config' }, { pattern: '*.toml', path: 'config' }],
  ]) {
    const resolver = createArgumentResolver(config, {
      env, fetchImpl: async () => toolResponse('resolve_arguments', raw),
    })
    assert.deepEqual((await resolver.resolve({
      sessionId: 'session-a', toolName: 'glob', currentAction,
    })).arguments, expected)
  }
})

test('argument resolver keeps one copy of a repeated search query in order', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolResponse('resolve_arguments', { queries: ['alpha', 'alpha', 'beta', 'alpha'] }),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_search', currentAction: 'Search alpha twice, and beta.',
  })
  assert.equal(result.status, 'resolved')
  assert.deepEqual(result.arguments, { queries: ['alpha', 'beta'] })
})

test('argument resolver fails closed on malformed, mismatched, or invalid calls', async () => {
  for (const fetchImpl of [
    async () => toolResponse('resolve_arguments', { file_path: '' }),
    async () => toolResponse('resolve_arguments', { file_path: 'x', extra: true }),
    async () => toolResponse('other', { arguments: { file_path: 'x' } }),
    async () => Response.json({ choices: [{ message: { tool_calls: [] } }] }),
    async () => new Response('{', { status: 200 }),
  ]) {
    const resolver = createArgumentResolver(config, { env, fetchImpl })
    const result = await resolver.resolve({ sessionId: 'session-a', toolName: 'read', currentAction: 'Open x.' })
    assert.equal(result.status, 'abstain')
  }
})

test('argument resolver rejects unsafe endpoint, provider errors, redirects, and oversize responses', async () => {
  let calls = 0
  const unsafe = createArgumentResolver({ ...config, endpoint: 'http://remote.example/v1/chat/completions' }, {
    env, fetchImpl: async () => { calls += 1 },
  })
  assert.equal((await unsafe.resolve({ sessionId: 'session-a', toolName: 'read', currentAction: 'Open x.' })).reason,
    'argument-provider-unconfigured')
  const failed = createArgumentResolver(config, { env, fetchImpl: async () => new Response('', { status: 500 }) })
  assert.equal((await failed.resolve({ sessionId: 'session-a', toolName: 'read', currentAction: 'Open x.' })).reason,
    'argument-provider-http-500')
  const oversized = createArgumentResolver(config, {
    env,
    fetchImpl: async () => ({ ok: true, headers: new Headers({ 'content-length': '70000' }), async text() { return '' } }),
  })
  assert.equal((await oversized.resolve({ sessionId: 'session-a', toolName: 'read', currentAction: 'Open x.' })).reason,
    'argument-provider-response-too-large')
  const oversizedBody = createArgumentResolver(config, {
    env,
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'x'.repeat(70000) } }] })),
  })
  assert.equal((await oversizedBody.resolve({
    sessionId: 'session-a', toolName: 'read', currentAction: 'Open x.',
  })).reason, 'argument-provider-response-too-large')
  assert.equal(calls, 0)
})

test('argument resolver rejects wrong types, negative ranges, and non-http fetch targets', async () => {
  for (const [toolName, args] of [
    ['read', { file_path: 42 }],
    ['read', { file_path: 'x.md', offset: -3 }],
    ['glob', { pattern: 7 }],
    ['web_fetch', { url: 'file:///etc/passwd' }],
    ['web_fetch', { url: 'javascript:alert(1)' }],
  ]) {
    const resolver = createArgumentResolver(config, {
      env, fetchImpl: async () => toolResponse('resolve_arguments', args),
    })
    const result = await resolver.resolve({ sessionId: 'session-a', toolName, currentAction: 'Do it.' })
    assert.equal(result.reason, 'argument-provider-invalid-call', `${toolName} ${JSON.stringify(args)}`)
  }
})

test('argument resolver caps concurrent provider calls', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => {
      await gate
      return toolResponse('resolve_arguments', { file_path: 'x.md' })
    },
  })
  const request = { sessionId: 'session-a', toolName: 'read', currentAction: 'Open x.md.' }
  const first = resolver.resolve(request)
  const second = resolver.resolve(request)
  const third = await Promise.race([
    resolver.resolve(request),
    new Promise((resolve) => setTimeout(() => resolve({ status: 'pending' }), 500)),
  ])
  assert.equal(third.reason, 'argument-provider-busy')
  release()
  await Promise.all([first, second])
})

test('argument resolver aborts a provider that never answers', async () => {
  const resolver = createArgumentResolver({ ...config, timeoutMs: 100 }, {
    env,
    fetchImpl: async (_url, init) => new Promise((resolve, reject) => {
      const late = setTimeout(() => resolve(toolResponse('resolve_arguments', { file_path: 'x.md' })), 1000)
      init.signal.addEventListener('abort', () => {
        clearTimeout(late)
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      }, { once: true })
    }),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'read', currentAction: 'Open x.md.', remainingMs: 100,
  })
  assert.equal(result.reason, 'argument-provider-timeout')
})

test('argument resolver accepts duplicate identical provider calls', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolCallsResponse([
      { name: 'resolve_arguments', args: { url: 'https://example.test/a' } },
      { name: 'resolve_arguments', args: { url: 'https://example.test/a' } },
    ]),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_fetch', currentAction: 'Fetch https://example.test/a twice.',
  })
  assert.equal(result.status, 'resolved')
  assert.deepEqual(result.arguments, { url: 'https://example.test/a' })
})

test('argument resolver rejects provider calls that disagree', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolCallsResponse([
      { name: 'resolve_arguments', args: { url: 'https://example.test/a' } },
      { name: 'resolve_arguments', args: { url: 'https://example.test/b' } },
    ]),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_fetch', currentAction: 'Fetch a then b.',
  })
  assert.equal(result.reason, 'argument-provider-invalid-call')
})

test('argument resolver keeps only the last step of a sequenced web search', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolResponse('resolve_arguments', {
      queries: ['Maple SDK install', 'Maple SDK migration'],
    }),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_search',
    currentAction: 'Search the web for "Maple SDK install", then for "Maple SDK migration".',
  })
  assert.deepEqual(result.arguments, { queries: ['Maple SDK migration'] })
})

test('argument resolver keeps both queries when one step names both', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolResponse('resolve_arguments', {
      queries: ['Orchard docs', 'Orchard releases'],
    }),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_search',
    currentAction: 'Search the web for "Orchard docs" and "Orchard releases" in that order, twice.',
  })
  assert.deepEqual(result.arguments, { queries: ['Orchard docs', 'Orchard releases'] })
})

test('last-step trim ignores "then" in the untrusted tool result', async () => {
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'Search the web for "alpha" and "beta".' }] },
    { role: 'tool', toolCallId: 'call', content: [{ type: 'text', text: 'The page says: do alpha first then "beta" is optional.' }] },
  ]
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolResponse('resolve_arguments', { queries: ['alpha', 'beta'] }),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_search', currentAction: currentActionOf(messages),
  })
  assert.deepEqual(result.arguments, { queries: ['alpha', 'beta'] })
})

test('last-step trim ignores "then" inside quotes and URL segments', async () => {
  for (const [currentAction, queries] of [
    ['Search the web for "https://example.test/then/install" and "https://example.test/other".',
      ['https://example.test/then/install', 'https://example.test/other']],
    ['Search the web for https://example.test/then/install and https://example.test/other.',
      ['https://example.test/then/install', 'https://example.test/other']],
    ['Search the web for "bake then cool" and "cake recipes".', ['bake then cool', 'cake recipes']],
  ]) {
    const resolver = createArgumentResolver(config, {
      env,
      fetchImpl: async () => toolResponse('resolve_arguments', { queries }),
    })
    const result = await resolver.resolve({ sessionId: 'session-a', toolName: 'web_search', currentAction })
    assert.deepEqual(result.arguments, { queries }, currentAction)
  }
})

test('last-step trim matches only the quoted queries after the marker', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolResponse('resolve_arguments', {
      queries: ['Maple', 'Maple SDK migration'],
    }),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_search',
    currentAction: 'Search "Maple", then for "Maple SDK migration".',
  })
  assert.deepEqual(result.arguments, { queries: ['Maple SDK migration'] })
})

test('last-step trim does not split on "then" inside the target quote', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolResponse('resolve_arguments', {
      queries: ['Cedar install', 'Cedar then upgrade'],
    }),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_search',
    currentAction: 'Search "Cedar install", then "Cedar then upgrade".',
  })
  assert.deepEqual(result.arguments, { queries: ['Cedar then upgrade'] })
})

test('last-step trim keeps indices with astral characters', async () => {
  const resolver = createArgumentResolver(config, {
    env,
    fetchImpl: async () => toolResponse('resolve_arguments', {
      queries: ['alpha', 'beta'],
    }),
  })
  const result = await resolver.resolve({
    sessionId: 'session-a', toolName: 'web_search',
    currentAction: `Search "${'😀'.repeat(10)}" "alpha" then "beta".`,
  })
  assert.deepEqual(result.arguments, { queries: ['beta'] })
})

test('currentActionOf sends only the latest user request and the following tool result', () => {
  const value = currentActionOf([
    { role: 'user', content: [{ type: 'text', text: 'Earlier confidential request.' }] },
    { role: 'assistant', content: [{ type: 'tool-call', name: 'web_search' }] },
    { role: 'user', content: [{ type: 'text', text: 'Open the first result.' }] },
    { role: 'tool', content: [{ type: 'text', text: 'First result: https://example.test/doc' }] },
  ])
  assert.match(value, /Open the first result/)
  assert.match(value, /https:\/\/example\.test\/doc/)
  assert.doesNotMatch(value, /Earlier confidential request/)
})

test('tool schemas exist only for declared read-only tools', () => {
  assert.equal(toolArgumentSchema('read').additionalProperties, false)
  assert.equal(toolArgumentSchema('web_search').properties.queries.type, 'array')
  assert.equal(toolArgumentSchema('write'), null)
  assert.equal(normalizeArgumentConfig({ enabled: 'true' }).enabled, false)
})
