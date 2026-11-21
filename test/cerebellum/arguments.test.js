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
    sessionId: 'session-a', toolName: 'web_search', currentAction: 'Search alpha twice, then beta.',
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
  assert.equal(calls, 0)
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
