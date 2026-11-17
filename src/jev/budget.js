/**
 * Ước lượng token và thu nhỏ `state` theo ngân sách, y như AGH.
 *
 * Ước lượng: ceil(số byte UTF-8 của JSON / 3). Không chính xác tuyệt đối
 * nhưng đủ để chặn trước khi gửi, và không cần tokenizer của host.
 */

export const SHRINK_LEVELS = 8

export function estimateTokens(value) {
  // `null`/`undefined` không có nội dung: trả 0, không đếm "null" là 4 byte.
  if (value === undefined || value === null) return 0
  const json = typeof value === 'string' ? value : JSON.stringify(value)
  if (!json) return 0
  return Math.ceil(Buffer.byteLength(json, 'utf8') / 3)
}

/**
 * Thu nhỏ `state` theo từng cấp cho đến khi vừa ngân sách.
 *
 * Cấp 0 giữ nguyên. Cấp càng cao cắt càng nhiều trường phụ: trước hết bỏ
 * observation cũ, rồi rút ngắn nội dung file, cuối cùng chỉ giữ goal và
 * bước gần nhất. Trả về `null` nếu cạn cấp mà vẫn quá ngân sách.
 */
export function fitBudget(state, budgetTokens = 24000) {
  const original = estimateTokens(state)
  if (!Number.isFinite(budgetTokens) || original <= budgetTokens) {
    return { state, level: 0, tokens: original }
  }
  for (let level = 1; level < SHRINK_LEVELS; level += 1) {
    const shrunk = shrink(state, level)
    if (shrunk === null) return null
    const tokens = estimateTokens(shrunk)
    if (tokens <= budgetTokens) return { state: shrunk, level, tokens }
  }
  return null
}

function shrink(state, level) {
  if (!state || typeof state !== 'object') return null

  const next = { ...state }

  if (level >= 1 && Array.isArray(next.recent_steps)) {
    next.recent_steps = next.recent_steps.slice(-Math.max(1, 10 - level * 2))
  }
  if (level >= 2 && Array.isArray(next.observation_views)) {
    next.observation_views = next.observation_views.slice(-Math.max(1, 6 - level))
  }
  if (level >= 3) {
    next.known_files = trimList(next.known_files, 40)
    next.file_activity = trimList(next.file_activity, 20)
  }
  if (level >= 4) {
    next.known_files = trimList(next.known_files, 20)
    next.file_activity = trimList(next.file_activity, 10)
  }
  if (level >= 5) {
    next.previous_answer = clip(next.previous_answer, 1200)
    next.last_result = clipJson(next.last_result, 1200)
  }
  if (level >= 6) {
    next.previous_answer = clip(next.previous_answer, 400)
    next.last_result = clipJson(next.last_result, 400)
    next.observation_views = []
  }
  if (level >= 7) {
    next.previous_answer = undefined
    next.last_result = undefined
    next.recent_steps = Array.isArray(next.recent_steps) ? next.recent_steps.slice(-1) : next.recent_steps
    next.known_files = []
    next.file_activity = []
  }

  return next
}

function clip(text, max) {
  if (typeof text !== 'string') return text
  return text.length <= max ? text : `${text.slice(0, max)}...[truncated]`
}

function clipJson(value, max) {
  if (value === undefined) return undefined
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return clip(text, max)
}

function trimList(list, max) {
  if (!Array.isArray(list)) return list
  return list.length <= max ? list : list.slice(-max)
}
