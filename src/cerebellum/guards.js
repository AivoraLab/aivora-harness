/**
 * cerebellum/guards.js - tam guard cua L1.
 *
 * Thu tu first-fail wins, dung nhu issue #3d. Moi guard tra `next()` (khong
 * phuc vu luot nay) kem mot ly do on dinh de test so khop:
 *
 *   1. options.purpose !== undefined           -> not-conversation
 *   2. agent rong                              -> no-agent
 *   3. session khong nam trong danh sach bat   -> not-enabled
 *   4. summary.hasRunCode hoac summary.hasPtc  -> ptc
 *   5. vuot ngan sach                          -> budget
 *   6. decision.degraded                       -> degraded
 *   7. route.kind !== 'direct'                 -> route
 *   8. cooldown, thieu khoa, hoac qua timeoutMs -> unavailable
 *
 * Thuan tuyet doi: khong doc dong ho he thong, khong doc bien moi truong,
 * khong goi mang. `now` duoc truyen qua tham so, nho vay test duoc cooldown
 * ma khong phai cho.
 *
 * Hai cho hop dong chua noi ro, da chon cach doc bao thu:
 *
 * - `summary` khong nam trong danh sach tham so cua guardsPass, nhung guard
 *   4 can no. Doc input.summary truoc, roi decision.summary, roi
 *   agent.summary; khong co thi coi nhu khong co tool PTC.
 * - `agent.budget` la { used, limit }; vuot khi used > limit. Khong co
 *   budget thi khong chan - guard 5 chi chan khi co tin hieu that.
 *
 * `config.apiKey` duoc coi la khoa da resolve tu truoc (index.js doc env),
 * guardsPass chi kiem tra gia tri, khong tu doc env.
 */

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function fail(reason) {
  return { pass: false, reason }
}

function allow() {
  return { pass: true, reason: null }
}

/** Agent rong: null/undefined, chuoi rong, mang rong, hoac object khong key. */
function isEmptyAgent(agent) {
  if (!agent) return true
  if (typeof agent === 'string') return agent.trim().length === 0
  if (Array.isArray(agent)) return agent.length === 0
  if (isPlainObject(agent)) return Object.keys(agent).length === 0
  return false
}

function firstList(...values) {
  for (const value of values) {
    if (Array.isArray(value)) return value
  }
  return null
}

/**
 * Opt-in: chi bat khi co danh sach bat va session nam trong do.
 * Danh sach rong hoac vang mat deu la chua bat - mac dinh tat.
 */
function sessionEnabled(agent, sessionId, config) {
  if (isPlainObject(config)) {
    if (config.enabled === false) return false
    if (config.mode === 'off') return false
  }
  if (isPlainObject(agent) && agent.enabled === false) return false

  const list = firstList(
    isPlainObject(config) ? config.enabledSessions : undefined,
    isPlainObject(config) ? config.sessionAllowList : undefined,
    isPlainObject(agent) ? agent.enabledSessions : undefined,
  )
  if (list === null || list.length === 0) return false

  const wanted = String(sessionId)
  return list.some((entry) => String(entry) === wanted)
}

function summaryOf(input, decision, agent) {
  if (isPlainObject(input.summary)) return input.summary
  if (isPlainObject(decision) && isPlainObject(decision.summary)) return decision.summary
  if (isPlainObject(agent) && isPlainObject(agent.summary)) return agent.summary
  return null
}

function budgetExceeded(agent) {
  if (!isPlainObject(agent)) return false
  if (agent.budgetExceeded === true) return true
  if (isPlainObject(agent.budget)) {
    const used = agent.budget.used
    const limit = agent.budget.limit
    if (isFiniteNumber(used) && isFiniteNumber(limit)) return used > limit
  }
  if (isFiniteNumber(agent.budgetUsed) && isFiniteNumber(agent.budgetLimit)) {
    return agent.budgetUsed > agent.budgetLimit
  }
  return false
}

function inCooldown(holder, now) {
  if (!isPlainObject(holder) || !isFiniteNumber(now)) return false
  const until = holder.cooldownUntil
  return isFiniteNumber(until) && until > now
}

/** Cooldown, thieu khoa da resolve, hoac L0 tra ve qua timeoutMs. */
function unavailable(agent, decision, config, now) {
  if (inCooldown(decision, now) || inCooldown(agent, now)) return true
  if (isPlainObject(decision)) {
    if (decision.timedOut === true) return true
    if (
      isFiniteNumber(decision.latencyMs) &&
      isPlainObject(config) &&
      isFiniteNumber(config.timeoutMs) &&
      decision.latencyMs > config.timeoutMs
    ) {
      return true
    }
  }
  if (isPlainObject(config) && Object.hasOwn(config, 'apiKey')) {
    if (typeof config.apiKey !== 'string' || config.apiKey.trim().length === 0) return true
  }
  return false
}

/**
 * Kiem tra tam guard theo thu tu first-fail wins.
 *
 * @param {unknown} input { options, agent, sessionId, decision, route, config, now }
 * @returns {{pass: boolean, reason: string|null}}
 */
export function guardsPass(input) {
  const source = isPlainObject(input) ? input : {}
  const options = isPlainObject(source.options) ? source.options : null
  const agent = source.agent
  const decision = isPlainObject(source.decision) ? source.decision : null
  const route = isPlainObject(source.route) ? source.route : null
  const config = isPlainObject(source.config) ? source.config : null
  const summary = summaryOf(source, decision, agent)
  const now = isFiniteNumber(source.now) ? source.now : null

  if (options !== null && options.purpose !== undefined) return fail('not-conversation')
  if (isEmptyAgent(agent)) return fail('no-agent')
  if (!sessionEnabled(agent, source.sessionId, config)) return fail('not-enabled')
  if (summary !== null && (summary.hasRunCode || summary.hasPtc)) return fail('ptc')
  if (budgetExceeded(agent)) return fail('budget')
  if (decision !== null && decision.degraded) return fail('degraded')
  if (route === null || route.kind !== 'direct') return fail('route')
  if (unavailable(agent, decision, config, now)) return fail('unavailable')
  return allow()
}
