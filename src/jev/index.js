/**
 * aivoraJev — service tang L0.
 *
 * Cong bo mot service cho profile: moi quyet dinh "kieudu System One".
 * Khong import @deepseek-ai/* de bundle cai bang duong dan thu muc van chay.
 */
import { createCache } from './cache.js'
import { createSemaphore } from './semaphore.js'
import { postDecision, WireError } from './wire.js'
import { createTelemetry } from './telemetry.js'
import { validateAnswers, ProposalError } from './validate.js'
import { estimateTokens, fitBudget } from './budget.js'
import { resolveApiKey, validateConfig } from './schema.js'

export const name = 'aivora-jev'

function degraded(code, detail = '') {
  return { degraded: code, detail, answers: null, usage: null, latencyMs: 0 }
}

export function createJevClient(config, deps = {}) {
  const logger = deps.logger
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const now = deps.now ?? (() => Date.now())

  const cache = createCache({ max: config.cacheSize, ttlMs: config.cacheTtlMs, now })
  const semaphore = createSemaphore(config.maxInFlight)
  const telemetry = config.telemetryEnabled
    ? createTelemetry({ dir: config.telemetryDir, rotateBytes: config.telemetryRotateBytes })
    : null

  const apiKey = resolveApiKey(config)
  let errorStreak = 0
  let cooldownUntil = 0

  function ready() {
    return {
      apiKey: Boolean(apiKey),
      mode: config.mode,
      endpoint: config.endpoint,
      model: config.model,
    }
  }

  function inCooldown() {
    return cooldownUntil > now()
  }

  function recordFailure() {
    errorStreak += 1
    if (errorStreak >= config.errorStreak) {
      cooldownUntil = now() + config.errorCooldownMs
      // Giu nguyen errorStreak: dieu kien vao cooldown dua vao `inCooldown()`,
      // con `errorStreak` chi reset khi mot lan goi thanh cong.
      logger?.warn?.('aivora-jev: vao cooldown sau nhieu lan loi')
    }
  }

  async function decide(request) {
    const label = request?.label ?? 'unlabeled'
    const questions = request?.questions ?? {}
    const started = now()

    if (config.mode === 'off') return degraded('MODE_OFF', 'mode=off')
    if (!apiKey) return degraded('NO_CREDENTIAL', 'khong co khoa API')
    if (inCooldown()) {
      return degraded('COOLDOWN', `thu lai sau ${cooldownUntil - started} ms`)
    }

    const fitted = fitBudget(request?.state, config.stateBudgetTokens)
    if (fitted === null) {
      return degraded('STATE_TOO_LARGE', `vuot qua ${config.stateBudgetTokens} token`)
    }

    const questionTokens = estimateTokens(questions)
    if (questionTokens > config.requestBudgetTokens) {
      return degraded('QUESTIONS_TOO_LARGE', `${questionTokens} token`)
    }

    const digest = `${label}:${config.model}:${JSON.stringify([fitted.state, questions])}`
    const hit = cache.get(digest)
    if (hit) {
      // Cache hit van la mot lan goi: ghi telemetry de dem dung so lan
      // quyet dinh, va de do ty le trung cache.
      const latencyMs = now() - started
      await telemetry?.write({ at: now(), label, digest, latencyMs, outcome: 'CACHE_HIT' })
      return { ...hit, cache: true, latencyMs }
    }

    let validated
    try {
      const envelope = await semaphore.run(() =>
        postDecision({
          endpoint: config.endpoint,
          apiKey,
          model: config.model,
          state: fitted.state,
          questions,
          timeoutMs: request?.deadlineMs ?? config.timeoutMs,
          signal: request?.signal,
          fetchImpl,
        }),
      )
      validated = validateAnswers(envelope, questions)
    } catch (error) {
      if (error instanceof ProposalError) {
        // INVALID_PROPOSAL la ket cuc du kien cua mot model tra loi sai hop
        // dong, khong phai "model dang chet": khong tinh vao cooldown, neu
        // khong ba cau tra loi sai se khoa ca service trong 30 giay.
        await telemetry?.write({ at: now(), label, digest, outcome: error.code, detail: error.detail })
        return degraded(error.code, error.detail)
      }
      recordFailure()
      const code = error instanceof WireError ? error.code : 'TRANSPORT'
      const detail = String(error?.message ?? error)
      await telemetry?.write({ at: now(), label, digest, outcome: code, detail })
      return degraded(code, detail)
    }

    errorStreak = 0
    const latencyMs = now() - started
    const result = {
      answers: validated.answers,
      usage: validated.usage,
      latencyMs,
      shrinkLevel: fitted.level,
    }
    cache.set(digest, result)
    await telemetry?.write({
      at: now(),
      label,
      digest,
      latencyMs,
      shrinkLevel: fitted.level,
      usage: validated.usage,
      keys: Object.keys(validated.answers),
    })
    return result
  }

  function dispose() {
    cache.clear()
  }

  return { decide, dispose, ready, cache, config }
}

export function apply(ctx, rawConfig) {
  const { config, warnings } = validateConfig(rawConfig)
  const logger = ctx?.logger

  for (const warning of warnings) logger?.warn?.(`aivora-jev: ${warning}`)

  // `enabled: false` phai that su tat plugin: khong cung cap service nao,
  // de `ctx.get('aivoraJev')` tra undefined va consumer tu thoat an toan.
  if (!config.enabled) {
    logger?.info?.('aivora-jev: enabled=false, khong cung cap service aivoraJev')
    return undefined
  }

  logger?.info?.(`aivora-jev: mode=${config.mode} model=${config.model} endpoint=${config.endpoint}`)

  const service = createJevClient(config, { logger })
  ctx.provide('aivoraJev', service)
  ctx.on('dispose', () => service.dispose())

  logger?.info?.('aivora-jev: service aivoraJev da duoc cung cap')
  return service
}
