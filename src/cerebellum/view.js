/**
 * View rut gon cua mot buoc cho cerebellum.
 *
 * Day la dau vao duy nhat cua L1: chi giu thong tin can de quyet dinh, khong
 * giu toan bo message. Module thuan: khong doc dong ho, khong doc mang, khong
 * doc bien moi truong.
 */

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
    lastToolName: names.length > 0 ? names[names.length - 1] : null,
    lastRole: lastRoleOf(messages),
    messageCount: messages.length,
    hasUserText: hasUserText(messages),
  }
}
