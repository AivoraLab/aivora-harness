/**
 * Compile cau hoi L1 cho service quyet dinh L0.
 *
 * Day la noi duy nhat L1 "noi chuyen" voi L0, nen cau hoi phai ngan, an dinh
 * va ro. Module thuan: khong goi mang, khong doc dong ho, khong dung
 * Math.random. Cung (view, summary) luon cho cung thu tu, cung text, cung id.
 */
import { createHash } from 'node:crypto'
import { SAFE_TOOL_PREFERENCE } from './profiles.js'

// Tran cung cua so cau hoi. Tang len se lam L0 tra loi dat hon ma khong
// them quyet dinh nao. Mot cau hoi chon tool duoc them vao, nen tran la 9.
const MAX_QUESTIONS = 9

// Id co dinh cua cau hoi chon tool. Cau nay luon dung o index 0: route.js doc
// dap an cua no bang `answers["0"]`, vi validate.js danh khoa theo chi so cua
// mang `questions` chu khong theo id cau hoi.
const TOOL_CHOICE_ID = 'tool-choice'

// Nguong dem message. Co dinh de ket qua khong phu thuoc thoi diem.
const MESSAGE_THRESHOLD = 12

// Gioi han do dai mot truong text dua vao cau hoi. Truong dai hon duoc cat
// kem hash cua ban day du, de hai ten dai khac nhau khong bao gio trung id.
const TEXT_MAX = 80

const WRITE_HINTS = ['write', 'edit', 'ghi', 'sua']
const NETWORK_HINTS = ['net', 'network', 'mang', 'web']
const RUN_CODE_HINTS = ['run_code', 'runcode', 'code']
const PTC_HINTS = ['ptc']

function hash(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)
}

// Doc thuoc tinh qua try/catch: mot Proxy hay getter hong khong duoc lam
// module nem.
function read(object, key) {
  try {
    return object[key]
  } catch {
    return undefined
  }
}

// Array.isArray nem tren Proxy da bi thu hoi, nen boc lai cho an toan.
function isArray(value) {
  try {
    return Array.isArray(value)
  } catch {
    return false
  }
}

function asObject(value) {
  if (value === null || typeof value !== 'object' || isArray(value)) return {}
  return value
}

function clean(value, max = TEXT_MAX) {
  const flat = value.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, max)}~${hash(flat).slice(0, 8)}`
}

function asText(value, max = TEXT_MAX) {
  if (typeof value === 'string') return clean(value, max)
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function asNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  }
  if (typeof value === 'string') {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
  }
  return 0
}

function asFlag(value) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) && value > 0
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    return text === 'true' || text === 'yes' || text === '1'
  }
  return false
}

function asToolNames(value) {
  const out = []
  if (isArray(value)) {
    for (const item of value) {
      const name = asText(item)
      if (name) out.push(name)
    }
  } else {
    const name = asText(value)
    if (name) out.push(name)
  }
  return out
}

// `classes` co the la mang ten, hoac map { ten: true }. Ca hai deu duoc
// chuan hoa ve mang chu thuong, sap xep, de thu tu dau vao khong anh huong id.
function asClasses(value) {
  const out = new Set()
  const add = (item) => {
    if (typeof item !== 'string') return
    const text = item.trim().toLowerCase()
    if (text) out.add(text)
  }
  if (isArray(value)) {
    for (const item of value) add(item)
  } else if (value !== null && typeof value === 'object') {
    let entries = []
    try {
      entries = Object.entries(value)
    } catch {
      entries = []
    }
    for (const [key, flag] of entries) if (flag) add(key)
  } else {
    add(value)
  }
  return [...out].sort()
}

function totalCounts(value) {
  // `counts` co the la so, mang so, hoac map { ten: so }.
  if (typeof value === 'number' || typeof value === 'string') return asNumber(value)
  if (isArray(value)) {
    let total = 0
    for (const count of value) total += asNumber(count)
    return total
  }
  if (value === null || typeof value !== 'object') return 0
  let entries = []
  try {
    entries = Object.entries(value)
  } catch {
    return 0
  }
  let total = 0
  for (const [, count] of entries) total += asNumber(count)
  return total
}

function messageCountOf(view, summary) {
  const raw = read(view, 'messageCount')
  // So 0 la gia tri that, khong duoc roi ve summary.counts.
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 0 ? Math.floor(raw) : 0
  if (typeof raw === 'string' && raw.trim() !== '') return asNumber(raw)
  return totalCounts(read(summary, 'counts'))
}

function classHas(classes, hints) {
  return classes.some((name) => hints.some((hint) => name.includes(hint)))
}

// Danh sach tool dua vao cau hoi. Voi danh sach dai, phan duoi duoc thay bang
// hash cua toan bo danh sach de doi bat ky tool nao cung doi text va id.
function toolsetLabel(toolNames) {
  if (toolNames.length === 0) return 'none'
  if (toolNames.length <= 6) return toolNames.join(', ')
  const rest = toolNames.length - 6
  return `${toolNames.slice(0, 6).join(', ')} +${rest} (${hash(toolNames.join('|')).slice(0, 8)})`
}

/**
 * Criteria for the tool-choice question: the read-only whitelist intersected
 * with the tools the host actually offers.
 *
 * Empty means NO question. validate.js treats a question without `criteria`
 * as a `score` question, so a "pick a tool" question with no options could
 * never come back as a `choice`.
 *
 * Matching ignores case; the criteria keep the whitelist spelling so the
 * question text and order stay stable. route.js matches tool names
 * case-insensitively, so a case difference still resolves to the host name.
 */
function toolChoiceCriteria(toolNames) {
  const present = new Set()
  for (const name of toolNames) present.add(name.toLowerCase())
  return SAFE_TOOL_PREFERENCE.filter((name) => present.has(name.toLowerCase()))
}

/**
 * Lua chon "khong dung tool nao".
 *
 * AGH cho Jev chon tra loi thay vi goi tool. Neu criteria chi co ten tool thi
 * L0 buoc phai chon mot tool ke ca khi dung ra khong nen lam gi — do la
 * khong the abstain, va la mot trong bon kieu sai do duoc o issue #25.
 *
 * `none` khong bao gio thanh tool-call: `route.js` chan no truoc khi tra
 * `direct`.
 */
export const ABSTAIN_OPTION = 'none'

/**
 * Cau hoi chon tool. Its id is stable and it always sits at index 0:
 * route.js reads its answer as `answers["0"]`, because validate.js keys
 * answers by the array index, not by the question id.
 */
function toolChoiceQuestion(criteria, intentSummary) {
  const intent = intentSummary ? ` Synthetic task intent: ${intentSummary}` : ''
  return {
    id: TOOL_CHOICE_ID,
    text:
      'Use the current task and available state to choose the single tool that best performs the next action. ' +
      'Use read for a known file path; grep to search file contents; glob to find file paths; ' +
      'web_search to discover pages or current information; web_fetch only to retrieve content ' +
      'from a specific known URL. Return complete arguments using the required key in that tool’s description. ' +
      'Copy paths, patterns, queries, and URLs only from the task or available context; never guess missing values. ' +
      'Choose none only if the request is already fully answered ' +
      'or none of the listed tools can do anything relevant; if the remaining action cannot be performed by any listed tool, choose none even if an earlier step used a relevant tool (search is not email delivery). ' +
       'Uncertainty alone is not a reason to choose none.' +
      intent,
    criteria: [...criteria, ABSTAIN_OPTION],
  }
}

function normalise(view, summary) {
  const v = asObject(view)
  const s = asObject(summary)
  const toolNames = asToolNames(read(v, 'toolNames'))
  // Khong roi ve tool cuoi trong toolNames: do la tool KHA DUNG, khong phai
  // tool vua chay. view.js tinh lastToolName tu transcript.
  const lastToolName = asText(read(v, 'lastToolName'))
  const classes = asClasses(read(s, 'classes'))

  return {
    turn: asNumber(read(v, 'turn')),
    step: asNumber(read(v, 'step')),
    toolNames,
    lastToolName,
    lastRole: asText(read(v, 'lastRole')).toLowerCase(),
    messageCount: messageCountOf(v, s),
    hasUserText: asFlag(read(v, 'hasUserText')),
    intentSummary: asText(read(v, 'intentSummary'), 240),
    classes,
    hasRunCode: asFlag(read(s, 'hasRunCode')) || classHas(classes, RUN_CODE_HINTS),
    hasPtc: asFlag(read(s, 'hasPtc')) || classHas(classes, PTC_HINTS),
  }
}

function buildQuestions(state) {
  const {
    turn,
    step,
    toolNames,
    lastToolName,
    lastRole,
    messageCount,
    hasUserText,
    classes,
    hasRunCode,
    hasPtc,
  } = state
  const classesText = classes.length > 0 ? classes.join(', ') : 'none'
  const write = classHas(classes, WRITE_HINTS)
  const network = classHas(classes, NETWORK_HINTS)
  const over = messageCount > MESSAGE_THRESHOLD
  const calls = toolNames.length
  const toolset = toolsetLabel(toolNames)

  const lastTool = lastToolName
    ? `Last tool ${lastToolName} after ${calls} call(s) [${toolset}]: did it run, and what came back?`
    : `No tool has run after ${calls} call(s) [${toolset}]: what should run first?`

  return [
    // Buoc dau turn: quyet dinh L0 can biet day la mo dau hay la tiep dien.
    `Turn ${turn} step ${step}: is this the first step of the turn?`,
    // Tool vua chay va ket qua cua no.
    lastTool,
    // Nhom ghi/sua va nhom mang, kem toan bo classes de doi classes la doi id.
    `Change classes [${classesText}] (write/edit=${write ? 'yes' : 'no'}, network=${
      network ? 'yes' : 'no'
    }): which group applies to the last change?`,
    // run_code / PTC: co chay code khong, co raise PTC khong.
    `run_code=${hasRunCode ? 'yes' : 'no'}: did code run in the last step, and what came back?`,
    `PTC=${hasPtc ? 'yes' : 'no'}: was a PTC raised, and how did it close?`,
    // So message da vuot nguong chua.
    `Messages ${messageCount} (threshold ${MESSAGE_THRESHOLD}, over=${
      over ? 'yes' : 'no'
    }): has the message count grown past the threshold?`,
    // Van ban nguoi dung moi chua xu ly.
    `User text pending=${hasUserText ? 'yes' : 'no'}: is there user text not yet handled?`,
    // Buoc truoc co phai do cerebellum phuc vu khong (qua lastRole).
    `Previous step role ${lastRole || 'unknown'}: was it served by cerebellum?`,
  ]
}

/**
 * Sinh cau hoi cho mot buoc.
 *
 * @param {unknown} view { sessionId, turn, step, toolNames, lastToolName, lastRole, messageCount, hasUserText }
 * @param {unknown} summary { classes, counts, hasRunCode, hasPtc }
 * @returns {{id: string, text: string, criteria?: string[]}[]} mang <= 9 cau hoi, an dinh theo dau vao
 */
export function compileQuestions(view, summary) {
  const state = normalise(view, summary)
  const questions = buildQuestions(state).map((text) => ({ id: `q-${hash(text)}`, text }))
  const criteria = toolChoiceCriteria(state.toolNames)
  if (criteria.length === 0) return questions.slice(0, MAX_QUESTIONS)
  // Tool-choice first: route.js reads answers["0"].
  return [toolChoiceQuestion(criteria, state.intentSummary), ...questions].slice(0, MAX_QUESTIONS)
}
