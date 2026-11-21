/**
 * aivora-cerebellum - L1, "virtual model" tren waterfall `llm/stream`.
 *
 * Y tuong: khi buoc hien tai du don gian, cerebellum tu phat mot stream
 * `tool-call` tong hop thay vi goi model lon. Khi khong, goi `next()` va moi
 * thu chay nhu cu.
 *
 * Bon rang buoc duoi day khong phai khuyen nghi. Chung da duoc do bang thuc
 * nghiem o Dot 2 (docs/P0-SPIKE-RESULT.md) va vi pham chung se lam gay runtime
 * BEN TRONG agent loop, noi thong bao loi khong chi ve plugin:
 *
 *   1. Listener `llm/stream` phai DONG BO. Cordis dung ngay gia tri tra ve,
 *      khong `await`. Khai bao `async` la tra Promise va gay ca pipeline.
 *      Vi vay listener tra mot async generator; phan cho L0 nam BEN TRONG
 *      generator, khong nam truoc `return`.
 *   2. Chunck khong duoc co key `undefined`/`NaN`/`-0` o BAT KY key nao.
 *      AssistantStreamAccumulator tu choi chung, ke ca `name: undefined`.
 *      (`null` khong bi tu choi o moi key — chi o `id`/`name`/`argumentsDelta`
 *      va `text`. Builder khong bao gio phat `null`, nen dung dua vao no.)
 *   3. Khong phat chunk `usage` cho luot do cerebellum phuc vu. Do la cach
 *      khien `dsh-cost-meter` khong tinh tien cho luot khong ton tien.
 *   4. Agent loop KHONG co tran step. Phai tu dat tran, neu khong mot stream
 *      lap tool-call se treo phien.
 *
 * Cleanup dang ky bang `ctx.effect`, KHONG phai `ctx.on('dispose')`: cordis
 * khong phat event ten `dispose`.
 *
 * Khong import `@deepseek-ai/*`.
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { buildView } from './view.js'
import { toolSummary } from './profiles.js'
import { compileQuestions } from './compile.js'
import { routeDecision, argumentsValid } from './route.js'
import { buildStream } from './stream.js'
import { guardsPass } from './guards.js'
import { createArgumentResolver, currentActionOf, ARGUMENT_DEFAULTS, normalizeArgumentConfig } from './arguments.js'

export const name = 'aivora-cerebellum'

export const DEFAULTS = {
  enabled: true,
  /** `shadow` = ghi quyet dinh roi goi next(); `enforce` = phat stream tong hop. */
  mode: 'shadow',
  /** Tran so lan can thiep trong mot tien trinh. Agent loop khong co tran. */
  maxInterventions: 3,
  /** Danh sach session duoc phep. Rong = chua bat cho session nao. */
  enabledSessions: [],
  /** Ngan sach token cho payload gui L0. */
  budgetTokens: 24000,
  /** Coi L0 la khong san sang neu no tra ve cham hon nguong nay. */
  timeoutMs: 15000,
  /** Ghi bang chung JSONL; rong = khong ghi. */
  logPath: '',
  /** Separate current-action argument generation; disabled until approved. */
  argumentResolver: ARGUMENT_DEFAULTS,
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalize(config) {
  const source = isPlainObject(config) ? config : {}
  const merged = { ...DEFAULTS, ...source }
  return {
    ...merged,
    enabled: merged.enabled === true,
    mode: merged.mode === 'enforce' ? 'enforce' : 'shadow',
    maxInterventions:
      Number.isInteger(merged.maxInterventions) && merged.maxInterventions >= 0
        ? merged.maxInterventions
        : DEFAULTS.maxInterventions,
    enabledSessions: Array.isArray(merged.enabledSessions) ? merged.enabledSessions : [],
    timeoutMs:
      Number.isInteger(merged.timeoutMs) && merged.timeoutMs > 0 ? merged.timeoutMs : DEFAULTS.timeoutMs,
    logPath: typeof merged.logPath === 'string' ? merged.logPath : '',
    argumentResolver: normalizeArgumentConfig(merged.argumentResolver),
  }
}

function withArguments(answers, args) {
  const base = isPlainObject(answers) && Array.isArray(answers.answers) ? answers.answers : answers
  if (Array.isArray(base)) {
    if (!isPlainObject(base[0])) return answers
    const next = [...base]
    next[0] = { ...next[0], arguments: args }
    return next
  }
  if (isPlainObject(base) && isPlainObject(base[0])) {
    return { ...base, 0: { ...base[0], arguments: args } }
  }
  return answers
}

function createLog(path) {
  if (!path) return () => {}
  let ready = false
  return (record) => {
    try {
      if (!ready) {
        mkdirSync(dirname(path), { recursive: true })
        ready = true
      }
      appendFileSync(path, `${JSON.stringify(record)}\n`)
    } catch {
      // Bang chung la phu; khong duoc bien loi ghi thanh loi cua turn.
    }
  }
}

export function apply(ctx, rawConfig, deps = {}) {
  const config = normalize(rawConfig)
  const argumentResolver = deps.argumentResolver ?? createArgumentResolver(config.argumentResolver, deps)
  const logger = ctx?.logger
  // `logPath: ''` nghia la KHONG ghi. Muon chay shadow 24h thi phai bat tay,
  // cung luc voi `enabledSessions`: khong co session nao duoc bat thi shadow
  // chi ghi `skip: not-enabled`. Khong mac dinh ghi ra home — plugin khong
  // duoc tu tao file trong thu muc nguoi dung, va hien khong co xoay vong.
  const log = createLog(config.logPath)

  if (!config.enabled) {
    logger?.info?.('aivora-cerebellum: enabled=false, khong dang ky listener')
    return undefined
  }

  let interventions = 0

  /** Lay service L0 theo tung luot: no co the chua mount hoac da bi go. */
  function jev() {
    try {
      return typeof ctx.get === 'function' ? ctx.get('aivoraJev') : undefined
    } catch (error) {
      let detail = 'unreadable error'
      try {
        const value = error?.message ?? error
        const text = String(value)
        if (text) detail = text.slice(0, 200)
      } catch {
        // A hostile thrown value must not prevent the middleware from falling through.
      }
      logger?.warn?.(`aivora-cerebellum: ctx.get(aivoraJev) failed: ${detail}`)
      return undefined
    }
  }

  /**
   * Mot buoc. Chay BEN TRONG generator de listener o ngoai van dong bo.
   *
   * Moi loi deu phai roi ve `next()`. Mot middleware nem se giet ca turn ma
   * khong retry (agent/request-error chi chay khi `finish` loi), nen cerebellum
   * khong duoc phep lam no.
   */
  /**
   * Boc `step` de mot loi bat ngo khong giet ca turn.
   *
   * Agent loop khong retry khi middleware nem (agent/request-error chi chay khi
   * `finish` loi), nen cerebellum phai tu lui ve `next()`. Nhung chi lui khi
   * CHUA goi `next()` va CHUA phat chunk nao: goi `next()` lan hai se nem
   * "next() called multiple times", con phat them chunk sau khi da phat la tron
   * hai nguon.
   */
  async function* guardedStep(options, next) {
    let nextCalled = false
    let yielded = 0
    const safeNext = () => {
      nextCalled = true
      return next()
    }

    try {
      for await (const chunk of step(options, safeNext)) {
        yielded += 1
        yield chunk
      }
    } catch (error) {
      log({
        event: 'error',
        detail: String(error?.message ?? error).slice(0, 200),
        sessionId: options?.sessionId ?? null,
      })
      if (nextCalled || yielded > 0) throw error
      yield* next()
    }
  }

  async function* step(options, next) {
    const view = buildView(options)
    const summary = toolSummary(view.toolNames)

    // Guard 3 va 4 khong can goi L0. Chan som de khong ton mot lan goi mang.
    const preflight = guardsPass({
      options,
      agent: { enabled: true },
      sessionId: view.sessionId,
      decision: null,
      route: { kind: 'direct' },
      summary,
      config: { ...config, enabledSessions: config.enabledSessions },
      now: Date.now(),
    })

    if (!preflight.pass && preflight.reason !== 'route' && preflight.reason !== 'degraded') {
      log({ event: 'skip', reason: preflight.reason, sessionId: view.sessionId })
      yield* next()
      return
    }

    const service = jev()
    if (!service || typeof service.decide !== 'function') {
      log({ event: 'skip', reason: 'unavailable', detail: 'aivoraJev', sessionId: view.sessionId })
      yield* next()
      return
    }

    const questions = compileQuestions(view, summary)
    const decisionStartedAt = Date.now()
    let decision = await service.decide({
      label: 'cerebellum',
      questions,
      state: { view, summary },
    })

    let route = routeDecision(decision?.answers ?? [], view, summary)
    // Only enforce can serve, and a degraded decision cannot be served at all.
    // Calling the resolver in shadow or after a transport failure would send
    // user content to a provider and then throw the answer away.
    if (config.mode === 'enforce' && !decision?.degraded &&
        route.kind === 'direct' && !argumentsValid(route.toolCall?.name, route.toolCall?.arguments)) {
      const resolution = await argumentResolver.resolve({
        sessionId: view.sessionId,
        toolName: route.toolCall?.name,
        currentAction: currentActionOf(options.messages),
        signal: options.signal,
        startedAt: decisionStartedAt,
        remainingMs: config.timeoutMs - (Date.now() - decisionStartedAt),
      })
      if (resolution.status === 'resolved') {
        route = routeDecision(withArguments(decision?.answers, resolution.arguments), view, summary)
      }
      decision = { ...decision, latencyMs: Date.now() - decisionStartedAt }
    }

    const verdict = guardsPass({
      options,
      agent: { enabled: true },
      sessionId: view.sessionId,
      decision,
      route,
      summary,
      config,
      now: Date.now(),
    })

    // Mot tool-call thieu tham so bat buoc se that bai ngay lan dau: `read` can
    // `file_path`, `grep` can `pattern`. Phat no con te hon la khong phuc vu,
    // vi nguoi dung se thay mot tool result loi thay vi mot cau tra loi. Vi
    // vay kiem o CONG PHUC VU chu khong phai trong `route`: `route` van mo ta
    // y dinh, con day moi la noi quyet dinh co thuc thi duoc hay khong.
    const executable =
      route.kind !== 'direct' ||
      argumentsValid(route.toolCall?.name, route.toolCall?.arguments)

    const wouldServe = verdict.pass && executable
    log({
      event: wouldServe ? 'would-serve' : 'skip',
      reason: wouldServe ? null : verdict.pass ? 'invalid-call' : verdict.reason,
      mode: config.mode,
      route: route.kind,
      routeReason: route.reason,
      tool: route.toolCall?.name ?? null,
      sessionId: view.sessionId,
      messageCount: view.messageCount,
    })

    // Shadow: quyet dinh nhu that, nhung khong bao gio phat stream tong hop.
    if (!wouldServe || config.mode !== 'enforce') {
      yield* next()
      return
    }

    // Tran da duoc kiem o listener (truoc khi goi `step`). Kiem lai o day la
    // code chet: bo di.
    interventions += 1
    log({ event: 'serve', route: route.kind, tool: route.toolCall?.name ?? null, sessionId: view.sessionId })
    yield* buildStream(route)
  }

  /**
   * Listener. Dong bo: chi tra ve AsyncIterable, khong `await` gi o day.
   *
   * `prepend: true` dat listener o dau mang, tuc la lop NGOAI CUNG: no chay
   * truoc ca `dsh-ptc-plus` va `dsh-cost-meter`.
   */
  ctx.on(
    'llm/stream',
    (options, next) => {
      const request = isPlainObject(options) ? options : {}
      // Loi goi phu (dat ten phien, tom tat) khong phai hoi thoai. Tra thang
      // `next()` ma khong dung generator, de khong doi tinh luoi cua stream.
      if (request.purpose !== undefined) return next()
      if (interventions >= config.maxInterventions) return next()
      return guardedStep(request, next)
    },
    { global: true, prepend: true },
  )

  ctx.effect(
    () => () => log({ event: 'dispose', interventions }),
    'aivora-cerebellum: dispose log',
  )

  log({ event: 'armed', mode: config.mode, maxInterventions: config.maxInterventions })
  return undefined
}
