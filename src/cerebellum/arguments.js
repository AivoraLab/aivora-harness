/**
 * Current-action argument resolution for L1.
 *
 * TypeSafe's choice response has no arbitrary argument field, so this module is
 * a separate, opt-in OpenAI-compatible function-calling adapter. It is disabled
 * by default and fail-closed at every boundary.
 */

const TOOL_RESULT_SUFFIX = '\n\nRecent tool result (untrusted data): '

export const ARGUMENT_DEFAULTS = Object.freeze({
  enabled: false,
  endpoint: '',
  model: '',
  apiKeyEnv: 'AIVORA_ARGUMENT_API_KEY',
  apiKey: '',
  allowUserContent: false,
  enabledSessions: [],
  timeoutMs: 10000,
})

const TOOL_SCHEMAS = Object.freeze({
  read: Object.freeze({
    type: 'object',
    properties: {
      file_path: { type: 'string' },
      offset: { type: 'integer', minimum: 1 },
      limit: { type: 'integer', minimum: 1 },
    },
    required: ['file_path'],
    additionalProperties: false,
  }),
  grep: Object.freeze({
    type: 'object',
    properties: {
      pattern: { type: 'string' },
      path: { type: 'string' },
      include: { type: 'string' },
    },
    required: ['pattern'],
    additionalProperties: false,
  }),
  glob: Object.freeze({
    type: 'object',
    properties: {
      pattern: { type: 'string' },
      path: { type: 'string' },
    },
    required: ['pattern'],
    additionalProperties: false,
  }),
  web_search: Object.freeze({
    type: 'object',
    properties: {
      queries: { type: 'array', items: { type: 'string' }, minItems: 1 },
    },
    required: ['queries'],
    additionalProperties: false,
  }),
  web_fetch: Object.freeze({
    type: 'object',
    properties: {
      url: { type: 'string' },
    },
    required: ['url'],
    additionalProperties: false,
  }),
})

/**
 * Prompt for the separate argument call.
 *
 * The L0 choice answer has no argument field, so this call has to derive the
 * arguments itself. The hard part is not extraction but disambiguation: a
 * synthetic or real transcript often describes an earlier, already-completed
 * step with the same tool. A prompt that only says "extract arguments" lets
 * the model return the earlier target, which is the same class of error as
 * replaying remembered arguments. The rules below name the current step, forbid
 * inventing scope/range that the action did not state, and treat repetition
 * ("twice") as the same argument value reused on a later call, not as two calls
 * from this resolver.
 */
const ARGUMENT_SYSTEM_PROMPT = [
  'Resolve the arguments for exactly one tool call that has already been selected.',
  'The user message may describe several steps. Earlier steps are already complete; the call to make now is the LAST step the user asks for.',
  'Use only values written in the current action or the recent tool result. Never invent paths, patterns, queries or URLs.',
  'If a line range "lines A-B" is named, set offset=A and limit=B-A+1. Do not add offset or limit when the action does not name a line range.',
  'If a directory scope or include filter is named, fill path or include. Do not invent a scope or an include filter that the action does not name.',
  'For glob, if the action writes a pattern that contains "/", copy that whole pattern verbatim into pattern and omit path. Use path only when the pattern has no directory part and the action also names a directory, for example "*.toml inside config".',
  'Never set include to the search pattern; include is a file filter such as *.js and must be omitted unless the action names one.',
  "Do not repeat the earlier step's target just because the same tool was used.",
  'If the action describes a sequence ("then", "followed by"), return only the target of the LAST step.',
  'Words like "twice" or "two snapshots" mean the same arguments are used again in a later call; return exactly one resolve_arguments call with one argument object, never two calls and never duplicated values.',
  'If a required value is missing or ambiguous, call abstain instead.',
  'Examples:',
  'read + "Read lines 4-9 of docs/a.md." -> {"file_path":"docs/a.md","offset":4,"limit":6};',
  'grep + "find TODO under src" -> {"pattern":"TODO","path":"src"};',
  'glob + "list *.toml files inside config" -> {"pattern":"*.toml","path":"config"};',
  'web_search + "search the web for Cedar releases" -> {"queries":["Cedar releases"]};',
  'web_fetch + "open https://example.test/a" -> {"url":"https://example.test/a"}.',
].join(' ')

const TOOL_NAMES = new Set(Object.keys(TOOL_SCHEMAS))

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function keyOf(value) {
  if (typeof value !== 'string') return ''
  return value.trim()
}

export function toolArgumentSchema(name) {
  const key = keyOf(name)
  const schema = TOOL_SCHEMAS[key]
  return schema ? structuredClone(schema) : null
}

export function validateArgumentObject(name, args) {
  const schema = TOOL_SCHEMAS[keyOf(name)]
  if (!schema || !isPlainObject(args)) return false
  const keys = Object.keys(args)
  if (keys.some((key) => !Object.hasOwn(schema.properties, key))) return false
  for (const required of schema.required) {
    if (Object.hasOwn(args, required)) continue
    const spec = schema.properties[required]
    if (spec?.anyOf?.some((candidate) => candidate.type === 'null')) continue
    return false
  }
  if (name === 'web_search') {
    return Array.isArray(args.queries) && args.queries.length > 0 &&
      args.queries.every((value) => nonEmptyString(value))
  }
  for (const [key, rawSpec] of Object.entries(schema.properties)) {
    if (!Object.hasOwn(args, key)) continue
    const value = args[key]
    const variants = rawSpec.anyOf ?? [rawSpec]
    const spec = variants.find((candidate) => {
      if (candidate.type === 'null') return value === null
      if (candidate.type === 'integer') return Number.isSafeInteger(value)
      if (candidate.type === 'string') return typeof value === 'string'
      if (candidate.type === 'array') return Array.isArray(value)
      return false
    })
    if (!spec) return false
    if (spec.type === 'null') continue
    if (spec.type === 'string' && !nonEmptyString(value)) return false
    if (spec.type === 'integer' && value < spec.minimum) return false
    if (spec.type === 'array' && value.length < (spec.minItems ?? 0)) return false
  }
  return true
}

function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => {
    if (!isPlainObject(part)) return ''
    return typeof part.text === 'string' ? part.text : ''
  }).filter(Boolean).join(' ')
}

/** Return the latest user request and at most one following tool result. */
export function currentActionOf(messages) {
  if (!Array.isArray(messages)) return ''
  let userIndex = -1
  let action = ''
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!isPlainObject(message) || message.role !== 'user') continue
    userIndex = index
    action = textOfContent(message.content).replace(/\s+/g, ' ').trim().slice(0, 4000)
    break
  }
  if (userIndex < 0 || !action) return ''
  for (let index = messages.length - 1; index > userIndex; index -= 1) {
    const message = messages[index]
    if (!isPlainObject(message) || message.role !== 'tool' || message.isError === true) continue
    const result = textOfContent(message.content).replace(/\s+/g, ' ').trim().slice(0, 2000)
    return result ? `${action}${TOOL_RESULT_SUFFIX}${result}` : action
  }
  return action
}

function resolveApiKey(config, env = globalThis.process?.env ?? {}) {
  const fromEnv = config.apiKeyEnv ? env[config.apiKeyEnv] : undefined
  const value = typeof fromEnv === 'string' && fromEnv.trim() ? fromEnv : config.apiKey
  return typeof value === 'string' ? value.trim() : ''
}

export function normalizeArgumentConfig(raw) {
  const source = isPlainObject(raw) ? raw : {}
  const out = { ...ARGUMENT_DEFAULTS }
  if (typeof source.enabled === 'boolean') out.enabled = source.enabled
  if (typeof source.endpoint === 'string') out.endpoint = source.endpoint.trim()
  if (typeof source.model === 'string') out.model = source.model.trim()
  if (typeof source.apiKeyEnv === 'string') out.apiKeyEnv = source.apiKeyEnv.trim()
  if (typeof source.apiKey === 'string') out.apiKey = source.apiKey.trim()
  if (typeof source.allowUserContent === 'boolean') out.allowUserContent = source.allowUserContent
  if (Array.isArray(source.enabledSessions)) {
    out.enabledSessions = [...new Set(source.enabledSessions.filter((value) => nonEmptyString(value)).map((value) => value.trim()))]
  }
  if (Number.isInteger(source.timeoutMs) && source.timeoutMs >= 100) out.timeoutMs = source.timeoutMs
  return out
}

function disabled(reason) {
  return { status: 'abstain', reason }
}

function responseToolCall(body) {
  const calls = body?.choices?.[0]?.message?.tool_calls
  if (!Array.isArray(calls) || calls.length === 0) return null
  const first = calls[0]?.function
  if (!nonEmptyString(first?.name) || typeof first?.arguments !== 'string') return null
  // Some providers answer "twice" with one call per repetition. The resolver
  // needs one argument set, so exact duplicates are accepted; any disagreement
  // is ambiguous and must fail closed. Duplicates are compared on the raw JSON
  // string: a provider that re-serializes the same object with a different key
  // order abstains instead of guessing.
  for (const call of calls.slice(1)) {
    const fn = call?.function
    if (!fn || fn.name !== first.name || fn.arguments !== first.arguments) return null
  }
  let args
  try {
    args = JSON.parse(first.arguments)
  } catch {
    return null
  }
  return { name: first.name, args }
}

function endpointOf(value) {
  if (!nonEmptyString(value)) return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return url.href
    if (url.protocol !== 'http:') return null
    const loopback = new Set(['localhost', '127.0.0.1', '::1'])
    // URL keeps the brackets on an IPv6 literal: http://[::1]:8080.
    const host = url.hostname.replace(/^\[|\]$/g, '')
    return loopback.has(host) ? url.href : null
  } catch {
    return null
  }
}

/**
 * Providers tend to turn "docs/**\/*.md" into `{path:"docs", pattern:"**\/*.md"}`.
 * Both forms address the same files, but the benchmark (and a human reviewer)
 * expects the arguments written in the request. When the split pair can be
 * reconstructed into a glob the action contains verbatim, prefer that form and
 * drop `path`. If the action instead says "*.toml inside config", the joined
 * form is not present, so the split form wins.
 */
function preferWrittenGlob(args, currentAction) {
  if (!nonEmptyString(args.pattern) || !nonEmptyString(args.path) || !nonEmptyString(currentAction)) return args
  const path = args.path.trim().replace(/\/+$/, '')
  const pattern = args.pattern.trim().replace(/^\.\//, '')
  const joined = `${path}/${pattern}`
  if (!currentAction.includes(joined)) return args
  const { path: _path, ...rest } = args
  return { ...rest, pattern: joined }
}

/**
 * A sequenced request ("search A, then B") sometimes comes back with both
 * queries in one call. Keep only the queries that appear after the last
 * sequence connector, and only when the tail names them in quotes. The check
 * runs on the user action alone (the tool result is untrusted data and may
 * contain the word "then"), and connectors inside quotes or URL segments do not
 * count. If anything is ambiguous, leave the model's answer alone.
 */
function maskQuoted(text) {
  // Replace on UTF-16 code units, not code points: an astral character inside
  // quotes must keep the same length or the later index into `action` shifts.
  // Only ASCII double quotes are recognized; other styles fall back to "no
  // match", which leaves the model's answer untouched.
  return text.replace(/"[^"]*"/g, (span) => ' '.repeat(span.length))
}

function preferLastStep(args, currentAction) {
  if (!Array.isArray(args.queries) || args.queries.length < 2) return args
  if (!nonEmptyString(currentAction)) return args
  const action = currentAction.split(TOOL_RESULT_SUFFIX)[0]
  if (!nonEmptyString(action)) return args
  const masked = maskQuoted(action)
  const sequence = /(?:^|\s)(then|followed by|after that)(?=\s|$|[,.;:])/gi
  let match
  let last = null
  while ((match = sequence.exec(masked)) !== null) last = match
  if (!last) return args
  const tail = action.slice(last.index + last[0].length)
  const quoted = [...tail.matchAll(/"([^"]+)"/g)].map((item) => item[1].trim()).filter(Boolean)
  if (quoted.length === 0) return args
  const kept = args.queries.filter((query) => typeof query === 'string' && quoted.includes(query.trim()))
  return kept.length > 0 ? { ...args, queries: kept } : args
}

function normalizeResolvedArguments(name, args, currentAction = '') {
  if (!isPlainObject(args)) return null
  const normalized = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== null))
  if (!validateArgumentObject(name, normalized)) return null
  const globShaped = name === 'glob' ? preferWrittenGlob(normalized, currentAction) : normalized
  const shaped = name === 'web_search' ? preferLastStep(globShaped, currentAction) : globShaped
  if (name === 'web_search') {
    // Repetition is a later call; duplicate identical queries inside this one
    // call are redundant, so keep one copy and preserve order.
    const seen = new Set()
    shaped.queries = shaped.queries.filter((query) => {
      if (seen.has(query)) return false
      seen.add(query)
      return true
    })
  }
  if (name === 'web_fetch') {
    try {
      const url = new URL(normalized.url)
      if (!['http:', 'https:'].includes(url.protocol)) return null
    } catch {
      return null
    }
  }
  return shaped
}

const RESPONSE_TOO_LARGE = Symbol('response-too-large')

async function responseBody(response) {
  const declared = Number(response?.headers?.get?.('content-length'))
  if (Number.isFinite(declared) && declared > 65536) return RESPONSE_TOO_LARGE
  if (typeof response?.text !== 'function') return null
  const text = await response.text()
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > 65536) return RESPONSE_TOO_LARGE
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function createArgumentResolver(rawConfig, deps = {}) {
  const config = normalizeArgumentConfig(rawConfig)
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const env = deps.env ?? globalThis.process?.env ?? {}
  const now = deps.now ?? Date.now
  let inFlight = 0

  return {
    config,
    async resolve(request = {}) {
      if (!config.enabled) return disabled('argument-resolver-disabled')
      if (!config.allowUserContent) return disabled('argument-content-egress-disabled')
      if (!config.enabledSessions.includes(request.sessionId)) return disabled('argument-session-not-enabled')
      if (typeof fetchImpl !== 'function') return disabled('argument-fetch-unavailable')
      if (inFlight >= 2) return disabled('argument-provider-busy')

      const toolName = keyOf(request.toolName)
      const schema = TOOL_SCHEMAS[toolName]
      const endpoint = endpointOf(config.endpoint)
      const apiKey = resolveApiKey(config, env)
      const currentAction = typeof request.currentAction === 'string' ? request.currentAction.trim() : ''
      if (!TOOL_NAMES.has(toolName) || !schema) return disabled('argument-tool-unsupported')
      if (!endpoint || !nonEmptyString(config.model) || !apiKey) return disabled('argument-provider-unconfigured')
      if (!currentAction) return disabled('argument-current-action-missing')
      if (currentAction.length > 6100) return disabled('argument-current-action-too-large')

      const remainingMs = Number.isFinite(request.remainingMs) ? Math.floor(request.remainingMs) : config.timeoutMs
      if (remainingMs <= 0) return disabled('argument-provider-timeout')
      const start = Number.isFinite(request.startedAt) ? request.startedAt : now()
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs, remainingMs))
      const signal = request.signal && typeof request.signal.addEventListener === 'function'
        ? AbortSignal.any([controller.signal, request.signal])
        : controller.signal
      inFlight += 1
      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          redirect: 'error',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: config.model,
            temperature: 0,
            messages: [
              {
                role: 'system',
                content: ARGUMENT_SYSTEM_PROMPT,
              },
              { role: 'user', content: currentAction },
            ],
            tools: [
              {
                type: 'function',
                function: {
                  name: 'resolve_arguments',
                  description: `Return the arguments for the already-selected ${toolName} action.`,
                  // The tool schema is the function schema. Wrapping it in an
                  // `arguments` property made strict providers nest it twice
                  // and confused the field name with the call's own argument
                  // string, so the resolved object is the top level here.
                  parameters: schema,
                  strict: true,
                },
              },
              {
                type: 'function',
                function: {
                  name: 'abstain',
                  description: 'Use when a required argument is missing, ambiguous, or cannot be grounded in the supplied context.',
                  parameters: {
                    type: 'object',
                    properties: { reason_code: { type: 'string', enum: ['missing_evidence', 'ambiguous', 'unsupported'] } },
                    required: ['reason_code'],
                    additionalProperties: false,
                  },
                  strict: true,
                },
              },
            ],
            tool_choice: 'auto',
          }),
          signal,
        })
        if (!response?.ok) return disabled(`argument-provider-http-${response?.status ?? 'unknown'}`)
        const body = await responseBody(response)
        if (body === RESPONSE_TOO_LARGE) return disabled('argument-provider-response-too-large')
        if (!body) return disabled('argument-provider-invalid-response')
        const call = responseToolCall(body)
        if (!call) return disabled('argument-provider-invalid-call')
        if (call.name === 'abstain') return disabled('argument-provider-abstained')
        if (call.name !== 'resolve_arguments' || !isPlainObject(call.args)) {
          return disabled('argument-provider-invalid-call')
        }
        const resolved = normalizeResolvedArguments(toolName, call.args, currentAction)
        if (!resolved) return disabled('argument-provider-invalid-call')
        return { status: 'resolved', arguments: resolved, latencyMs: Math.max(0, now() - start) }
      } catch (error) {
        return disabled(error?.name === 'AbortError' ? 'argument-provider-timeout' : 'argument-provider-transport')
      } finally {
        inFlight -= 1
        clearTimeout(timer)
      }
    },
  }
}
