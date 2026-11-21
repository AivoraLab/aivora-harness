/**
 * Test khoá HOP DONG WIRE that cua L0 (issue #24).
 *
 * Nguon su that: `GET https://api.typesafe.ai/openapi.json` v0.2.0, schema
 * `SystemOneRequest` -> `questions` -> `Question` (union theo field `type`):
 *
 *   choice: criteria la OBJECT { ten: mo ta }, 1..255 khoa
 *   score : criteria la ARRAY mo ta cac muc, 1..10 phan tu
 *   noul  : khong co criteria
 *
 * Test nay co tinh khoa dung dinh dang OpenAPI, khong khoa "lam cho 422 bien
 * mat". Neu L0 doi hop dong thi phai sua o day truoc.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileQuestions } from '../../src/cerebellum/compile.js'
import { buildView } from '../../src/cerebellum/view.js'
import { toolSummary } from '../../src/cerebellum/profiles.js'
import { toWireQuestions, toWireQuestionsMaybe, toWireQuestion, WIRE_TYPES, TOOL_DESCRIPTIONS } from '../../src/jev/wire-shape.js'

function questionsFor(messages, tools) {
  const view = buildView({ messages, tools, sessionId: 's-wire' })
  const summary = toolSummary(view.toolNames)
  return { compiled: compileQuestions(view, summary), view, summary }
}

const READ_TOOLS = ['read', 'grep', 'glob']

test('tool descriptions separate known-file, content-search, path-search, web-discovery, and known-URL retrieval', () => {
  assert.match(TOOL_DESCRIPTIONS.read, /known.*file.*path/i)
  assert.match(TOOL_DESCRIPTIONS.read, /not.*discover/i)
  assert.match(TOOL_DESCRIPTIONS.grep, /contents/i)
  assert.match(TOOL_DESCRIPTIONS.grep, /not.*file paths/i)
  assert.match(TOOL_DESCRIPTIONS.glob, /file paths/i)
  assert.match(TOOL_DESCRIPTIONS.glob, /not.*contents/i)
  assert.match(TOOL_DESCRIPTIONS.web_search, /discover/i)
  assert.match(TOOL_DESCRIPTIONS.web_search, /candidate results/i)
  assert.match(TOOL_DESCRIPTIONS.web_fetch, /specific known URL/i)
  assert.match(TOOL_DESCRIPTIONS.web_fetch, /does not discover/i)
  assert.match(TOOL_DESCRIPTIONS.read, /file_path/i)
  assert.match(TOOL_DESCRIPTIONS.grep, /pattern/i)
  assert.match(TOOL_DESCRIPTIONS.glob, /pattern/i)
  assert.match(TOOL_DESCRIPTIONS.web_search, /queries/i)
  assert.match(TOOL_DESCRIPTIONS.web_fetch, /\burl\b/i)
})

test('none description distinguishes discovery from unsupported action completion', () => {
  assert.match(TOOL_DESCRIPTIONS.none, /remaining action/i)
  assert.match(TOOL_DESCRIPTIONS.none, /search is not email delivery/i)
})
const oneUserMessage = [
  { role: 'user', content: [{ type: 'text', text: 'doc file package.json' }] },
]

test('cau hoi chon tool mang type=choice va criteria la OBJECT', () => {
  const { compiled } = questionsFor(oneUserMessage, READ_TOOLS)
  const wire = toWireQuestions(compiled)
  const first = wire['0']

  assert.ok(first, 'phai co cau hoi o khoa "0"')
  assert.equal(first.type, 'choice')
  assert.equal(typeof first.criteria, 'object')
  assert.equal(Array.isArray(first.criteria), false, 'criteria cua choice khong duoc la mang')
  // Moi ten tool trong criteria phai la mot khoa cua object, cong `none` la
  // lua chon abstain cua issue #25 (luon o cuoi).
  assert.deepEqual(Object.keys(first.criteria).sort(), ['glob', 'grep', 'none', 'read'])
})

test('moi criteria cua choice la object khong rong, 1..255 khoa', () => {
  const { compiled } = questionsFor(oneUserMessage, READ_TOOLS)
  const wire = toWireQuestions(compiled)
  const first = wire['0']

  const keys = Object.keys(first.criteria)
  assert.ok(keys.length >= 1)
  assert.ok(keys.length <= 255)
  for (const key of keys) {
    assert.equal(typeof first.criteria[key], 'string')
    assert.ok(first.criteria[key].trim().length > 0, `mo ta cua "${key}" khong duoc rong`)
  }
})

test('cau hoi khong phai choice mang type=score va criteria la ARRAY', () => {
  const { compiled } = questionsFor(oneUserMessage, READ_TOOLS)
  const wire = toWireQuestions(compiled)
  // Cau 0 la tool-choice; phan con lai khong co criteria -> score.
  const rest = Object.keys(wire).filter((key) => key !== '0')
  assert.ok(rest.length > 0, 'phai co it nhat mot cau score')

  for (const key of rest) {
    const question = wire[key]
    assert.equal(question.type, 'score', `cau ${key} phai la score`)
    assert.ok(Array.isArray(question.criteria), `criteria cua score (${key}) phai la mang`)
    assert.ok(question.criteria.length >= 1)
    assert.ok(question.criteria.length <= 10, 'OpenAPI: score criteria toi da 10 phan tu')
  }
})

test('moi cau hoi co instructions la string khong rong, va co type hop le', () => {
  const { compiled } = questionsFor(oneUserMessage, READ_TOOLS)
  const wire = toWireQuestions(compiled)

  for (const [key, question] of Object.entries(wire)) {
    assert.ok(WIRE_TYPES.includes(question.type), `type cua ${key} phai thuoc ${WIRE_TYPES}`)
    assert.equal(typeof question.instructions, 'string')
    assert.ok(question.instructions.trim().length > 0, `instructions cua ${key} khong duoc rong`)
    assert.equal(
      Object.hasOwn(question, 'id'),
      false,
      `cau ${key} khong duoc gui field "id" (L0 nhan khoa o lop questions)`,
    )
    assert.equal(
      Object.hasOwn(question, 'text'),
      false,
      `cau ${key} khong duoc gui field "text" (L0 doc instructions)`,
    )
  }
})

test('khi danh sach tool rong, khong co cau choice nao', () => {
  const { compiled } = questionsFor(oneUserMessage, [])
  const wire = toWireQuestions(compiled)
  const types = Object.values(wire).map((question) => question.type)
  assert.equal(types.includes('choice'), false)
  assert.ok(types.every((type) => type === 'score'))
})

// Hoi quy tu review rv26 tren PR #26: ham moi idempotent cho `choice` nhung
// KHONG cho `score`. Goi lan hai tren mot cau score doc `criteria:
// ['no','unclear','yes']` nhu ten lua chon va bien no thanh `choice` cua cac
// "tool" ten `no`/`unclear`/`yes`. L0 van tra 200 nen day la hong ngam.
test('toWireQuestion idempotent ca cho score (rv26)', () => {
  const internal = { id: 'q-1', text: 'co phai buoc dau khong?' }
  const once = toWireQuestion(internal)
  const twice = toWireQuestion(once)
  const thrice = toWireQuestion(twice)

  assert.equal(once.type, 'score')
  assert.equal(twice.type, 'score', 'lan hai khong duoc bien score thanh choice')
  assert.equal(thrice.type, 'score')
  assert.deepEqual(twice, once)
  assert.deepEqual(thrice, once)
})

test('toWireQuestion idempotent cho choice sau khi da co mo ta (rv26)', () => {
  const once = toWireQuestion({ id: 't', text: 'chon tool', criteria: ['read', 'grep'] })
  const twice = toWireQuestion(once)
  assert.equal(twice.type, 'choice')
  assert.deepEqual(twice, once, 'khong duoc doi mo ta da co')
  assert.equal(twice.criteria.read, once.criteria.read)
})

// Hoi quy rv26: `criteria['__proto__'] = ...` tren object thuong bi dot di,
// cho ra `{}` — payload khong gui duoc (OpenAPI minProperties: 1).
test('ten tool la __proto__ van sinh khoa that va khong o nhiem prototype (rv26)', () => {
  const wire = toWireQuestion({ id: 'p', text: 't', criteria: ['__proto__', 'read'] })
  assert.equal(wire.type, 'choice')
  assert.deepEqual(Object.keys(wire.criteria).sort(), ['__proto__', 'read'])
  assert.equal(Object.prototype.hasOwnProperty.call(wire.criteria, '__proto__'), true)
  // Object.prototype khong bi ban.
  assert.deepEqual(Object.keys({}), [])
  assert.equal({}.polluted, undefined)
})

test('ten tool trung prototype (constructor/toString) khong lay mo ta cua Object', () => {
  const wire = toWireQuestion({ id: 'x', text: 't', criteria: ['constructor'] })
  assert.equal(wire.type, 'choice')
  assert.equal(typeof wire.criteria.constructor, 'string')
  assert.ok(!wire.criteria.constructor.includes('native code'))
})

// Hoi quy rv26 vong hai (F1): nhanh pass-through chep thang criteria cua cau
// `score` da co `type`, nen mot danh sach 12 hay 50 muc di thang len L0 va bi
// tra 422 `too_long` (OpenAPI: 1..10). Dung la loai loi PR nay sinh ra de diet.
test('score da co type van bi cat ve 1..10 (rv26 F1)', () => {
  for (const n of [12, 50]) {
    const criteria = Array.from({ length: n }, (_, i) => `level-${i}`)
    const wire = toWireQuestion({ type: 'score', instructions: 'x', criteria })
    assert.equal(wire.type, 'score')
    // Phai la thang do mac dinh, KHONG phai ban cat cut cua danh sach dai:
    // ban cat vua qua 10 muc vua sai ngu nghia, va L0 tra 422 vi the.
    assert.deepEqual(
      wire.criteria,
      ['no', 'unclear', 'yes'],
      `n=${n}: danh sach ngoai 1..10 phai dung thang do mac dinh`,
    )
  }
  for (const n of [0, 1, 3, 10]) {
    const criteria = Array.from({ length: n }, (_, i) => `level-${i}`)
    const wire = toWireQuestion({ type: 'score', instructions: 'x', criteria })
    assert.equal(wire.type, 'score')
    assert.ok(wire.criteria.length >= 1, `n=${n} phai co it nhat 1 muc`)
    assert.ok(wire.criteria.length <= 10, `n=${n} phai con toi da 10 muc`)
  }
})

// Hoi quy rv26 vong hai (F2): ban sua `__proto__` tung bi vo hieu khi cat con
// 255 khoa, vi buoc cat dung gan thuong. Ket qua: mat mot lua chon va mat khoa.
test('cat con 255 khoa van giu ten __proto__ (rv26 F2)', () => {
  const names = ['__proto__', ...Array.from({ length: 300 }, (_, i) => `tool-${i}`)]
  const wire = toWireQuestion({ id: 'x', text: 't', criteria: names })
  assert.equal(wire.type, 'choice')
  assert.equal(Object.keys(wire.criteria).length, 255)
  assert.equal(Object.prototype.hasOwnProperty.call(wire.criteria, '__proto__'), true)
  assert.deepEqual(Object.keys({}), [])
})

test('toWireQuestions giu thu tu va danh khoa theo chi so "0".."n"', () => {
  const { compiled } = questionsFor(oneUserMessage, READ_TOOLS)
  const wire = toWireQuestions(compiled)

  assert.deepEqual(Object.keys(wire), compiled.map((_, index) => String(index)))
})

// Hoi quy: bug that bat duoc khi noi vao `index.js`. `toWireQuestionsMaybe`
// nhan object tu ben goi (da la dang wire) roi goi lai `toWireQuestion`; khi do
// `criteria` da la OBJECT, va mot ban sua truoc da coi no la "khong co criteria"
// nen bien cau `choice` thanh `score` — khong loi, chi hong ngam.
test('toWireQuestion la idempotent: goi lai tren cau da o dang wire khong doi choice thanh score', () => {
  const choice = { id: 'op', text: 'chon mot', criteria: ['read', 'write'] }
  const once = toWireQuestion(choice)
  assert.equal(once.type, 'choice')

  const twice = toWireQuestion(once)
  assert.equal(twice.type, 'choice', 'goi lai khong duoc bien choice thanh score')
  assert.deepEqual(Object.keys(twice.criteria).sort(), ['read', 'write'])
  assert.deepEqual(twice, once)
})

test('toWireQuestionsMaybe giu khoa cua ben goi khi dau vao la object', () => {
  const wire = toWireQuestionsMaybe({
    op: { type: 'choice', instructions: 'x', criteria: { a: 'A', b: 'B' } },
  })
  assert.deepEqual(Object.keys(wire), ['op'])
  assert.equal(wire.op.type, 'choice')
  assert.deepEqual(Object.keys(wire.op.criteria).sort(), ['a', 'b'])
})

test('toWireQuestionsMaybe nhan mang va danh khoa theo chi so', () => {
  const wire = toWireQuestionsMaybe([
    { id: 'tool-choice', text: 'chon tool', criteria: ['read', 'grep'] },
    { id: 'q-abc', text: 'co phai buoc dau khong?' },
  ])
  assert.deepEqual(Object.keys(wire), ['0', '1'])
  assert.equal(wire['0'].type, 'choice')
  assert.equal(wire['1'].type, 'score')
})

// Hoi quy: diem duyet voi L0 THAT (issue #24). Bay cau `score` deu co
// `criteria` la mang mo ta cac muc (['no','unclear','yes']). Neu `validate.js`
// coi mang do la lua chon thi mot dap an `score` — L0 tra `score` la so, khong
// co `choice` — se bi kiem nhu `choice` va nem `"1".choice not in criteria`.
// Moi request deu that bai du hop dong wire da dung.
test('cau score gui di co criteria la mang mo ta, va validate khong doi choice', async () => {
  const { validateAnswers } = await import('../../src/jev/validate.js')
  const { compiled } = questionsFor(oneUserMessage, READ_TOOLS)
  const wire = toWireQuestions(compiled)

  // Dung hinh dang phan hoi that cua L0 (jev-1.14.0): choice co probabilities,
  // score co `score` la so va KHONG co choice.
  const answers = {}
  for (const [key, question] of Object.entries(wire)) {
    if (question.type === 'choice') {
      const names = Object.keys(question.criteria)
      const probabilities = {}
      for (const name of names) probabilities[name] = 1 / names.length
      answers[key] = { type: 'choice', choice: names[0], confidence: 0.5, probabilities }
    } else {
      answers[key] = { type: 'score', score: 1.5, confidence: 0.5 }
    }
  }

  const validated = validateAnswers({ answers, usage: {} }, wire)
  assert.equal(typeof validated.answers['0'].choice, 'string')
  for (const [key, question] of Object.entries(wire)) {
    if (question.type === 'score') {
      assert.equal(
        Object.hasOwn(validated.answers[key], 'choice'),
        false,
        `cau score ${key} khong duoc co choice`,
      )
    }
  }
})
