/**
 * View rut gon cua mot buoc cho cerebellum.
 *
 * Day la dau vao duy nhat cua L1: chi giu thong tin can de quyet dinh, khong
 * giu toan bo message. Module thuan: khong doc dong ho, khong doc mang, khong
 * doc bien moi truong.
 */
import { SAFE_TOOL_PREFERENCE } from './profiles.js'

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
 * Dung view tu options cua mot lan goi llm/stream.
 *
 * Chiu duoc options xau (undefined, null, mang rong, messages khong phai mang)
 * va khong bao gio nem. Khong doc dong ho, khong doc mang.
 */
export function buildView(options) {
  const source = asRecord(options) ?? {}
  const messages = Array.isArray(source.messages) ? source.messages : []
  const names = collectToolNames(source.tools)
  const toolNames = [...new Set(names)].sort()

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
  }
}
