/**
 * View rut gon cua mot buoc cho cerebellum.
 *
 * Day la dau vao duy nhat cua L1: chi giu thong tin can de quyet dinh, khong
 * giu toan bo message. Module thuan: khong doc dong ho, khong doc mang, khong
 * doc bien moi truong.
 */
import { SAFE_TOOL_PREFERENCE, callKeyOf } from './profiles.js'

const ROLES = new Set(['user', 'assistant', 'tool'])
/** Tra ve mot object de doc, hoac null. Moi thu khac (ke ca mang) van doc duoc. */
function asRecord(value) {
  return value !== null && typeof value === 'object' ? value : null
}

/** So huu han thi giu, con lai tra null. */
function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Chuoi khac rong thi giu, con lai tra null. */
function stringOrNull(value) {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Mang thi giu, con lai tra mang rong: vong lap khong phai kiem `Array.isArray`. */
function asArray(value) {
  return Array.isArray(value) ? value : []
}

/**
 * Ten tool cua mot tool-result, tra nguoc qua id toi tool-call sinh ra no.
 *
 * Transcript that khong gan ten tool len message `role: 'tool'`; muon biet
 * ket qua thuoc tool nao thi phai di qua `toolCallId`. Khong tim thay thi
 * null — khong doan.
 */
function toolNameOfResult(messages, id) {
  if (id === null) return null
  for (const message of messages) {
    const record = asRecord(message)
    if (record === null || record.role !== 'assistant') continue
    for (const block of asArray(record.content)) {
      const part = asRecord(block)
      if (part === null || part.type !== 'tool-call') continue
      if (stringOrNull(part.id) === id) return stringOrNull(part.name)
    }
  }
  return null
}

/** Ten tool tu mot phan tu cua options.tools: ho tro ca chuoi va object { name }. */
function toolNameOf(entry) {
  if (typeof entry === 'string') return entry.length > 0 ? entry : null
  if (entry !== null && typeof entry === 'object' && typeof entry.name === 'string') {
    return entry.name.length > 0 ? entry.name : null
  }
  return null
}

/** Doc ten tool theo thu tu xuat hien, bo qua phan tu khong hop le. */
function collectToolNames(tools) {
  const names = []
  if (!Array.isArray(tools)) return names
  for (const entry of tools) {
    const name = toolNameOf(entry)
    if (name !== null) names.push(name)
  }
  return names
}

/** Message co phan van ban khac rong khong. Ho tro content dang chuoi va mang block. */
function hasTextContent(content) {
  if (typeof content === 'string') return content.trim().length > 0
  if (!Array.isArray(content)) return false
  for (const part of content) {
    if (typeof part === 'string') {
      if (part.trim().length > 0) return true
      continue
    }
    if (part !== null && typeof part === 'object' && typeof part.text === 'string') {
      if (part.text.trim().length > 0) return true
    }
  }
  return false
}

/** Role cua message cuoi cung, chi nhan ba gia tri cua hop dong. */
function lastRoleOf(messages) {
  if (messages.length === 0) return null
  const last = asRecord(messages[messages.length - 1])
  if (last === null || typeof last.role !== 'string' || !ROLES.has(last.role)) return null
  return last.role
}

/** Co message role 'user' voi noi dung khac rong khong. */
function hasUserText(messages) {
  for (const message of messages) {
    const record = asRecord(message)
    if (record === null || record.role !== 'user') continue
    if (hasTextContent(record.content)) return true
  }
  return false
}

// Chi giu tham so cua nhung tool ma cau hoi chon tool co the chon. Tool ghi
// (write/edit) khong bao gio duoc L0 chon, va content cua no co the rat lon;
// mang no vao view la mang transcript ra khoi may toi L0.
const REMEMBERED_TOOLS = new Set(SAFE_TOOL_PREFERENCE.map((name) => name.toLowerCase()))

// Tran kich thuoc tham so duoc mang vao view. View KHONG duoc ghi vao log
// JSONL: index.js chi ghi event/reason/mode/route/tool/sessionId/messageCount.
// Nhung view nam trong body request gui L0 (`state: { view, summary }`), nen
// duong dan file, pattern grep, URL web_fetch roi khoi may toi TypeSafe. Vi
// vay chi giu tham so cua 5 tool chi doc, da gioi han do dai.
const MAX_ARGUMENT_KEYS = 8
const MAX_ARGUMENT_TEXT = 512
const MAX_ARGUMENT_LIST = 8
const MAX_ARGUMENTS_CHARS = 2048

/** Object thuong, khong phai mang/null. */
function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Sao chep mot object tham so voi gioi han. Tra null neu khong an toan.
 *
 * Chi nhan chuoi, so huu han, boolean, va mang chuoi. Object long nhau bi tu
 * choi: mot `content` cua write co the la object lon, va view khong duoc mang
 * transcript. Tham so dai hon tran bi tu choi, khong bi cat ngan: mot duong
 * dan bi cat la mot duong dan khac.
 */
function safeArguments(value) {
  if (!isPlainRecord(value)) return null
  let entries
  try {
    entries = Object.entries(value)
  } catch {
    return null
  }
  const out = {}
  let keys = 0
  for (const [key, item] of entries) {
    if (keys >= MAX_ARGUMENT_KEYS) return null
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return null
    if (typeof item === 'string') {
      if (item.length > MAX_ARGUMENT_TEXT) return null
      out[key] = item
      keys += 1
      continue
    }
    if (typeof item === 'number' && Number.isFinite(item)) {
      out[key] = item
      keys += 1
      continue
    }
    if (typeof item === 'boolean') {
      out[key] = item
      keys += 1
      continue
    }
    if (Array.isArray(item)) {
      if (item.length === 0 || item.length > MAX_ARGUMENT_LIST) return null
      const list = []
      for (const entry of item) {
        if (typeof entry !== 'string' || entry.length > MAX_ARGUMENT_TEXT) return null
        list.push(entry)
      }
      out[key] = list
      keys += 1
      continue
    }
    return null
  }
  if (keys === 0) return null
  let text
  try {
    text = JSON.stringify(out)
  } catch {
    return null
  }
  if (typeof text !== 'string' || text.length > MAX_ARGUMENTS_CHARS) return null
  return out
}

/** Doc `arguments` cua mot tool-call: chuoi JSON, khong phai object. */
function parseArguments(text) {
  if (typeof text !== 'string' || text.trim() === '') return null
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  return safeArguments(parsed)
}

/**
 * Moi tool-call trong transcript, theo thu tu xuat hien. Khong doc `arguments`
 * o day: `lastToolName` can ca nhung call co arguments hong.
 *
 * Hinh dang that (DSH 0.2.2-rc.3): role `assistant`, content block
 * `{ type: 'tool-call', id, name, arguments: '<json string>' }`.
 */
function toolCallsOf(messages) {
  const calls = []
  for (const message of messages) {
    const record = asRecord(message)
    if (record === null || record.role !== 'assistant') continue
    const content = record.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      const part = asRecord(block)
      if (part === null || part.type !== 'tool-call') continue
      const name = stringOrNull(part.name)
      if (name === null) continue
      calls.push({ id: stringOrNull(part.id), name, arguments: part.arguments })
    }
  }
  return calls
}

/** Id cua mot tool-result, ho tro ca `toolCallId` va block `tool-result` cu.
 *
 * Hinh dang that: role `tool`, `toolCallId`, content la text block; `isError`
 * chi co mat khi that bai (false bi bo khoi message).
 */
function toolResultIdOf(record) {
  const direct = stringOrNull(record.toolCallId)
  if (direct !== null) return direct
  if (!Array.isArray(record.content)) return null
  for (const block of record.content) {
    const part = asRecord(block)
    if (part !== null && part.type === 'tool-result' && stringOrNull(part.id) !== null) {
      return part.id
    }
  }
  return null
}

/** Tap id cua moi tool-result, ke ca that bai. */
function toolResultIds(messages) {
  const ids = new Set()
  for (const message of messages) {
    const record = asRecord(message)
    if (record === null || record.role !== 'tool') continue
    const id = toolResultIdOf(record)
    if (id !== null) ids.add(id)
  }
  return ids
}

/** Tap id cua tool-result THANH CONG. Thieu `isError` la thanh cong. */
function successfulToolResultIds(messages) {
  const ids = new Set()
  for (const message of messages) {
    const record = asRecord(message)
    if (record === null || record.role !== 'tool') continue
    if (record.isError === true) continue
    const id = toolResultIdOf(record)
    if (id !== null) ids.add(id)
  }
  return ids
}

/**
 * Tool VUA CHAY: tool-call gan nhat co ket qua (thanh cong hay that bai).
 * Khong co ket qua nghia la no chua chay, nen khong tinh.
 */
function lastToolNameOf(messages) {
  const resultIds = toolResultIds(messages)
  let name = null
  for (const call of toolCallsOf(messages)) {
    if (call.id !== null && resultIds.has(call.id)) name = call.name
  }
  return name
}

/**
 * Tham so cua lan goi THANH CONG gan nhat cho tung ten tool.
 *
 * Chi giu tool trong danh sach chi doc. Mot lan goi THANH CONG co arguments
 * hong se XOA entry cua tool do: khong duoc roi ve lan cu, vi do la mot tham
 * so khac voi lan vua chay. Mot lan goi THAT BAI cung XOA entry: tham so cua
 * lan thanh cong truoc do khong con la "lan goi gan nhat", va phat lai no la
 * doan.
 */
function toolArgumentsOf(messages) {
  const resultIds = toolResultIds(messages)
  const successful = successfulToolResultIds(messages)
  const out = {}
  for (const call of toolCallsOf(messages)) {
    const key = call.name.toLowerCase()
    if (!REMEMBERED_TOOLS.has(key)) continue
    if (call.id === null || !resultIds.has(call.id)) continue
    if (!successful.has(call.id)) {
      delete out[key]
      continue
    }
    const args = parseArguments(call.arguments)
    if (args === null) {
      delete out[key]
      continue
    }
    out[key] = args
  }
  return out
}

/**
 * So lan invalid LIEN TIEP gan nhat cua tung tool.
 *
 * "Lien tiep" chi tinh trong cac tool-call cua CHINH tool do, xet tu cuoi
 * transcript lui: gap ket qua loi thi tang, gap ket qua thanh cong thi dut
 * chuoi. Ket qua cua tool KHAC chen vao khong lam dut chuoi (grep loi, read
 * thanh cong, grep loi => grep van 2 lan loi lien tiep), vi "lien tiep" o day
 * la cua tool do chu khong phai cua ca transcript.
 *
 * Co dung mot ngoai le: gap mot loi goi tool cua assistant ma tool do KHONG
 * xuat hien nua thi dung han, de khong dem lan mot lan goi cu da co ket qua.
 */
function consecutiveErrorCounts(messages) {
  const counts = new Map()
  const seen = new Set()
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const record = asRecord(messages[i])
    if (record === null) continue
    if (record.role === 'tool') {
      const name = toolNameOfResult(messages, toolResultIdOf(record))
      if (name === null) continue
      if (seen.has(name)) continue
      const isError = record.isError === true
      const current = counts.get(name)
      if (current === undefined) {
        counts.set(name, isError ? 1 : 0)
      } else if (current > 0 && isError) {
        counts.set(name, current + 1)
      } else if (!isError) {
        // Chuoi da dut: khoa lai, cac ket qua cu hon khong duoc dem nua.
        seen.add(name)
      }
      continue
    }
    if (record.role === 'assistant') {
      for (const block of asArray(record.content)) {
        const part = asRecord(block)
        if (part === null || part.type !== 'tool-call') continue
        const name = stringOrNull(part.name)
        if (name === null) continue
        // Loi goi khong co ket qua nao (da bi cat): dung dem tiep cho tool nay.
        if (!counts.has(name)) counts.set(name, 0)
      }
    }
  }
  return counts
}

/**
 * Lich su goi tool trong transcript: tung lan la `{name, callKey}`.
 *
 * `callKey` la HASH cua (ten + tham so da chuan hoa thu tu khoa), khong phai
 * tham so. Ly do: view di vao `state` gui len L0 va vao log; giu tham so nguyen
 * van se lam ro ri noi dung tool (vd `content` cua `edit`, `url` co token).
 * Test `tool-arguments.test.js` da khoa rang buoc "JSON.stringify(view) khong
 * duoc chua noi dung tool" — ban dau `callKey` giu nguyen van va vi pham dung
 * rang buoc do.
 *
 * Hash du de tra loi cau hoi cua cong lap: "cung tool + cung tham so nay da
 * chay bao nhieu lan".
 */
function toolCallHistory(messages) {
  const byId = new Map()
  for (const message of messages) {
    const record = asRecord(message)
    if (record === null || record.role !== 'assistant') continue
    for (const block of asArray(record.content)) {
      const part = asRecord(block)
      if (part === null || part.type !== 'tool-call') continue
      const name = stringOrNull(part.name)
      if (name === null) continue
      const id = stringOrNull(part.id)
      const entry = { name, callKey: callKeyOf(name, part.arguments) }
      if (id === null) {
        byId.set(`#${byId.size}`, entry)
      } else {
        byId.set(id, entry)
      }
    }
  }
  return [...byId.values()]
}

/**
 * So buoc LIEN TIEP gan nhat khong mang lai quan sat moi.
 *
 * "Quan sat moi" = tool-result khong loi VA co noi dung khac rong. Ket qua rong
 * hoac loi khong cho ta biet them gi, nen lap lai chuoi do la cham tran.
 */
function noProgressStreak(messages) {
  let streak = 0
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const record = asRecord(messages[i])
    if (record === null) continue
    if (record.role !== 'tool') continue
    streak += hasNewObservation(record) ? 0 : 1
    if (hasNewObservation(record)) break
  }
  return streak
}

function hasNewObservation(record) {
  if (record.isError === true) return false
  const text = textOfContent(record.content)
  return text.trim().length > 0
}

function textOfContent(content) {
  if (typeof content === 'string') return content
  const parts = []
  for (const block of asArray(content)) {
    const record = asRecord(block)
    if (record === null) continue
    if (typeof record.text === 'string') parts.push(record.text)
  }
  return parts.join(' ')
}

/**
 * Dung view tu options cua mot lan goi llm/stream.
 *
 * Chiu duoc options xau (undefined, null, mang rong, messages khong phai mang)
 * va khong bao gio nem. Khong doc dong ho, khong doc mang. `intentSummary` chi
 * duoc them khi caller truyen flags.includeIntentSummary === true; production
 * `step()` dung mac dinh, nen khong dua yeu cau user sang L0.
 */
export function buildView(options, flags = {}) {
  const source = asRecord(options) ?? {}
  const messages = Array.isArray(source.messages) ? source.messages : []
  const names = collectToolNames(source.tools)
  const toolNames = [...new Set(names)].sort()
  let includeIntentSummary = false
  try {
    includeIntentSummary = asRecord(flags)?.includeIntentSummary === true
  } catch {
    includeIntentSummary = false
  }
  const intentSummary =
    includeIntentSummary && typeof source.intentSummary === 'string'
      ? source.intentSummary.replace(/\s+/g, ' ').trim().slice(0, 240)
      : ''

  return {
    sessionId: stringOrNull(source.sessionId),
    turn: finiteOrNull(source.turn),
    step: finiteOrNull(source.step),
    toolNames,
    lastToolName: lastToolNameOf(messages),
    toolArguments: toolArgumentsOf(messages),
    lastRole: lastRoleOf(messages),
    messageCount: messages.length,
    hasUserText: hasUserText(messages),
    ...(intentSummary ? { intentSummary } : {}),
    // Du lieu cho ba cong cua issue #25.
    toolCallHistory: toolCallHistory(messages),
    consecutiveErrors: consecutiveErrorCounts(messages),
    noProgressStreak: noProgressStreak(messages),
  }
}
