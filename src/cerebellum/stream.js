/**
 * cerebellum/stream.js - dung stream tong hop cho nhanh `direct`.
 *
 * Hop dong nay da duoc do bang thuc nghiem o Dot 2, xem
 * docs/P0-SPIKE-RESULT.md:
 *
 * - Chi bon loai chunk: block-start, tool-call-delta, block-end, finish.
 * - index la so nguyen an toan >= 0, khong duoc -0.
 * - tool-call-delta.id la string khac rong, argumentsDelta la string, va
 *   `name` neu co mat thi phai la string. Khong duoc co key undefined/NaN/-0
 *   o bat ky dau: phai bo han key, khong duoc gan undefined.
 *
 *   Ve `null`: do lai o Dot 3 cho thay accumulator KHONG tu choi `null` o moi
 *   key. `null` chi nem khi roi vao `id`/`name`/`argumentsDelta`, hoac vao
 *   `text`. O key la thi no duoc chap nhan. Builder nay khong bao gio phat
 *   `null`, nen khong phu thuoc vao chi tiet do — nhung dung viet code dua vao
 *   viec "null la an toan".
 * - Khong phat chunk `usage`. Do la co che khien dsh-cost-meter khong tinh
 *   tien cho luot do cerebellum phuc vu.
 * - finish phai la { kind: 'tool-calls' }. `max-tokens` loai bo moi block
 *   tool-call, nen khong duoc dung.
 *
 * buildChunks thuan: cung route cho cung chunk, cung id. Nho vay test duoc
 * ma khong phai gia lap dong ho. id bam tu (name, arguments) thay vi lay
 * Date.now() - id on dinh theo noi dung, khac id cho khac tool-call.
 *
 * Nhanh khong phai `direct` khong duoc phep phat tool-call: neu bi goi nham,
 * chi tra finish de khong bao gio tu y chay tool. Vong lap step duoc chan o
 * index.js, khong phai o day.
 */

const TOOL_CALL = 'tool-call'
const CALL_ID_PREFIX = 'aivora-call'
const EMPTY_ARGUMENTS = '{}'

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0
}

/** Ep arguments ve string JSON. Khong bao gio tra undefined/null. */
function argumentsText(value) {
  if (typeof value === 'string') return value
  if (!isPlainObject(value)) return EMPTY_ARGUMENTS
  try {
    const text = JSON.stringify(value)
    return typeof text === 'string' ? text : EMPTY_ARGUMENTS
  } catch {
    // Object co vong lap hoac BigInt khong JSON hoa duoc: dung {} thay vi nem.
    return EMPTY_ARGUMENTS
  }
}

/** Lay tool-call hop le cua route. Nhanh khac direct tra null. */
function toolCallOf(route) {
  if (!isPlainObject(route) || route.kind !== 'direct') return null
  if (!isPlainObject(route.toolCall)) return null
  const name = route.toolCall.name
  if (!isNonEmptyString(name)) return null
  return { name, arguments: argumentsText(route.toolCall.arguments) }
}

/** Bam FNV-1a tren (name, arguments) - thuan, khong dung dong ho. */
function callIdFor(name, argumentsJson) {
  const source = `${name}\u0000${argumentsJson}`
  let hash = 0x811c9dc5
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${CALL_ID_PREFIX}-${hash.toString(16).padStart(8, '0')}`
}

/**
 * Dung mang chunk cho mot route.
 *
 * @param {unknown} route { kind, reason, toolCall: { name, arguments } | null }
 * @returns {object[]} mang chunk dung hop dong host
 */
export function buildChunks(route) {
  const chunks = []
  const toolCall = toolCallOf(route)

  if (toolCall !== null) {
    const id = callIdFor(toolCall.name, toolCall.arguments)
    chunks.push({ type: 'block-start', index: 0, blockType: TOOL_CALL })
    chunks.push({
      type: 'tool-call-delta',
      index: 0,
      id,
      name: toolCall.name,
      argumentsDelta: toolCall.arguments,
    })
    chunks.push({
      type: 'block-end',
      index: 0,
      block: { type: TOOL_CALL, id, name: toolCall.name, arguments: toolCall.arguments },
    })
  }

  chunks.push({ type: 'finish', reason: { kind: 'tool-calls' } })
  return chunks
}

/** Boc buildChunks thanh async generator - listener dong bo van dung duoc. */
export async function* buildStream(route) {
  for (const chunk of buildChunks(route)) {
    yield chunk
  }
}
