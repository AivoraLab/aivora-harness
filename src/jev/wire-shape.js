/**
 * wire-shape.js — doi cau hoi noi bo sang hop dong wire THAT cua L0 (issue #24).
 *
 * Vi sao can file nay: `compile.js` sinh cau hoi theo dang noi bo
 * `{ id, text, criteria?: string[] }`. L0 khong nhan dang do. Theo
 * `GET https://api.typesafe.ai/openapi.json` v0.2.0, `questions` la object
 * `{ name: Question }` va `Question` la union theo field `type`:
 *
 *   choice: { type:'choice', instructions, criteria: { ten: mo ta } }  // OBJECT
 *   score : { type:'score',  instructions, criteria: [mo ta, ...] }    // ARRAY 1..10
 *   noul  : { type:'noul',   instructions }                            // khong criteria
 *
 * Do that voi khoa that: gui `criteria: ['read','grep']` cho ra 422
 * `Input should be a valid dictionary`; gui object thi 200 va tra loi.
 *
 * Nguyen tac:
 * - File nay KHONG doi `compile.js`. Noi bo van dung mang chuoi (route.js doc
 *   mang do); chi lop wire doi sang object.
 * - Mo ta tung tool nam o MOT cho (TOOL_DESCRIPTIONS) de cau hoi on dinh:
 *   doi mo ta la doi noi dung gui L0, nen phai la thay doi co y.
 * - Tool khong co mo ta dung ten lam mo ta (OpenAPI cho phep: "A choice without
 *   a description is interpreted by its name alone"). Nhung voi don dep thi ghi
 *   ro khong co mo ta, de nguoi doc log biet.
 */

/** Type hop le theo `Question` union cua OpenAPI. */
export const WIRE_TYPES = Object.freeze(['choice', 'score', 'noul', 'box'])

/**
 * Mo ta ngan cho tung tool. Day la phan duy nhat "them thong tin" so voi cau
 * hoi noi bo, vi OpenAPI doi criteria la { ten: mo ta }.
 *
 * Viet theo dang "lam gi", khong viet theo dang "khi nao dung" — L0 doc
 * `instructions` de biet viec can lam, va criteria de biet lua chon.
 */
export const TOOL_DESCRIPTIONS = Object.freeze({
  read: 'Read text or structured content from a known, specific file path. Required argument: file_path; offset and limit are optional. Use when the target path is already known; do not use it to discover filenames or search across many files.',
  grep: 'Search the contents of files for a text or regular-expression pattern, returning matching lines and locations. Required argument: pattern; path and include are optional. Use for questions about text inside files, not to find file paths by name.',
  glob: 'Find file paths by a glob pattern, such as locating files by name, directory, or extension. Required argument: pattern; path is optional. Use to discover paths, not to search file contents.',
  web_search: 'Discover web pages or current information by sending one or more queries. Required argument: queries, an array of search strings. It returns candidate results and URLs, not the full contents of a specific page.',
  web_fetch: 'Retrieve the contents from a specific known URL using HTTP(S). Required argument: url. Use when the user supplies a URL or a prior search result provides one; it does not discover pages or current facts by itself.',
  // Lua chon abstain (compile.js). Mo ta phai CHAT: ban dau viet "choose this
  // when no tool should run", va L0 chon no 14/28 lan (issue #25) — bien no
  // thanh cho tron khi khong chac, ke ca khi mot tool ro rang ap dung.
  // Nay chi cho phep hai truong hop da xong, va noi ro "khong chac" KHONG phai
  // ly do chon none.
  none: 'Select ONLY if one of these two is true: (a) the user request has already been fully answered, or (b) none of the listed tools can do anything relevant and the remaining action cannot be performed by any listed tool. An earlier search does not complete email delivery; search is not email delivery. Do not select it because you are unsure which tool fits.',
})

/**
 * Mo ta cho mot lua chon.
 *
 * Thu tu: mo ta da co (dang wire) -> bang TOOL_DESCRIPTIONS -> ten tu tao.
 * `hasOwn` de ten nhu `constructor`/`toString` khong lay trung prototype.
 */
function describeTool(name, existing) {
  if (typeof existing === 'string' && existing.trim() !== '') return existing
  if (Object.hasOwn(TOOL_DESCRIPTIONS, name)) {
    const known = TOOL_DESCRIPTIONS[name]
    if (typeof known === 'string' && known.trim() !== '') return known
  }
  return `Run the ${name} tool.`
}

/**
 * Score question can criteria la mang mo ta cac muc.
 *
 * Cau hoi noi bo la cau hoi "co/khong/dung roi" dai dang van xuoi. L0 chi can
 * mot thang do de tra `value`; ba muc la du va nam trong gioi han 1..10 cua
 * OpenAPI.
 */
/**
 * Score question can criteria la mang mo ta cac muc (1..10).
 *
 * Ba muc: cau hoi noi bo la cau "co/khong", nen thang do khong/khong ro/co la
 * dung ngu nghia. OpenAPI gioi han 1..10.
 */
const SCORE_LEVELS = Object.freeze(['no', 'unclear', 'yes'])

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(question) {
  if (!isPlainObject(question)) return ''
  // `text` la dang noi bo; `instructions` la dang wire. Nhan ca hai de ham nay
  // an toan khi duoc goi hai lan (xem toWireQuestionsMaybe).
  const text = typeof question.text === 'string' ? question.text : question.instructions
  return typeof text === 'string' ? text : ''
}

function criteriaOf(question) {
  const criteria = isPlainObject(question) ? question.criteria : undefined
  // Chi MANG CHUOI moi la lua chon cua cau `choice`. Mang object la mo ta cac
  // muc cua `score` (SCORE_LEVELS) — coi no la lua chon se gui cau `choice`
  // sai, va L0 tra `score` la so -> khong co `choice` -> INVALID_PROPOSAL.
  if (Array.isArray(criteria)) {
    if (!criteria.every((name) => typeof name === 'string')) return []
    return criteria.filter((name) => name !== '')
  }
  // Da la object { ten: mo ta } — dang wire. Go qua lan hai (toWireQuestionsMaybe
  // nhan object tu ben goi, roi toWireQuestion lai) se bien mot cau `choice`
  // thanh `score` ma khong bao loi. Nhan thang de phep doi la idempotent.
  if (isPlainObject(criteria)) {
    return Object.keys(criteria)
  }
  return []
}

/**
 * Mot cau hoi noi bo -> mot cau hoi wire.
 *
 * Co `criteria` mang chuoi khong rong -> `choice` voi criteria la object.
 * Khong co -> `score` voi criteria la mang mo ta muc.
 *
 * IDEMPOTENT cho ca `choice` lan `score`: goi lai tren cau da o dang wire phai
 * tra ve y nguyen. Ban dau chi dung cho `choice`; voi `score`, lan goi thu hai
 * doc `criteria: ['no','unclear','yes']` nhu ten lua chon va bien no thanh
 * `choice` cua cac "tool" ten `no`/`unclear`/`yes`. Loi nay KHONG gay loi —
 * L0 van tra 200 — nen no la loai hong ngam: sai ma im lang.
 * (rv26 bat duoc khi review PR #26.)
 *
 * `id` va `text` KHONG duoc gui: L0 nhan khoa o lop `questions`, va doc noi
 * dung tu `instructions`. Gui `id` thua chi lam nhieu payload.
 *
 * @param {object} question { id, text, criteria?: string[] }
 * @returns {object} cau hoi theo hop dong L0
 */
export function toWireQuestion(question) {
  const instructions = textOf(question)

  // Cau da o dang wire thi tra ve y nguyen. Day la dieu kien de ham nay
  // idempotent: khong co no, mot cau `score` o lan goi thu hai bi doc
  // `criteria: ['no','unclear','yes']` nhu ten lua chon va thanh `choice`.
  if (isPlainObject(question) && WIRE_TYPES.includes(question.type)) {
    const typed = question.type
    if (typed === 'choice') {
      const criteria = isPlainObject(question.criteria) ? question.criteria : {}
      const names = Object.keys(criteria)
      if (names.length > 0) {
        // Giu mo ta da co; chi bo sung ten chua co mo ta.
        const filled = {}
        for (const name of names) {
          const description = describeTool(name, criteria[name])
          Object.defineProperty(filled, name, {
            value: description,
            enumerable: true,
            configurable: true,
            writable: true,
          })
        }
        return { type: 'choice', instructions, criteria: truncateCriteria(filled) }
      }
      return { type: 'score', instructions, criteria: [...SCORE_LEVELS] }
    }
    // score / noul / box: giu type. `score` phai co criteria mang 1..10 muc
    // (OpenAPI), nen cat dung gioi han thay vi gui thang: gui mot mang 12 muc
    // se bi L0 tra 422 `too_long`, tuc dung loai loi PR nay sinh ra de diet.
    // Rong/mat criteria cua `score` thi dung thang do mac dinh.
    const wire = { type: typed, instructions }
    if (typed === 'score') {
      const given = Array.isArray(question.criteria) ? question.criteria : []
      const levels = given.length >= 1 && given.length <= MAX_SCORE_LEVELS ? given : [...SCORE_LEVELS]
      wire.criteria = levels.slice(0, MAX_SCORE_LEVELS)
      if (wire.criteria.length === 0) wire.criteria = [...SCORE_LEVELS]
    } else if (Array.isArray(question.criteria)) {
      wire.criteria = [...question.criteria]
    }
    return wire
  }

  const names = criteriaOf(question)

  if (names.length > 0) {
    const criteria = buildCriteria(names)
    return { type: 'choice', instructions, criteria: truncateCriteria(criteria) }
  }

  return { type: 'score', instructions, criteria: [...SCORE_LEVELS] }
}

/** Gioi han cua `score.criteria` theo OpenAPI. */
const MAX_SCORE_LEVELS = 10

/**
 * OpenAPI: `choice.criteria` toi da 255 khoa.
 *
 * Phai dung `defineProperty` y nhu `buildCriteria`: gan thuong se dot mat khoa
 * `__proto__`, lam cau hoi mat mot lua chon VA vo hieu hoa ban sua o
 * `buildCriteria`. (rv26 bat duoc o vong hai.)
 */
function truncateCriteria(criteria) {
  const keys = Object.keys(criteria)
  if (keys.length <= 255) return criteria
  const kept = {}
  for (const key of keys.slice(0, 255)) {
    Object.defineProperty(kept, key, {
      value: criteria[key],
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return kept
}

/**
 * Dung object `{ten: mo ta}` cho criteria cua cau `choice`.
 *
 * Ghi tung khoa bang `Object.defineProperty` de ten `__proto__` van tao ra khoa
 * that (gán `obj['__proto__'] = x` tren object thuong chi doi prototype, khong
 * tao khoa), ma van giu object thuong cho moi ten khac — `deepEqual` va
 * `JSON.stringify` khong phai biet gi ve prototype null.
 */
function buildCriteria(names) {
  const criteria = {}
  for (const name of names) {
    Object.defineProperty(criteria, name, {
      value: describeTool(name),
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return criteria
}

/**
 * Cau hoi noi bo (mang) -> `questions` gui L0 (object khoa "0".."n").
 *
 * Khoa theo chi so la co y: `route.js:342-352` doc cau chon tool o
 * `answers["0"]`, va `compile.js` dat no o index 0. `validate.js` doc dap an
 * theo khoa cua object `questions` da gui, nen hai dau khop nhau.
 *
 * Cau hoi KHONG co trong object `questions` dang mang (vi du ben goi truyen
 * thang mot object khoa theo id) khong di qua ham nay — xem
 * `toWireQuestionsMaybe`.
 *
 * @param {object[]} questions
 * @returns {Record<string, object>}
 */
export function toWireQuestions(questions) {
  const list = Array.isArray(questions) ? questions : []
  const out = {}
  list.forEach((question, index) => {
    out[String(index)] = toWireQuestion(question)
  })
  return out
}

/**
 * Nhu `toWireQuestions`, nhung nhan ca hai dang dau vao.
 *
 * Ly do: `index.js` nhan `questions` tu `compileQuestions()` (mang, khoa theo
 * chi so). Nhung test service va ben goi khac co the truyen mot OBJECT da khoa
 * san theo id. Neu ta doi khoa id -> chi so thi dap an gia lap cua ho khong
 * khop, va do la mot phep doi hop dong khong ai yeu cau.
 *
 * Vay: mang -> khoa theo chi so ("0".."n"). Object -> giu nguyen khoa cua ben
 * goi, chi doi hinh dang tung cau hoi.
 *
 * @param {unknown} questions
 * @returns {Record<string, object>}
 */
export function toWireQuestionsMaybe(questions) {
  if (Array.isArray(questions)) return toWireQuestions(questions)
  if (!isPlainObject(questions)) return {}
  const out = {}
  for (const [key, question] of Object.entries(questions)) {
    out[key] = toWireQuestion(question)
  }
  return out
}
