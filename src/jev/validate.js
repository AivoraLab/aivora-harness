/**
 * Validate câu trả lời của Jev: "không đoán" là hợp đồng, không phải lời khuyên.
 *
 * Một proposal chỉ được dùng khi thoả TẤT CẢ:
 *   - chọn đúng một nhánh có thật trong `criteria`
 *   - confidence là số hữu hạn trong [0, 1]
 *   - probabilities có đúng bộ khoá của criteria, không thừa không thiếu
 *   - mọi xác suất hữu hạn, không âm
 *   - tổng xác suất xấp xỉ 1 (dung sai EPSILON)
 *   - argmax của probabilities trùng với choice
 *
 * Sai bất kỳ điều nào: ném ProposalError mang mã lý do. Người gọi bắt lỗi này
 * và chuyển sang nhánh dự phòng; tuyệt đối không "lấy đại argmax" hay "làm tròn".
 */

export const EPSILON = 0.02

export class ProposalError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`)
    this.name = 'ProposalError'
    this.code = code
    this.detail = detail
  }
}

/**
 * @param {unknown} envelope  phản hồi thô từ System One
 * @param {Record<string, object>} questions  bảng câu hỏi đã gửi
 * @returns {{answers: object, usage: {inputTokens: number, outputTokens: number}}}
 */
export function validateAnswers(envelope, questions) {
  if (!envelope || typeof envelope !== 'object') {
    throw new ProposalError('INVALID_PROPOSAL', 'envelope is not an object')
  }

  const raw = envelope.answers
  if (!raw || typeof raw !== 'object') {
    throw new ProposalError('INVALID_PROPOSAL', 'missing answers')
  }

  const answers = {}
  for (const [key, question] of Object.entries(questions)) {
    const answer = raw[key]
    if (!answer || typeof answer !== 'object') {
      throw new ProposalError('INVALID_PROPOSAL', `missing answer for "${key}"`)
    }

    if (!isFiniteNumber(answer.confidence) || answer.confidence < 0 || answer.confidence > 1) {
      throw new ProposalError('INVALID_PROPOSAL', `"${key}".confidence outside [0,1]`)
    }

    const criteria = criteriaOf(question)
    if (criteria === null) {
      // `score` / `noul`: không yêu cầu probabilities.
      const entry = { confidence: answer.confidence }
      if (isFiniteNumber(answer.value)) entry.value = answer.value
      answers[key] = entry
      continue
    }

    if (!criteria.includes(answer.choice)) {
      throw new ProposalError('INVALID_PROPOSAL', `"${key}".choice not in criteria`)
    }

    const probabilities = answer.probabilities
    if (!probabilities || typeof probabilities !== 'object') {
      throw new ProposalError('INVALID_PROPOSAL', `"${key}".probabilities missing`)
    }
    if (!sameKeys(probabilities, criteria)) {
      throw new ProposalError('INVALID_PROPOSAL', `"${key}".probabilities keys differ from criteria`)
    }

    let sum = 0
    for (const option of criteria) {
      const p = probabilities[option]
      if (!isFiniteNumber(p)) {
        throw new ProposalError('INVALID_PROPOSAL', `"${key}".probabilities["${option}"] not finite`)
      }
      if (p < 0) {
        throw new ProposalError('INVALID_PROPOSAL', `"${key}".probabilities["${option}"] negative`)
      }
      sum += p
    }
    if (Math.abs(sum - 1) > EPSILON) {
      throw new ProposalError('INVALID_PROPOSAL', `"${key}".probabilities sum ${sum.toFixed(4)} != 1`)
    }
    if (argmax(probabilities, criteria) !== answer.choice) {
      throw new ProposalError('INVALID_PROPOSAL', `"${key}".choice is not the argmax`)
    }

    answers[key] = {
      choice: answer.choice,
      confidence: answer.confidence,
      probabilities: Object.fromEntries(criteria.map((c) => [c, probabilities[c]])),
    }
    // `arguments` is the only channel L0 has for tool parameters. It is passed
    // through untouched: `argumentsValid` in cerebellum is the gate that decides
    // whether a call is executable, not this validator.
    if (answer.arguments !== undefined) answers[key].arguments = answer.arguments
  }

  const usage = {
    inputTokens: numberOr(envelope.usage?.input_tokens, 0),
    outputTokens: numberOr(envelope.usage?.output_tokens, 0),
  }

  return { answers, usage }
}

/**
 * Tên các lựa chọn của một câu hỏi.
 *
 * Hai dang phai nhan, va dang nao cung la co y:
 * - `criteria` la OBJECT `{ ten: mo ta }` — hop dong wire that cua L0 cho cau
 *   `choice` (openapi v0.2.0). Day la dang `index.js` gui di.
 * - `criteria` la MANG chuoi — dang noi bo cua `compile.js`. `route.js` doc
 *   mang do, va test cu gum theo no.
 *
 * Deu tra ve MANG TEN, de phan con lai cua file nay khong phai biet dang nao.
 * Cau `score`/`noul` khong co lua chon -> null.
 */
function criteriaOf(question) {
  if (!question || typeof question !== 'object') return null
  const listed = question.criteria ?? question.choices ?? question.options

  // `type` co san trong hop dong wire thi no la nguon su that, khong doan.
  // `score` tra `value`/`score` la so, khong bao gio co `choice` — coi no nhu
  // cau `choice` se nem "choice not in criteria" (loi that, issue #24).
  const type = typeof question.type === 'string' ? question.type : null
  if (type === 'score' || type === 'noul' || type === 'box') return null
  if (type === 'choice' && listed && typeof listed === 'object' && !Array.isArray(listed)) {
    const keys = Object.keys(listed)
    return keys.length === 0 ? null : keys
  }

  // OBJECT `{ ten: mo ta }` — dang wire that cua cau `choice` (openapi v0.2.0).
  if (listed && typeof listed === 'object' && !Array.isArray(listed)) {
    const keys = Object.keys(listed)
    return keys.length === 0 ? null : keys
  }

  if (!Array.isArray(listed) || listed.length === 0) return null

  // MANG OBJECT co the la hai thu khac nhau:
  // - `[{ id: 'a' }, { id: 'b' }]`  -> lua chon (dang cu, giu de khong pha)
  // - `['no', 'unclear', 'yes']` mo ta muc cua `score` -> khong phai lua chon
  // Phan biet bang `id`: khong co id nao thi khong phai lua chon.
  const ids = []
  for (const entry of listed) {
    if (typeof entry === 'string') {
      if (entry !== '') ids.push(entry)
    } else if (entry && typeof entry === 'object' && typeof entry.id === 'string' && entry.id !== '') {
      ids.push(entry.id)
    }
  }
  if (ids.length !== listed.length) return null
  return ids.length === 0 ? null : ids
}

function argmax(probabilities, criteria) {
  let best = criteria[0]
  for (const candidate of criteria) {
    if (probabilities[candidate] > probabilities[best]) best = candidate
  }
  return best
}

function sameKeys(object, criteria) {
  const keys = Object.keys(object)
  if (keys.length !== criteria.length) return false
  if (new Set(keys).size !== criteria.length) return false
  return keys.every((key) => criteria.includes(key))
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function numberOr(value, fallback) {
  return isFiniteNumber(value) ? value : fallback
}
