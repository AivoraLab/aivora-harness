/**
 * cerebellum/route.js - dinh tuyen mot buoc L1 (cerebellum).
 *
 * Module thuan: khong doc dia, khong doc mang, khong doc bien moi truong,
 * khong dung dong ho hay Math.random. Cung dau vao luon cho cung ket qua.
 *
 * Thu tu first-win bat buoc (nhanh dau tien khop se thang):
 *   1. answers rong/null, hoac view.turn cho biet turn da ket thuc -> stop
 *   2. message cuoi cung la cua nguoi dung -> passthrough
 *   3. thieu cau tra loi cho mot cau hoi bat buoc -> clarify
 *   4. summary.classes co network/shell va messageCount vuot nguong -> delegate
 *   5. con lai -> direct
 *
 * Nhanh 2 co y KHONG khop khi "tool vua chay tra ket qua": do la trang thai
 * binh thuong cua moi hoi thoai co tool, nen khop vao do se an toan bo va
 * cerebellum khong bao gio duoc phuc vu.
 *
 * Quy tac chon tool-call cho nhanh direct (day la quyet dinh thiet ke cua
 * module nay, khong phai mot chiec hop dong ben ngoai):
 *   a. Neu summary.hasPtc === true, uu tien 'run_code' (PTC chan native tool).
 *   b. Nguoc lai, cau hoi chon tool la cau hoi DAU TIEN trong mang questions
 *      (compile.js dat no o index 0), nen dap an cua no la answers["0"].
 *      Khong quet toan bo dap an: quet se chon nham mot cau tra loi khac.
 *   c. Ten tool trong dap an do phai co trong view.toolNames. Khong co, hoac
 *      khong khop, thi KHONG co tool-call: route tra `clarify`, khong doan
 *      mot tool mac dinh.
 *   d. Arguments doc tu chinh entry (`entry.arguments`), roi den
 *      `view.toolArguments` (tham so cua lan goi tool thanh cong gan nhat
 *      trong transcript). Khong co nguon nao thi `arguments` la object rong,
 *      va `argumentsValid` se tu choi.
 *
 * Khi route tra `direct`, toolCall luon co name khac rong va arguments la
 * object. Ngoai nhanh PTC (rule a), khong co cau tra loi chon tool thi route
 * tra `clarify` va toolCall la null.
 *
 * Nguong delegate: DELEGATE_MESSAGE_THRESHOLD = 12, tuc messageCount > 12.
 * Day la hang so co ten, khong phai so nam giua ham.
 */

import { callKeyOf } from './profiles.js'

export const DELEGATE_MESSAGE_THRESHOLD = 12

/**
 * Nguong confidence — CHOT theo dossier AGH (cung ho Jev cua TypeSafe).
 *
 *   escalate         0.5  duoi 0.5 thi khong giao: clarify, de model lon lam
 *   externalWriteMin 0.6  ghi ra ngoai (network/shell/write) doi >= 0.6
 *   ambiguityGate    0.4  chenh hai lua chon dau < 0.4 la mo ho -> clarify
 *
 * LUU Y TRUNG THUC: cong "do dung >= 95%" KHONG phai so cua AGH. AGH khong co
 * cong benchmark; an toan cua AGH den tu runtime (confidence split + phanh
 * no-progress + vo hieu tool sau 2 loi). 95% la bar cua du an nay, dat chat hon.
 * Con so 95% nam o issue #25 va docs/DETAIL.md, khong phai o day: day la
 * nguong runtime, khong phai nguong danh gia.
 */
export const CONFIDENCE = Object.freeze({
  escalate: 0.5,
  externalWriteMin: 0.6,
  ambiguityGate: 0.4,
})

/** So lan cung tool+cung args duoc phep truoc khi bi chan. Lan 3 la chan. */
export const DUPLICATE_CALL_LIMIT = 3

/** So buoc lien tiep khong co quan sat moi thi dung luot. */
export const NO_PROGRESS_LIMIT = 3

/** So lan invalid LIEN TIEP cung mot tool thi vo hieu tool do het luot. */
export const INVALID_DISABLE_LIMIT = 2

/** Cac ten L0 duoc phep dung de noi "khong dung tool nao". */
export const ABSTAIN_CHOICES = Object.freeze(['none', 'no_tool', 'no-tool'])

/**
 * CONG `enforce` — bar CUA DU AN NAY, khong phai cua AGH.
 *
 * LUU Y TRUNG THUC: AGH KHONG co cong benchmark. An toan cua AGH den tu
 * runtime (confidence split + phanh no-progress + vo hieu tool sau 2 loi).
 * `accuracyMin: 0.95` la bar ta tu dat, CHAT hon AGH; dung viet nhu the do la
 * so cua AGH.
 *
 * `minServed` ton tai vi ly do do luong: do dung tinh tren mau so la cac buoc
 * DUOC PHUC VU. Neu mau so bang 0 thi 0/0 khong co nghia va khong duoc doc la
 * "dat ve mat toan hoc". Phai phuc vu duoc it nhat 10 buoc tren bo 28 cau thi
 * con so 95% moi co y nghia.
 *
 * Ky luc do lan dau (2026-11-20, `main` @ `0f03868` + #25): phuc vu 0/28,
 * confidence trung vi 0.31, cao nhat 0.64. Cong KHONG dat, va do la su that
 * duoc ghi lai, khong phai ly do ha nguong.
 */
export const ENFORCE_GATE = Object.freeze({
  accuracyMin: 0.95,
  minServed: 10,
  benchmarkSize: 28,
  forbiddenMax: 0,
})

/**
 * Danh gia mot lan do benchmark co qua cong `enforce` hay khong.
 *
 * Thuan, khong nem: dau vao rac -> khong dat.
 *
 * Thu tu kiem tra co y: mau so truoc (0 buoc phuc vu thi 95% khong co nghia),
 * roi forbidden (mot lan chon tool bi cam la du de khong bat), roi do dung,
 * roi ro ri shadow.
 *
 * @param {{served?: unknown, correct?: unknown, forbidden?: unknown, shadowLeak?: unknown}} measurement
 * @returns {{pass: boolean, reason: string, accuracy: number|null}}
 */
export function enforceGate(measurement) {
  // Doc trong try: mot getter nem loi khong duoc lam cong nem — cong nem la
  // cong "khong biet", ma "khong biet" thi khong duoc coi la dat.
  let rawServed
  let rawCorrect
  let rawForbidden
  let rawLeak
  try {
    const source = isPlainObject(measurement) ? measurement : {}
    rawServed = source.served
    rawCorrect = source.correct
    rawForbidden = source.forbidden
    rawLeak = source.shadowLeak === true
  } catch {
    return { pass: false, reason: 'so lieu do khong doc duoc', accuracy: null }
  }
  const served = Number.isInteger(rawServed) && rawServed >= 0 ? rawServed : null
  const correct = Number.isInteger(rawCorrect) && rawCorrect >= 0 ? rawCorrect : null
  const forbidden = Number.isInteger(rawForbidden) && rawForbidden >= 0 ? rawForbidden : null

  if (served === null || correct === null || forbidden === null) {
    return { pass: false, reason: 'so lieu do khong hop le', accuracy: null }
  }
  if (correct > served) {
    return { pass: false, reason: 'correct lon hon served: so lieu vo ly', accuracy: null }
  }
  if (served < ENFORCE_GATE.minServed) {
    return {
      pass: false,
      reason: `mau so qua nho: phuc vu ${served} < minServed ${ENFORCE_GATE.minServed} (0/0 khong co nghia)`,
      accuracy: null,
    }
  }

  const accuracy = correct / served
  // Forbidden kiem TRUOC do dung: mot lan chon tool bi cam la du de khong bat,
  // va no co the trung voi mot buoc "dung" theo tap expect cua bo do.
  if (forbidden > ENFORCE_GATE.forbiddenMax) {
    return {
      pass: false,
      reason: `co ${forbidden} lan chon tool bi cam (cho phep ${ENFORCE_GATE.forbiddenMax})`,
      accuracy,
    }
  }
  if (accuracy < ENFORCE_GATE.accuracyMin) {
    return {
      pass: false,
      reason: `do dung ${(accuracy * 100).toFixed(1)}% < ${ENFORCE_GATE.accuracyMin * 100}%`,
      accuracy,
    }
  }
  if (rawLeak === true) {
    return { pass: false, reason: 'shadow con ro ri (serve > 0), khong duoc bat enforce', accuracy }
  }
  return { pass: true, reason: 'dat ca ba: mau so, do dung, khong forbidden, shadow sach', accuracy }
}

// Reason la chuoi an dinh cho tung nhanh; test so khop no nen khong duoc
// nhet so do hay thoi gian vao day.
export const REASONS = {
  stop: 'stop: khong co cau tra loi hoac turn da ket thuc',
  passthrough: 'passthrough: con dau vao nguoi dung hoac ket qua tool chua xu ly',
  clarify: 'clarify: thieu cau tra loi cho cau hoi bat buoc',
  delegate: 'delegate: context nang voi network/shell va messageCount vuot nguong',
  direct: 'direct: khong khop nhanh truoc; tra loi truc tiep bang tool an toan',
  abstain: 'ABSTAIN: L0 chon khong dung tool nao',
  lowConfidence: 'LOW_CONFIDENCE: duoi nguong escalate',
  lowConfidenceExternalWrite: 'LOW_CONFIDENCE_EXTERNAL_WRITE: ghi ra ngoai can >= externalWriteMin',
  ambiguous: 'AMBIGUOUS: hai lua chon dau chenh nhau duoi ambiguityGate',
  duplicate: 'DUPLICATE_NO_PROGRESS: cung tool + cung args da chay du so lan',
  noProgress: 'NO_PROGRESS_LIMIT: qua nhieu buoc lien tiep khong co quan sat moi',
  toolDisabled: 'TOOL_DISABLED: tool da invalid lien tiep du so lan trong luot',
}

/**
 * Ma mo dau cho mot loi NOI BO bat duoc trong `routeDecision`.
 *
 * Vi sao can: mot loi noi bo trong `routeDecision` khong duoc bi nhan nham la
 * mot lan `clarify` binh thuong. Neu chi co reason `clarify`, log va bien ban
 * khong phan biet duoc model can hoi them thong tin voi code route dang hong.
 * Cac test o `test/cerebellum/route-catch.test.js` bao dam loi nay hien ra.
 *
 * Khong doi hanh vi: van tra `clarify` (mot middleware nem se giet ca turn, va
 * agent loop khong retry). Chi doi REASON, de loi hien ra trong log va trong
 * test thay vi tron lan voi mot quyet dinh binh thuong.
 */
export const INTERNAL_ERROR_PREFIX = 'INTERNAL_ERROR:'

const TURN_END_VALUES = new Set([
  'end',
  'ended',
  'done',
  'finish',
  'finished',
  'complete',
  'completed',
  'close',
  'closed',
  'stop',
  'stopped',
  'abort',
  'aborted',
  'cancel',
  'cancelled',
  'canceled',
  'terminated',
  'over',
])

const TOOL_NAME_RE = /^[A-Za-z][A-Za-z0-9_.:-]*$/

function decision(kind, reason, toolCall = null) {
  return { kind, reason, toolCall }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function hasAnswers(answers) {
  if (Array.isArray(answers)) return answers.length > 0
  if (isPlainObject(answers)) return Object.keys(answers).length > 0
  return false
}

function turnEnded(turn) {
  if (turn === true) return true
  if (typeof turn === 'string') return TURN_END_VALUES.has(turn.trim().toLowerCase())
  if (!isPlainObject(turn)) return false
  if (turn.ended === true || turn.done === true || turn.finished === true) return true
  if (turn.complete === true || turn.closed === true || turn.active === false) return true
  for (const key of ['status', 'state', 'phase', 'result']) {
    const value = turn[key]
    if (typeof value === 'string' && TURN_END_VALUES.has(value.trim().toLowerCase())) return true
  }
  return false
}

/**
 * "Con van ban nguoi dung chua xu ly" nghia la message CUOI CUNG la cua nguoi
 * dung.
 *
 * Ban dau ham nay doc `view.hasUserText`, va do la mot loi thiet ke: co van ban
 * nguoi dung la dung trong MOI hoi thoai, ke ca sau khi tool da tra ket qua.
 * Nhanh 2 vi vay an toan bo va cerebellum khong bao gio duoc phep phuc vu.
 */
function hasPendingUserText(view) {
  if (typeof view.lastRole !== 'string') return false
  return view.lastRole.trim().toLowerCase() === 'user'
}

function entriesOf(answers) {
  if (Array.isArray(answers)) return answers
  if (!isPlainObject(answers)) return []
  return Object.entries(answers).map(([id, entry]) => {
    if (isPlainObject(entry) && !Object.hasOwn(entry, 'id')) return { ...entry, id }
    return entry
  })
}

/**
 * Gia tri cua mot cau tra loi, doc duoc CA HAI hinh dang:
 *
 *   { id, answer }                        — dang gia trong test
 *   { id, confidence, choice?, value? }   — dang THAT cua L0
 *
 * `src/jev/validate.js` khong bao gio tra `answer`. No tra mot object co
 * `confidence` cong `choice` hoac `value`. Ban dau `route.js` chi doc
 * `entry.answer`, nen voi L0 that MOI buoc deu bi coi la thieu cau tra loi va
 * roi vao `clarify` — `direct` khong bao gio chay duoc.
 *
 * Khong liet ke ten khoa cua L0 o day: co bat ky khoa nao khac `id`/`text`/
 * `required`/`question` nghia la cau hoi da duoc tra loi. Nho vay khi L0 doi
 * hinh dang, ham nay van dung.
 */
const ENTRY_META_KEYS = new Set(['id', 'text', 'required', 'question'])

function answerValueOf(entry) {
  if (!isPlainObject(entry)) return undefined
  // Some callers put the tool-call on the entry instead of inside `answer`.
  if (typeof entry.tool === 'string') return { tool: entry.tool, arguments: entry.arguments }
  for (const key of ['answer', 'choice', 'value']) {
    if (entry[key] !== undefined) return entry[key]
  }
  const payload = Object.keys(entry).filter((key) => !ENTRY_META_KEYS.has(key))
  return payload.length > 0 ? entry[payload[0]] : undefined
}

function answerIsMissing(answer) {
  if (answer === undefined || answer === null) return true
  if (typeof answer === 'string') return answer.trim().length === 0
  if (typeof answer === 'number') return !Number.isFinite(answer)
  if (typeof answer === 'function' || typeof answer === 'symbol') return true
  if (Array.isArray(answer)) return answer.length === 0
  if (isPlainObject(answer)) return Object.keys(answer).length === 0
  return false
}

function hasMissingMandatoryAnswer(answers) {
  for (const entry of entriesOf(answers)) {
    if (!isPlainObject(entry)) return true
    if (entry.required === false) continue
    if (answerIsMissing(answerValueOf(entry))) return true
  }
  return false
}

function classNamesOf(summary) {
  const classes = isPlainObject(summary) ? summary.classes : undefined
  const names = new Set()
  const add = (value) => {
    if (isNonEmptyString(value)) {
      names.add(value.trim().toLowerCase())
      return
    }
    if (!isPlainObject(value)) return
    for (const key of ['name', 'class', 'id', 'kind']) {
      if (isNonEmptyString(value[key])) {
        names.add(value[key].trim().toLowerCase())
        return
      }
    }
  }
  if (Array.isArray(classes) || classes instanceof Set) {
    for (const value of classes) add(value)
  } else if (typeof classes === 'string') {
    for (const part of classes.split(/[\s,;|]+/)) add(part)
  } else if (isPlainObject(classes)) {
    for (const [key, flag] of Object.entries(classes)) if (flag) add(key)
  }
  return names
}

function hasHeavyClass(summary) {
  const names = classNamesOf(summary)
  return names.has('network') || names.has('shell')
}

function messageCountAbove(value, threshold) {
  let count = Number.NaN
  if (typeof value === 'number') count = value
  else if (typeof value === 'string' && value.trim().length > 0) count = Number(value)
  return Number.isFinite(count) && count > threshold
}

function availableTools(view) {
  const raw = view.toolNames
  const out = []
  const add = (value) => {
    if (isNonEmptyString(value)) {
      const name = value.trim()
      if (TOOL_NAME_RE.test(name) && !out.includes(name)) out.push(name)
      return
    }
    if (isPlainObject(value) && isNonEmptyString(value.name)) {
      const name = value.name.trim()
      if (TOOL_NAME_RE.test(name) && !out.includes(name)) out.push(name)
    }
  }
  if (Array.isArray(raw) || raw instanceof Set) {
    for (const value of raw) add(value)
  } else if (typeof raw === 'string') {
    for (const part of raw.split(/[\s,;|]+/)) add(part)
  }
  return out
}

function findTool(available, name) {
  const lower = name.toLowerCase()
  for (const candidate of available) {
    if (candidate.toLowerCase() === lower) return candidate
  }
  return null
}

function toolCandidateFromAnswer(answer) {
  if (isNonEmptyString(answer)) {
    const name = answer.trim()
    return TOOL_NAME_RE.test(name) ? name : null
  }
  if (!isPlainObject(answer)) return null
  for (const key of ['tool', 'toolName', 'name', 'choice']) {
    if (isNonEmptyString(answer[key])) {
      const name = answer[key].trim()
      if (TOOL_NAME_RE.test(name)) return name
    }
  }
  return null
}

function argumentsFromEntry(entry) {
  if (!isPlainObject(entry)) return {}
  const args = entry.arguments ?? entry.args
  if (isPlainObject(args)) return { ...args }
  return {}
}

/**
 * Tham so da nho trong view cho mot tool. `view.toolArguments` do `view.js`
 * dung tu transcript: chi gom tham so cua lan goi THANH CONG gan nhat, da cat
 * do dai, va chi cho cac tool chi doc.
 */
function argumentsFromView(view, name) {
  if (!isPlainObject(view)) return {}
  const table = view.toolArguments
  if (!isPlainObject(table)) return {}
  const key = name.toLowerCase()
  if (!Object.hasOwn(table, key)) return {}
  const args = table[key]
  if (!isPlainObject(args)) return {}
  return { ...args }
}

/**
 * Tham so BAT BUOC cua tung tool.
 *
 * Chi khai bao nhung tool ta chac chan. Tool khong co trong bang nay duoc coi
 * la "khong bat buoc tham so", va host se tu bao loi neu sai — do la viec cua
 * host, khong phai cua cerebellum.
 *
 * Ly do ton tai: ban dau `pickToolCall` luon tra `arguments: {}`, nen mot route
 * `direct` cho `read` se phat ra `read({})` va tool that bai ngay lan dau. Do
 * la mot tool-call luon hong, khong phai mot quyet dinh.
 */
const REQUIRED_ARGS = new Map([
  ['read', ['file_path']],
  ['write', ['file_path', 'content']],
  ['edit', ['file_path', 'old_string', 'new_string']],
  ['grep', ['pattern']],
  ['glob', ['pattern']],
  ['web_search', ['queries']],
  ['web_fetch', ['url']],
])

/** Khoa bat buoc co mat nhung duoc phep la chuoi rong. */
const MAY_BE_EMPTY = new Set(['content', 'new_string'])

function hasNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * Tool-call chi hop le khi moi tham so bat buoc co mat va khac rong.
 *
 * Hai dieu quan trong:
 *
 * 1. Dung `Map`, khong dung object: `REQUIRED_ARGS['constructor']` se di theo
 *    prototype chain va tra ve `Object`, roi `.every` nem. Ten tool do
 *    `TOOL_NAME_RE` chap nhan, nen day la duong that, khong phai gia thuyet.
 * 2. Tool khong co trong bang thi **tu choi** (fail closed), khong phai chap
 *    nhan. Ta khong chung minh duoc mot call hop le thi khong phuc vu; phuc vu
 *    mot call chac chan hong con te hon.
 */
export function argumentsValid(name, args) {
  if (typeof name !== 'string' || name.length === 0) return false
  if (!isPlainObject(args)) return false
  const required = REQUIRED_ARGS.get(name)
  if (name === 'web_search') {
    const list = args.queries
    return (
      Array.isArray(list) &&
      list.length > 0 &&
      list.every((item) => typeof item === 'string' && item.trim().length > 0)
    )
  }
  if (required === undefined) return false
  return required.every((key) =>
    MAY_BE_EMPTY.has(key) ? typeof args[key] === 'string' : hasNonEmptyString(args[key]),
  )
}

/**
 * Cau hoi chon tool la cau hoi DAU TIEN trong mang `questions` (compile.js dat
 * no o index 0). `validate.js` danh khoa `answers` theo chi so cua mang, khong
 * theo id cau hoi, nen dap an cua no la `answers["0"]` - ca khi `answers` la
 * mang, hay la object khoa "0".."n".
 */
function toolChoiceAnswerOf(answers) {
  if (answers === null || typeof answers !== 'object') return null
  const first = answers[0]
  return isPlainObject(first) ? first : null
}

function pickRawToolCall(answers, view, summary) {
  const available = availableTools(view)

  if (isPlainObject(summary) && summary.hasPtc === true) {
    const ptc = findTool(available, 'run_code')
    if (ptc) return { name: ptc, arguments: {} }
    if (available.length === 0) return { name: 'run_code', arguments: {} }
  }

  const entry = toolChoiceAnswerOf(answers)
  if (entry === null) return null
  const candidate = toolCandidateFromAnswer(answerValueOf(entry))
  if (!candidate) return null
  const matched = findTool(available, candidate)
  if (!matched) return null
  // `arguments` nam tren entry hoac trong payload cua no; ca hai deu khong
  // nam tren chuoi `choice`. Doc qua `answerValueOf` se nhan ve chuoi ten tool
  // va lam mat tham so. Neu L0 khong dua tham so, dung tham so cua lan goi
  // thanh cong gan nhat trong transcript.
  const supplied = argumentsFromEntry(entry)
  const args = Object.keys(supplied).length > 0 ? supplied : argumentsFromView(view, matched)
  return { name: matched, arguments: args }
}

function unwrapAnswers(answers) {
  if (isPlainObject(answers) && Array.isArray(answers.answers)) return answers.answers
  return answers
}

/** Confidence cua cau chon tool. Khong phai so huu han trong [0,1] thi null. */
function confidenceOf(answers) {
  const entry = toolChoiceAnswerOf(answers)
  if (entry === null) return null
  const value = entry.confidence
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value < 0 || value > 1) return null
  return value
}

/** Ten lua chon cua cau chon tool, doc thang chuoi `choice` (khong doan). */
function choiceNameOf(answers) {
  const entry = toolChoiceAnswerOf(answers)
  if (entry === null) return null
  const value = entry.choice ?? entry.value ?? entry.tool
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * L0 co noi "khong dung tool nao" khong.
 *
 * AGH cho Jev chon tra loi thay vi goi tool; ta cho L0 lam dieu do bang mot
 * lua chon rieng trong criteria. Khop khong phan biet hoa/thuong va ca dang
 * gach noi/gach duoi.
 */
function isAbstain(choice) {
  if (typeof choice !== 'string') return false
  const key = choice.trim().toLowerCase().replace(/\s+/g, '_')
  return ABSTAIN_CHOICES.includes(key) || ABSTAIN_CHOICES.includes(key.replace(/_/g, '-'))
}

/** Chenh lech giua hai xac suat cao nhat. Thieu du lieu thi null. */
function ambiguityGap(answers) {
  const entry = toolChoiceAnswerOf(answers)
  if (entry === null) return null
  const probabilities = entry.probabilities
  if (!isPlainObject(probabilities)) return null
  const values = Object.values(probabilities).filter(
    (value) => typeof value === 'number' && Number.isFinite(value),
  )
  if (values.length < 2) return null
  values.sort((a, b) => b - a)
  return values[0] - values[1]
}

/** Ghi ra ngoai: tool co class network/shell/edit, hoac nam trong nhom do. */
const EXTERNAL_WRITE_TOOLS = new Set([
  'web_fetch',
  'web_search',
  'write',
  'edit',
  'pwsh',
  'shell',
  'run_code',
])

function isExternalWrite(name, summary) {
  if (EXTERNAL_WRITE_TOOLS.has(String(name).toLowerCase())) return true
  if (!isPlainObject(summary)) return false
  const classes = Array.isArray(summary.classes) ? summary.classes : []
  return classes.some((name) => name === 'network' || name === 'shell' || name === 'edit')
}

/**
 * Ba cong cua issue #25, tra ve mot quyet dinh `clarify` neu bi chan, hoac null
 * neu duoc phep phuc vu.
 *
 * Thu tu: ABSTAIN -> GHI NGOAI / NGUONG THAP -> MO HO -> LAP -> TOOL BI VO
 * HIEU -> TRAN KHONG TIEN.
 *
 * ABSTAIN dung dau tien vi no la y dinh cua L0, khong phai mot phep do: L0 noi
 * "khong dung tool" thi khong doc confidence nua, va mot call confidence 0.01
 * chon "none" duoc ghi la ABSTAIN chu khong phai LOW_CONFIDENCE.
 *
 * GHI NGOAI truoc MO HO va truoc NGUONG THUONG: mot call ghi ra ngoai voi
 * confidence 0.55 phai bi chan vi thieu nguong 0.6, khong phai vi "mo ho".
 *
 * KHONG cam lap blanket: chi chan khi cung tool VA cung tham so da chay du so
 * lan. `grep` hai lan voi pattern khac nhau la hop le va van duoc phuc vu.
 */
function safetyGate(answers, view, summary, toolCall) {
  const choice = choiceNameOf(answers)

  // (b) L0 abstain: hop le, khong phai loi, va khong bao gio thanh tool-call.
  if (isAbstain(choice) || isAbstain(toolCall.name)) {
    return decision('clarify', REASONS.abstain)
  }

  const confidence = confidenceOf(answers)

  // confidence khong doc duoc thi khong duoc coi la 1.0 — fail closed.
  if (confidence === null) return decision('clarify', REASONS.lowConfidence)

  // (a) nguong: ghi ra ngoai can externalWriteMin, con lai can escalate.
  const floor = isExternalWrite(toolCall.name, summary)
    ? CONFIDENCE.externalWriteMin
    : CONFIDENCE.escalate
  if (confidence < floor) {
    return decision(
      'clarify',
      isExternalWrite(toolCall.name, summary) ? REASONS.lowConfidenceExternalWrite : REASONS.lowConfidence,
    )
  }

  // Mo ho: hai lua chon dau qua sat nhau thi du confidence tren giay.
  const gap = ambiguityGap(answers)
  if (gap !== null && gap < CONFIDENCE.ambiguityGate) {
    return decision('clarify', REASONS.ambiguous)
  }

  // (c) lap: cung tool + cung tham so da chay du DUPLICATE_CALL_LIMIT lan.
  // So bang `callKey` (hash) chu khong bang tham so nguyen van: view khong giu
  // tham so, vi view di vao `state` gui L0 va vao log.
  const history = Array.isArray(view.toolCallHistory) ? view.toolCallHistory : []
  const callKey = hashCallKey(toolCall.name, toolCall.arguments)
  const same = history.filter(
    (entry) => isPlainObject(entry) && entry.callKey === callKey,
  ).length
  if (same >= DUPLICATE_CALL_LIMIT) {
    return decision('clarify', REASONS.duplicate)
  }

  // Tool bi vo hieu sau INVALID_DISABLE_LIMIT lan loi LIEN TIEP.
  // `consecutiveErrors` la Map, khong phai object thuong — `isPlainObject` se
  // tra false va bo qua ca cong nay. Kiem bang `instanceof` + `get` cho chac.
  const errors = view.consecutiveErrors
  if (errors instanceof Map) {
    const streak = errors.get(toolCall.name)
    if (typeof streak === 'number' && streak >= INVALID_DISABLE_LIMIT) {
      return decision('clarify', REASONS.toolDisabled)
    }
  }

  // Tran khong tien: qua nhieu buoc lien tiep khong co quan sat moi.
  const streak = view.noProgressStreak
  if (typeof streak === 'number' && streak >= NO_PROGRESS_LIMIT) {
    return decision('clarify', REASONS.noProgress)
  }

  return null
}

/**
 * Hash cua (ten, tham so) — dung CHUNG voi `view.js` qua `callKeyOf`.
 * Khong tu viet lai cong thuc: hai noi lech nhau thi cong lap khong bao gio
 * khop va tro thanh code chet (dung loi da gap khi viet song song).
 */
/**
 * Hash cua (ten, tham so) — dung CHUNG voi `view.js` qua `callKeyOf`.
 * Khong tu viet lai cong thuc: hai noi lech nhau thi cong lap khong bao gio
 * khop va tro thanh code chet (dung loi da gap khi viet song song).
 */
function hashCallKey(name, args) {
  return callKeyOf(name, args)
}

/**
 * Quyet dinh buoc tiep theo.
 *
 * Khong bao gio nem: moi dau vao, ke ca rac, deu tra ve mot object co
 * `kind` hop le. `direct` luon kem `toolCall` co name khac rong va arguments
 * la object; khong co cau tra loi chon tool thi khong tra `direct`.
 *
 * @param {unknown} answers cau tra loi L0; cau chon tool la answers["0"]
 * @param {unknown} view { sessionId, turn, step, toolNames, lastToolName, toolArguments, lastRole, messageCount, hasUserText }
 * @param {unknown} summary { classes, counts, hasRunCode, hasPtc }
 * @returns {{kind: string, reason: string, toolCall: object|null}}
 */
export function routeDecision(answers, view, summary) {
  try {
    const rawAnswers = unwrapAnswers(answers)
    const safeView = isPlainObject(view) ? view : {}
    const safeSummary = isPlainObject(summary) ? summary : {}

    if (!hasAnswers(rawAnswers) || turnEnded(safeView.turn)) {
      return decision('stop', REASONS.stop)
    }

    // Chi con van ban nguoi dung chua xu ly moi passthrough. "Tool vua tra
    // ket qua" khong duoc dua vao day: no dung khi BAT KY tool nao tra ket
    // qua, trong khi contract chi muon passthrough khi tool tra LOI — va
    // `view` khong co tin hieu loi. Neu can, them truong do vao `view` truoc.
    if (hasPendingUserText(safeView)) {
      return decision('passthrough', REASONS.passthrough)
    }

    if (hasMissingMandatoryAnswer(rawAnswers)) {
      return decision('clarify', REASONS.clarify)
    }

    if (hasHeavyClass(safeSummary) && messageCountAbove(safeView.messageCount, DELEGATE_MESSAGE_THRESHOLD)) {
      return decision('delegate', REASONS.delegate)
    }

    const toolCall = pickRawToolCall(rawAnswers, safeView, safeSummary)
    if (toolCall === null) return decision('clarify', REASONS.clarify)

    // Ba cong cua issue #25. Thu tu first-win: false -> true (bảo thủ hơn).
    const gate = safetyGate(rawAnswers, safeView, safeSummary, toolCall)
    if (gate !== null) return gate

    return decision('direct', REASONS.direct, toolCall)
  } catch (error) {
    // Loi noi bo KHONG duoc giong mot clarify binh thuong. Truoc day cho nay
    // la `catch {}` khong bat bien, nen mot loi noi bo tro thanh `clarify` ma
    // khong ai phan biet duoc.
    //
    // Van tra `clarify` de khong giet ca turn (agent loop khong retry). Nhung
    // viec GOI LOI o day khong duoc tu nem: mot object loi doc ac (getter
    // `message` nem, `toString` nem) se lam chinh khoi catch nem tiep, va the
    // la ta doi mot `clarify` lay mot exception — te hon truoc. Doc trong mot
    // try long, va bo qua moi thu khong doc duoc.
    return decision('clarify', `${INTERNAL_ERROR_PREFIX} ${safeErrorMessage(error)}`)
  }
}

/**
 * Mo ta mot gia tri da nem, khong bao gio nem.
 *
 * Cat 200 KY TU (khong phai byte) de log khong bi day boi mot thong diep khong
 * lo; 200 la du de doc ra loi that.
 *
 * Sentinel: khi khong doc duoc gi, tra ve mot chuoi ma mot message THAT khong
 * the tao ra duoc, vi no chua so thu tu do CHINH module nay tang — va chuoi
 * sentinel phai NGAN HON 200 de khong bi `slice` cat mat so do (ban dau toi de
 * no dai hon, nen mot message chep lai nguyen van van trung). Ban dau toi dung
 * '<khong doc duoc loi>', ma mot `new Error('<khong doc duoc loi>')` that cho
 * ra reason y het (rv31 F6).
 */
let unreadableSeq = 0

function unreadableMarker() {
  unreadableSeq += 1
  return `[[unreadable#${unreadableSeq}]]`
}

function safeErrorMessage(error) {
  let detail = ''
  try {
    const raw = error?.message ?? error
    detail = String(raw)
  } catch {
    // Getter `message` nem, hoac `toString` nem: khong con cach doc nao khac.
    return unreadableMarker()
  }
  return detail.slice(0, 200)
}
