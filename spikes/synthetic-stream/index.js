/**
 * P0 spike — stream `tool-call` tong hop qua waterfall `llm/stream`.
 *
 * Day KHONG phai ma san pham. Muc dich duy nhat: chung minh bang runtime that
 * rang mot plugin co the thay hoan toan stream cua adapter bang chuoi chunk do
 * minh dung, va agent loop van thuc thi tool nhu binh thuong.
 *
 * Hop dong duoc doc tu source TypeScript cua ban DSH dang chay (0.2.2-rc.3,
 * giai nen tu asar cua ban desktop). Lan do runtime dung CLI 0.2.2-rc.1 vi ban
 * rc.3 khong co entrypoint headless goi duoc tu shell — xem muc Gioi han trong
 * docs/P0-SPIKE-RESULT.md. Cac neo cua hop dong (chuoi `llm/stream`, thong bao
 * loi cua accumulator va assembler, `NO_ADAPTER`) dem duoc giong nhau o ca hai
 * ban, nen ket qua khong phu thuoc vao phien ban nao.
 *
 *   'llm/stream'(this: LlmRuntime, options: GenerateOptions,
 *                next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk>
 *
 * Ba dieu kien song con, deu de sai:
 *
 * 1. Listener phai la ham DONG BO tra AsyncIterable. Khai bao `async` se tra
 *    Promise va cordis khong `await` — ca pipeline gay.
 * 2. Khong goi `next()` nghia la veto toan bo phan con lai, ke ca adapter.
 *    Do chinh la cach chan request mang.
 * 3. Chunk di qua `AssistantStreamAccumulator` truoc assembler. No tu choi
 *    `undefined` o BAT KY key nao (ke ca `name: undefined`), tu choi NaN/-0,
 *    va doi `index` la so nguyen >= 0. Vi vay moi chunk o day duoc dung tu
 *    object literal khong co key undefined.
 *
 * Khong import `@deepseek-ai/*`: spike phai cai duoc bang duong dan thu muc.
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const name = 'aivora-spike-synthetic-stream'

/** Cau hinh mac dinh. `enabled: false` nghia la spike khong ton tai. */
export const DEFAULTS = {
  enabled: false,
  /** `tool-then-text` | `text-only` | `passthrough` (nhom doi chung). */
  plan: 'tool-then-text',
  /** Ten tool phai trung tool da dang ky trong profile. */
  toolName: 'read',
  /** Arguments gui cho tool, dang object; duoc JSON.stringify truoc khi phat. */
  toolArguments: { file_path: 'package.json' },
  /** Van ban cua luot thu hai, cung la thu nghiem `finish: stop`. */
  finalText: '[aivora-spike] synthetic stream complete',
  /** Tran so lan can thiep, de khong lap vo han (agent loop khong co tran step). */
  maxInterventions: 2,
  /** Chi can thiep khi `options.sessionId` nam trong danh sach nay; rong = moi session. */
  sessionAllowList: [],
  /** Ghi JSONL bang chung; rong = khong ghi. */
  logPath: '',
}

function normalize(config) {
  const source = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const merged = { ...DEFAULTS, ...source }
  const plan = ['tool-then-text', 'text-only', 'passthrough'].includes(merged.plan)
    ? merged.plan
    : DEFAULTS.plan
  const maxInterventions = Number.isInteger(merged.maxInterventions) && merged.maxInterventions >= 0
    ? merged.maxInterventions
    : DEFAULTS.maxInterventions
  // `toolName` va `finalText` di thang vao chunk. Mot key YAML de trong se thanh
  // `null`, va accumulator cua host tu choi `null`/`undefined` o bat ky key nao —
  // loi se no ben trong vong lap agent, khong phai trong plugin. Vi vay phai
  // ep ve string o day, khong tin config.
  const toolName = typeof merged.toolName === 'string' && merged.toolName.length > 0
    ? merged.toolName
    : DEFAULTS.toolName
  const finalText = typeof merged.finalText === 'string' ? merged.finalText : DEFAULTS.finalText
  return {
    ...merged,
    toolName,
    finalText,
    // `enabled` phai that su la boolean true; gia tri la se khong bao gio bat.
    enabled: merged.enabled === true,
    plan,
    maxInterventions,
    sessionAllowList: Array.isArray(merged.sessionAllowList) ? merged.sessionAllowList : [],
  }
}

/** Ghi bang chung dang JSONL. Loi ghi khong duoc lam gay turn. */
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
      // Bang chung la phu; khong duoc bien loi ghi thanh loi cua spike.
    }
  }
}

/**
 * Dung chunk theo dung protocol `StreamChunk`.
 *
 * Moi truong deu la string hoac object thuan, khong co key `undefined`, khong
 * co `usage` — thieu `usage` la co y: do la co che khien cost-meter im lang.
 */
async function* toolCallStream(config, callId) {
  const args = JSON.stringify(config.toolArguments ?? {})
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield {
    type: 'tool-call-delta',
    index: 0,
    id: callId,
    name: config.toolName,
    argumentsDelta: args,
  }
  yield {
    type: 'block-end',
    index: 0,
    block: { type: 'tool-call', id: callId, name: config.toolName, arguments: args },
  }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

async function* textStream(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} config
 */
export function apply(ctx, config) {
  const settings = normalize(config)
  const log = createLog(settings.logPath)

  if (!settings.enabled) {
    log({ event: 'disabled', plan: settings.plan })
    return
  }

  let interventions = 0
  let passthroughs = 0

  /**
   * Listener cua waterfall.
   *
   * KHONG duoc khai bao `async`: cordis goi bang `Reflect.apply` va dung ngay
   * gia tri tra ve, khong `await`.
   */
  const listener = (options, next) => {
    const request = options ?? {}
    const allow = settings.sessionAllowList
    const permitted = allow.length === 0 || allow.includes(String(request.sessionId ?? ''))

    // `purpose` khac rong la loi goi phu (dat ten phien, tom tat...). Spike chi
    // duoc dung vao hoi thoai thuong, neu khong se pha cac tinh nang do.
    const ordinary = request.purpose === undefined
    const exhausted = interventions >= settings.maxInterventions
    const veto = settings.plan === 'passthrough' || !permitted || !ordinary || exhausted

    if (veto) {
      passthroughs += 1
      log({
        event: 'passthrough',
        reason: settings.plan === 'passthrough'
          ? 'plan'
          : !permitted ? 'session' : !ordinary ? 'purpose' : 'exhausted',
        provider: request.provider ?? null,
        model: request.model ?? null,
        purpose: request.purpose ?? null,
      })
      return next()
    }

    interventions += 1
    const step = interventions
    // `Date.now()` mot minh khong du: hai instance plugin arm cung mot mili-giay
    // se sinh cung id, va id la khoa ghep `tool/call` voi `tool/result`.
    const callId = `spike-call-${step}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    // `text-only` khong bao gio goi tool; `tool-then-text` goi tool o luot dau
    // roi tra loi van ban o luot sau, de loop ket thuc bang `finish: stop`.
    const kind = settings.plan === 'tool-then-text' && step === 1 ? 'tool-call' : 'text'

    log({
      event: 'intervene',
      step,
      kind,
      tool: kind === 'tool-call' ? settings.toolName : null,
      provider: request.provider ?? null,
      model: request.model ?? null,
      sessionId: request.sessionId ?? null,
      messageCount: Array.isArray(request.messages) ? request.messages.length : null,
    })

    return kind === 'tool-call'
      ? toolCallStream(settings, callId)
      : textStream(settings.finalText)
  }

  // `prepend: true` dat listener o dau mang, tuc la lop NGOAI CUNG: no chay
  // truoc ca `dsh-ptc-plus` va `dsh-cost-meter`, nen khi no khong goi `next()`
  // thi hai plugin kia khong bao gio thay stream nay.
  ctx.on('llm/stream', listener, { global: true, prepend: true })

  // `'dispose'` KHONG phai event cordis phat: da do tren runtime that bang mot
  // probe mount qua overlay — `ctx.effect` chay, `ctx.on('dispose')` khong chay.
  // Vi vay cleanup phai dang ky qua `ctx.effect(execute, label)`: chay `execute`
  // ngay, thu disposer no tra ve, goi disposer khi fiber unload
  // (cordis/src/fiber.ts:411-422). Khong goi tay disposer cua `ctx.on` — cordis
  // da tu thu no theo fiber.
  ctx.effect(
    () => () => log({ event: 'dispose', interventions, passthroughs }),
    'aivora-spike: dispose log',
  )

  log({ event: 'armed', plan: settings.plan, maxInterventions: settings.maxInterventions })
}
