/**
 * aivoraJev — service tang L0.
 *
 * Cong bo mot service cho profile: moi quyet dinh "kieudu System One".
 * Khong import @deepseek-ai/* de bundle cai bang duong dan thu muc van chay.
 */
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createCache } from './cache.js'
import { createSemaphore } from './semaphore.js'
import { postDecision, WireError } from './wire.js'
import { createTelemetry } from './telemetry.js'
import { validateAnswers, ProposalError } from './validate.js'
import { toWireQuestionsMaybe } from './wire-shape.js'
import { estimateTokens, fitBudget } from './budget.js'
import { resolveApiKey, validateConfig } from './schema.js'

export const name = 'aivora-jev'

/**
 * `digest` la mot hash, khong phai payload.
 *
 * Truoc day no la chuoi `${label}:${model}:${JSON.stringify(state)}` — tuc la
 * toan bo `state` cua agent duoc ghi nguyen van vao telemetry, lap lai moi lan
 * cache hit (toi 24k token/lan). Hash giu nguyen khoa cache va do do dai dong
 * log, khong con ro ri noi dung.
 */
function digestOf(label, model, state, questions) {
  const material = JSON.stringify([label, model, state, questions])
  return createHash('sha256').update(material).digest('hex').slice(0, 32)
}

function degraded(code, detail = '') {
  return { degraded: code, detail, answers: null, usage: null, latencyMs: 0 }
}

export function createJevClient(config, deps = {}) {
  const logger = deps.logger
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const now = deps.now ?? (() => Date.now())

  const cache = createCache({ max: config.cacheSize, ttlMs: config.cacheTtlMs, now })
  const semaphore = createSemaphore(config.maxInFlight)
  // `telemetryDir: ""` phai co nghia la thu muc mac dinh duoi DSH home.
  // Truoc day no roi ve thu muc lam viec cua tien trinh, tuc la telemetry
  // ghi nham cho — va tai lieu mo ta mot hanh vi code khong lam.
  const telemetryDir = config.telemetryDir || join(homedir(), '.dsh', 'plugins', 'aivora-harness')
  const telemetry = config.telemetryEnabled
    ? createTelemetry({ dir: telemetryDir, rotateBytes: config.telemetryRotateBytes })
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

    // MODE_OFF la lan duy nhat khong ghi telemetry: plugin dang tat co y,
    // khong phai mot quyet dinh bi bo lo.
    if (config.mode === 'off') return degraded('MODE_OFF', 'mode=off')

    const fitted = fitBudget(request?.state, config.stateBudgetTokens)
    const digest = digestOf(label, config.model, fitted?.state ?? request?.state, questions)

    const reportDegraded = async (code, detail) => {
      await telemetry?.write({ at: now(), label, digest, outcome: code, detail })
      return degraded(code, detail)
    }

    if (fitted === null) {
      return reportDegraded('STATE_TOO_LARGE', `vuot qua ${config.stateBudgetTokens} token`)
    }

    const questionTokens = estimateTokens(questions)
    if (questionTokens > config.requestBudgetTokens) {
      return reportDegraded('QUESTIONS_TOO_LARGE', `${questionTokens} token`)
    }

    // Tra cache TRUOC khi kiem khoa va cooldown: mot dap an da co khong can
    // khoa API, va khong nen bi chan boi cooldown sinh ra tu cac lan goi hong.
    const hit = cache.get(digest)
    if (hit) {
      const latencyMs = now() - started
      await telemetry?.write({ at: now(), label, digest, latencyMs, outcome: 'CACHE_HIT' })
      return { ...hit, cache: true, latencyMs }
    }

    if (!apiKey) return reportDegraded('NO_CREDENTIAL', 'khong co khoa API')
    if (inCooldown()) {
      return reportDegraded('COOLDOWN', `thu lai sau ${cooldownUntil - started} ms`)
    }

    // Cau hoi noi bo la mang `{ id, text, criteria?: string[] }`. L0 KHONG nhan
    // dang do (issue #24): `questions` phai la object khoa "0".."n", moi cau
    // phai co `type`, va criteria cua `choice` phai la object { ten: mo ta }.
    // Doi o MOT cho, truoc khi gui — `compile.js` giu nguyen dang noi bo de
    // `route.js` doc mang criteria nhu cu.
    const wireQuestions = toWireQuestionsMaybe(questions)

    let validated
    try {
      const envelope = await semaphore.run(() =>
        postDecision({
          endpoint: config.endpoint,
          apiKey,
          model: config.model,
          state: fitted.state,
          questions: wireQuestions,
          timeoutMs: request?.deadlineMs ?? config.timeoutMs,
          signal: request?.signal,
          fetchImpl,
        }),
      )
      // Doi chieu dap an voi CHINH object da gui, khong phai mang noi bo: khoa
      // phai trung voi khoa L0 tra ve, neu khong phep kiem `criteria` va
      // `probabilities` se so voi sai thu.
      validated = validateAnswers(envelope, wireQuestions)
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
  // `ctx.on('dispose', ...)` KHONG phai API cua cordis: `'dispose'` khong phai
  // ten event nao duoc phat. Da kiem hai duong — grep toan bo 1186 file
  // @deepseek-ai cua ban cai (khong co cho nao `emit('dispose')`), va mot probe
  // mount vao runtime that (`ctx.effect` chay, `ctx.on('dispose')` khong chay).
  // Listener dang ky nhu vay khong bao gio chay, nen `service.dispose()` khong
  // duoc goi khi go plugin — cache khong duoc giai phong.
  // `ctx.effect` moi la co che dung: chay ngay, thu disposer, go khi fiber unload.
  ctx.effect(() => () => service.dispose(), 'aivora-jev: service dispose')

  logger?.info?.('aivora-jev: service aivoraJev da duoc cung cap')
  return service
}
