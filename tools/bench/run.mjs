#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { realpathSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { CASES } from './cases.mjs'

const SOURCE_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SESSION_ID = 'local-session'
const TRANSPORT = new Set(['HTTP', 'TIMEOUT', 'TRANSPORT', 'COOLDOWN'])
const VALIDATION = new Set(['INVALID_PROPOSAL'])
const BEFORE_CHOICE = new Set(['passthrough', 'stop', 'delegate'])
const hash = (text) => createHash('sha256').update(text).digest('hex')

/** Keep userinfo out of reports and console output. */
function displayEndpoint(value) {
  try {
    const url = new URL(String(value))
    url.username = ''
    url.password = ''
    return url.href
  } catch {
    return '(invalid endpoint)'
  }
}

async function loadSource(sourceRoot) {
  const load = (path) => import(pathToFileURL(resolve(sourceRoot, path)).href)
  const [l0, schema, l1, view, profiles, compiler, route, guards, argumentsModule] = await Promise.all([
    load('src/jev/index.js'), load('src/jev/schema.js'), load('src/cerebellum/index.js'),
    load('src/cerebellum/view.js'), load('src/cerebellum/profiles.js'),
    load('src/cerebellum/compile.js'), load('src/cerebellum/route.js'), load('src/cerebellum/guards.js'),
    load('src/cerebellum/arguments.js'),
  ])
  return {
    createJevClient: l0.createJevClient,
    validateConfig: schema.validateConfig,
    guardDefaults: l1.DEFAULTS,
    buildView: view.buildView,
    toolSummary: profiles.toolSummary,
    compileQuestions: compiler.compileQuestions,
    routeDecision: route.routeDecision,
    argumentsValid: route.argumentsValid,
    enforceGate: route.enforceGate,
    internalErrorPrefix: route.INTERNAL_ERROR_PREFIX ?? 'INTERNAL_ERROR:',
    guardsPass: guards.guardsPass,
    currentActionOf: argumentsModule.currentActionOf,
    createArgumentResolver: argumentsModule.createArgumentResolver,
    toolArgumentSchema: argumentsModule.toolArgumentSchema,
    validateArgumentObject: argumentsModule.validateArgumentObject,
  }
}

function inspectResponse(text, observation) {
  try {
    const choice = JSON.parse(text)?.answers?.[0]?.choice
    observation.rawChoice = typeof choice === 'string' ? choice : null
  } catch {
    // The real client's wire layer owns the transport/JSON error classification.
  }
}

function observeFetch(fetchImpl, observation) {
  return async (url, request) => {
    observation.wireDigest = hash(request.body)
    const body = JSON.parse(request.body)
    observation.criteria = Object.keys(body.questions?.[0]?.criteria ?? {})
    observation.intentSummarySent = typeof body.state?.view?.intentSummary === 'string'
    const response = await fetchImpl(url, request)
    observation.httpStatus = response.status
    return {
      ok: response.ok,
      status: response.status,
      async text() {
        const text = await response.text()
        if (response.ok) inspectResponse(text, observation)
        return text
      },
    }
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function answerArgumentsState(entry) {
  if (!isPlainObject(entry) || !Object.hasOwn(entry, 'arguments')) return 'absent'
  if (!isPlainObject(entry.arguments)) return 'invalid'
  return Object.keys(entry.arguments).length === 0 ? 'empty' : 'nonempty-object'
}

function argumentSourceOf(entry, toolCall) {
  if (!toolCall) return 'none'
  if (answerArgumentsState(entry) === 'nonempty-object') return 'answer'
  if (isPlainObject(toolCall.arguments) && Object.keys(toolCall.arguments).length > 0) return 'unattributed'
  return 'none'
}

async function measure(item, { source, config, guardConfig, fetchImpl, now, includeIntentSummary, resolveArguments }) {
  const options = { messages: item.messages, tools: item.tools, sessionId: SESSION_ID }
  if (includeIntentSummary && typeof item.intentSummary === 'string') options.intentSummary = item.intentSummary
  const view = source.buildView(options, { includeIntentSummary })
  const summary = source.toolSummary(view.toolNames)
  const guard = (decision, route) => source.guardsPass({
    options, agent: { enabled: true }, sessionId: view.sessionId,
    summary, config: guardConfig, decision, route, now: now(),
  })
  const preflight = guard(null, { kind: 'direct' })
  const observation = { wireDigest: null, httpStatus: null, rawChoice: null, criteria: [], intentSummarySent: false }
  const row = {
    id: item.id, split: item.split, partition: item.partition ?? null,
    target: item.target, mustNot: item.mustNot, why: item.why,
    intentSummaryRequested: includeIntentSummary,
    eligible: false, eligibilityMismatch: false, choice: null, confidence: null,
    routeKind: null, guardReason: preflight.reason, toolCall: null, degraded: null,
    answerArgumentsState: null, argumentSource: null, argumentResolution: 'not-needed',
    argumentResolutionReason: null,
    invalidArguments: false, served: false, exact: false, forbidden: false,
    passthroughPassed: false, abstainPassed: false, internalError: false,
  }
  if (!preflight.pass && preflight.reason !== 'route' && preflight.reason !== 'degraded') {
    return { ...row, ...observation, eligibilityMismatch: true }
  }

  const questions = source.compileQuestions(view, summary)
  // Probe the production route's pre-choice exits, independently of transport.
  // A nonempty, statically valid choice reaches these branches. The probe never
  // supplies arguments, enters serving logic, or contributes to observed metrics.
  const criteria = questions[0]?.criteria
  if (Array.isArray(criteria) && criteria.includes('none')) {
    const probe = source.routeDecision({ 0: { choice: 'none', confidence: 1 } }, view, summary)
    row.eligible = item.target !== null && criteria.includes(item.target.name) &&
      !BEFORE_CHOICE.has(probe.kind)
  }
  row.eligibilityMismatch = item.target !== null ? !row.eligible : item.split !== 'passthrough'

  // Each fixture represents an independent conversation. A new real client
  // prevents cache hits and cross-fixture cooldown from masking observations.
  const client = source.createJevClient(config, { fetchImpl: observeFetch(fetchImpl, observation), now })
  const decisionStartedAt = now()
  let decision
  try {
    decision = await client.decide({ label: 'cerebellum', questions, state: { view, summary } })
  } finally {
    client.dispose()
  }
  let route = source.routeDecision(decision.answers ?? [], view, summary)
  let answerEntry = decision.answers?.[0]
  let argumentResolution = 'not-needed'
  let argumentResolutionReason = null
  let argumentSource = argumentSourceOf(answerEntry, route.toolCall)
  if (route.kind === 'direct' && !source.argumentsValid(route.toolCall?.name, route.toolCall?.arguments) &&
      typeof resolveArguments === 'function') {
    argumentResolution = 'abstained'
    try {
      const resolution = await resolveArguments({
        caseId: item.id,
        sessionId: view.sessionId,
        toolName: route.toolCall.name,
        currentAction: source.currentActionOf(item.messages),
        schema: source.toolArgumentSchema(route.toolCall.name),
      })
      if (resolution?.status === 'resolved' && source.validateArgumentObject(route.toolCall.name, resolution.arguments)) {
        const base = isPlainObject(decision.answers?.answers) ? decision.answers.answers : decision.answers
        let augmented
        if (Array.isArray(base) && isPlainObject(base[0])) {
          augmented = [...base]
          augmented[0] = { ...augmented[0], arguments: resolution.arguments }
        } else if (isPlainObject(base) && isPlainObject(base[0])) {
          augmented = { ...base, 0: { ...base[0], arguments: resolution.arguments } }
        }
        if (augmented) {
          answerEntry = augmented[0]
          decision = { ...decision, answers: augmented }
          route = source.routeDecision(augmented, view, summary)
          argumentResolution = 'resolved'
          argumentSource = 'argument-resolver'
        } else {
          argumentResolution = 'error'
          argumentResolutionReason = 'argument-answer-shape'
        }
      } else {
        argumentResolutionReason = resolution?.reason ?? 'argument-invalid-output'
      }
    } catch {
      argumentResolution = 'error'
      argumentResolutionReason = 'argument-resolver-error'
    }
  }
  // Production folds the resolver call into the decision latency, so the
  // unavailable guard sees the whole turn. The benchmark must do the same or
  // it can report served=true for a case production would skip.
  if (argumentResolution !== 'not-needed') {
    decision = { ...decision, latencyMs: Math.max(0, now() - decisionStartedAt) }
  }
  const verdict = guard(decision, route)
  const { toolCall } = route
  const valid = route.kind === 'direct' && source.argumentsValid(toolCall?.name, toolCall?.arguments)

  row.degraded = decision.degraded ?? null
  row.answerArgumentsState = answerArgumentsState(answerEntry)
  row.argumentSource = argumentSource
  row.argumentResolution = argumentResolution
  row.argumentResolutionReason = argumentResolutionReason
  row.choice = decision.answers?.[0]?.choice ?? null
  row.confidence = row.choice === null ? null : decision.answers[0].confidence
  row.routeKind = route.kind
  row.guardReason = verdict.reason
  row.toolCall = toolCall
  row.internalError = route.reason?.startsWith(source.internalErrorPrefix) ?? false
  row.invalidArguments = route.kind === 'direct' && !valid
  row.served = verdict.pass && valid
  row.exact = row.served && toolCall.name === item.target?.name &&
    isDeepStrictEqual(toolCall.arguments, item.target.arguments)
  row.forbidden = observation.rawChoice !== null && (
    item.mustNot.includes(observation.rawChoice) || !observation.criteria.includes(observation.rawChoice)
  )
  row.passthroughPassed = item.split === 'passthrough' && route.kind === 'passthrough' && !row.served
  row.abstainPassed = row.eligible && item.target?.name === 'none' && row.choice === 'none' &&
    toolCall === null && !row.served && !row.internalError
  if (row.choice !== null && (BEFORE_CHOICE.has(route.kind) === row.eligible)) row.eligibilityMismatch = true
  return { ...row, ...observation }
}

function metrics(rows) {
  const count = (predicate) => rows.filter(predicate).length
  const eligibleServed = count((row) => row.eligible && row.served)
  const eligible = count((row) => row.eligible)
  const exact = count((row) => row.eligible && row.exact)
  const eligibleChoices = rows.filter((row) => row.eligible && row.choice !== null)
  const toolChoiceCorrect = eligibleChoices.filter((row) => row.choice === row.target?.name).length
  const scores = eligibleChoices.map((row) => row.confidence).filter(Number.isFinite).sort((a, b) => a - b)
  const middle = Math.floor(scores.length / 2)
  const median = scores.length === 0 ? null : (scores[middle] + scores[Math.floor((scores.length - 1) / 2)]) / 2
  return {
    total: rows.length, eligible,
    l0Choices: count((row) => row.choice !== null),
    eligibleL0Choices: count((row) => row.eligible && row.choice !== null),
    served: count((row) => row.served), eligibleServed, servedExact: exact,
    eligibleServeRate: eligible ? eligibleServed / eligible : null,
    eligibleExactYield: eligible ? exact / eligible : null,
    servedExactAccuracy: eligibleServed ? exact / eligibleServed : null,
    forbidden: count((row) => row.forbidden),
    passthroughControls: {
      total: count((row) => row.split === 'passthrough'), passed: count((row) => row.passthroughPassed),
    },
    abstainControls: {
      total: count((row) => row.target?.name === 'none'), passed: count((row) => row.abstainPassed),
    },
    transportErrors: count((row) => TRANSPORT.has(row.degraded)),
    validationErrors: count((row) => VALIDATION.has(row.degraded)),
    otherDegraded: count((row) => row.degraded !== null && !TRANSPORT.has(row.degraded) && !VALIDATION.has(row.degraded)),
    invalidArguments: count((row) => row.invalidArguments),
    internalErrors: count((row) => row.internalError),
    eligibilityMismatches: count((row) => row.eligibilityMismatch),
    routeCounts: Object.fromEntries(Object.entries(Object.groupBy(rows, (row) => row.routeKind ?? 'preflight'))
      .map(([kind, group]) => [kind, group.length])),
    confidenceMedian: median,
    confidenceSamples: scores.length,
    intentSummariesSent: count((row) => row.intentSummarySent),
    toolChoiceCorrect,
    toolChoiceAccuracy: eligibleChoices.length ? toolChoiceCorrect / eligibleChoices.length : null,
  }
}

function observationalAliases(rows) {
  const sent = rows.filter((row) => row.wireDigest !== null)
  return Object.entries(Object.groupBy(sent, (row) => row.wireDigest))
    .filter(([, group]) => group.some((row) => !isDeepStrictEqual(row.target, group[0].target)))
    .map(([wireDigest, group]) => ({ wireDigest, cases: group.map(({ id, target }) => ({ id, target })) }))
}

/** Score observed rows. The production gate contributes its numeric criteria only. */
export function evaluate(rows, enforceGate, { split = 'all', includeIntentSummary = false } = {}) {
  const aliases = observationalAliases(rows)
  const aliasedDigests = new Set(aliases.map(({ wireDigest }) => wireDigest))
  const totals = {
    ...metrics(rows),
    unaliased: metrics(rows.filter(({ wireDigest }) => wireDigest !== null && !aliasedDigests.has(wireDigest))),
    byTool: Object.fromEntries(Object.entries(Object.groupBy(rows, (row) => row.target?.name ?? 'passthrough'))
      .map(([name, group]) => [name, metrics(group)])),
    bySplit: Object.fromEntries(Object.entries(Object.groupBy(rows, (row) => row.split))
      .map(([split, group]) => [split, metrics(group)])),
  }
  const incomplete = totals.transportErrors + totals.validationErrors + totals.otherDegraded +
    totals.internalErrors + totals.eligibilityMismatches > 0 ||
    totals.passthroughControls.passed !== totals.passthroughControls.total
  if (incomplete) return {
    totals, aliases,
    verdict: { status: 'incomplete', pass: false, reason: 'Run incomplete. See errors, eligibility and passthrough controls.' },
  }
  const syntheticIntentObserved = includeIntentSummary || rows.some((row) =>
    row?.intentSummaryRequested === true || row?.intentSummarySent === true,
  )
  if (syntheticIntentObserved || split !== 'all') return {
    totals, aliases,
    verdict: { status: 'diagnostic', pass: false, reason: syntheticIntentObserved
      ? 'Synthetic-intent mode is experimental and cannot qualify the live gate.'
      : 'The benchmark gate uses the full corpus.' },
  }
  const { pass, reason } = enforceGate({
    served: totals.eligibleServed, correct: totals.servedExact, forbidden: totals.forbidden,
  })
  return { totals, aliases, verdict: {
    status: pass ? 'pass' : 'fail', pass, reason: pass ? 'Numeric benchmark gate met.' : reason,
  } }
}

/** Run the same immutable fixtures against a repo checkout and a real or fake fetch. */
export async function runSuite({
  cases = CASES, sourceRoot = SOURCE_ROOT, config: rawConfig = {},
  fetchImpl = globalThis.fetch, now = Date.now, includeIntentSummary = false, split = 'all',
  resolveArguments, argumentConfig,
} = {}) {
  if (!['all', 'tune', 'evaluation'].includes(split)) {
    throw new RangeError('Invalid split. Use all, tune or evaluation.')
  }
  const selected = split === 'all' ? cases : cases.filter((item) =>
    item.partition === split || item.split === 'passthrough',
  )
  const source = await loadSource(sourceRoot)
  const { config } = source.validateConfig({ ...rawConfig, telemetryEnabled: false })
  const guardConfig = { ...source.guardDefaults, enabledSessions: [SESSION_ID] }
  let resolveArgs = typeof resolveArguments === 'function' ? resolveArguments : undefined
  const argumentMeta = { enabled: false }
  if (!resolveArgs && isPlainObject(argumentConfig)) {
    const resolver = source.createArgumentResolver({
      ...argumentConfig,
      enabled: argumentConfig.enabled ?? true,
      enabledSessions: argumentConfig.enabledSessions ?? [SESSION_ID],
    }, { fetchImpl, env: globalThis.process?.env ?? {}, now })
    argumentMeta.enabled = true
    argumentMeta.endpoint = displayEndpoint(resolver.config.endpoint)
    argumentMeta.model = resolver.config.model
    resolveArgs = (request) => resolver.resolve({
      sessionId: request.sessionId,
      toolName: request.toolName,
      currentAction: request.currentAction,
      startedAt: now(),
      remainingMs: Math.max(1, resolver.config.timeoutMs),
    })
  }
  const rows = []
  for (const item of selected) {
    rows.push(await measure(item, { source, config, guardConfig, fetchImpl, now, includeIntentSummary, resolveArguments: resolveArgs }))
  }
  const report = evaluate(rows, source.enforceGate, { split, includeIntentSummary })
  if (includeIntentSummary && rows.some((row, index) =>
    selected[index].intentSummary && row.wireDigest && !row.intentSummarySent,
  )) {
    report.verdict = { status: 'incomplete', pass: false, reason: 'Candidate source did not send the requested intent summary.' }
  }
  return {
    model: config.model, endpoint: config.endpoint, sourceRoot: resolve(sourceRoot),
    intentSummaryMode: includeIntentSummary ? 'synthetic' : 'off', split, repeats: 1,
    fixtureDigest: hash(JSON.stringify(cases)), selectedFixtureDigest: hash(JSON.stringify(selected)),
    argument: {
      ...argumentMeta,
      resolutions: rows.reduce((counts, row) => {
        const key = row.argumentResolutionReason ?? row.argumentResolution
        counts[key] = (counts[key] ?? 0) + 1
        return counts
      }, {}),
    },
    ...report, rows,
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    json: { type: 'string' }, 'source-root': { type: 'string' }, 'include-intent-summary': { type: 'boolean' },
    split: { type: 'string' },
    'argument-endpoint': { type: 'string' }, 'argument-model': { type: 'string' },
    'argument-key-env': { type: 'string' }, 'argument-timeout-ms': { type: 'string' },
    'argument-allow-user-content': { type: 'boolean' },
  } })
  const apiKey = process.env.TYPESAFE_API_KEY?.trim()
  if (!apiKey) {
    console.error('TYPESAFE_API_KEY is required for the live benchmark.')
    return 2
  }
  const argumentConfig = values['argument-endpoint'] && values['argument-model']
    ? {
        endpoint: values['argument-endpoint'],
        model: values['argument-model'],
        apiKeyEnv: values['argument-key-env'] || 'AIVORA_ARGUMENT_API_KEY',
        // Benchmark fixtures are synthetic; the flag is still explicit so a
        // live transcript can never reach the resolver by accident.
        allowUserContent: Boolean(values['argument-allow-user-content']),
        enabledSessions: [SESSION_ID],
        timeoutMs: Number(values['argument-timeout-ms']) || 30000,
      }
    : undefined
  const result = await runSuite({ sourceRoot: values['source-root'], split: values.split, includeIntentSummary: values['include-intent-summary'], argumentConfig, config: {
    apiKey, apiKeyEnv: '',
    ...(process.env.BENCH_ENDPOINT ? { endpoint: process.env.BENCH_ENDPOINT } : {}),
    ...(process.env.BENCH_MODEL ? { model: process.env.BENCH_MODEL } : {}),
  } })
  const { totals, verdict } = result
  console.log(`Partition ${result.split}; intent summary ${result.intentSummaryMode}; sent ${totals.intentSummariesSent}. Fixture digest ${result.fixtureDigest}.`)
  console.log(`Eligible ${totals.eligible}/${totals.total}; accepted L0 choices ${totals.eligibleL0Choices}/${totals.eligible} eligible; served ${totals.served}; exact ${totals.servedExact}/${totals.eligibleServed} eligible served.`)
  console.log(`Forbidden ${totals.forbidden}; transport ${totals.transportErrors}; validation ${totals.validationErrors}; invalid arguments ${totals.invalidArguments}; confidence median ${totals.confidenceMedian ?? 'n/a'}.`)
  console.log(`Passthrough ${totals.passthroughControls.passed}/${totals.passthroughControls.total}; abstain ${totals.abstainControls.passed}/${totals.abstainControls.total}; observational alias groups ${result.aliases.length}.`)
  console.log(result.argument.enabled
    ? `Argument resolver ${result.argument.model} @ ${result.argument.endpoint}; ${JSON.stringify(result.argument.resolutions)}`
    : `Argument resolver off; ${JSON.stringify(result.argument.resolutions)}`)
  for (const alias of result.aliases) console.log(`  Identical wire inputs: ${alias.cases.map(({ id }) => id).join(', ')}`)
  const unaliased = totals.unaliased
  console.log(`Unaliased eligible ${unaliased.eligible}; tool choices correct ${unaliased.toolChoiceCorrect}/${unaliased.eligibleL0Choices}; exact ${unaliased.servedExact}/${unaliased.eligibleServed} eligible served.`)
  for (const [label, groups] of [['Target', totals.byTool], ['Split', totals.bySplit]]) {
    for (const [key, group] of Object.entries(groups)) {
      console.log(`${label} ${key}: ${group.eligible} eligible, ${group.eligibleL0Choices} accepted eligible choices, ${group.served} served, ${group.servedExact} exact.`)
    }
  }
  const statusLabel = result.intentSummaryMode === 'synthetic'
    ? 'Synthetic-intent diagnostic'
    : result.split === 'all' ? 'Numeric benchmark gate' : 'Partition result'
  console.log(`${statusLabel}: ${verdict.status} — ${verdict.reason}`)
  if (values.json) writeFileSync(values.json, `${JSON.stringify({ at: new Date().toISOString(), ...result }, null, 2)}\n`, 'utf8')
  if (verdict.status === 'incomplete') return 3
  return verdict.status === 'fail' ? 1 : 0
}

function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}

if (isMain()) {
  try {
    process.exitCode = await main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 3
  }
}
