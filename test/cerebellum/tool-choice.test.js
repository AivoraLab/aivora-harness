/**
 * Hop dong cau hoi chon tool (issue #15): compileQuestions -> validateAnswers
 * -> routeDecision, chay bang ba module that (khong mock).
 *
 * Ghim bon thu:
 *   1. Cau hoi chon tool la cau hoi DAU TIEN (index 0, khoa "0" trong answers).
 *      Neu ai doi thu tu, test do.
 *   2. Dap an that cua L0 ({choice, confidence, probabilities}) di qua
 *      validateAnswers va den routeDecision, kem `arguments` nam tren entry.
 *   3. `arguments` that (file_path) lam `argumentsValid` tra true — tuc cua
 *      phuc vu cho qua, khong phai mot test xanh rong.
 *   4. Giao rong (khong co tool chi doc nao) thi khong them cau hoi, va route
 *      khong duoc tra `direct`.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileQuestions } from '../../src/cerebellum/compile.js'
import { validateAnswers, ProposalError } from '../../src/jev/validate.js'
import { routeDecision, argumentsValid } from '../../src/cerebellum/route.js'
import { buildView } from '../../src/cerebellum/view.js'
import { toolSummary } from '../../src/cerebellum/profiles.js'
import { toWireQuestions } from '../../src/jev/wire-shape.js'

const TOOL_CHOICE_ID = 'tool-choice'

function scenario(overrides = {}) {
  const view = buildView({
    sessionId: 's1',
    turn: 2,
    step: 3,
    tools: [{ name: 'read' }, { name: 'grep' }, { name: 'pwsh' }],
    messages: [
      { role: 'user', content: 'read the file' },
      { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{}' }] },
      { role: 'tool', content: [{ type: 'tool-result', id: 'c1', content: 'ok' }] },
    ],
    ...overrides,
  })
  return { view, summary: toolSummary(view.toolNames) }
}

/** Xac suat tong ~1, argmax trung `choice`, dung bo khoa cua criteria. */
function probabilitiesFor(criteria, choice) {
  const rest = criteria.filter((name) => name !== choice)
  const each = rest.length === 0 ? 0 : 0.1 / rest.length
  return Object.fromEntries(
    criteria.map((name) => [name, name === choice ? (rest.length === 0 ? 1 : 0.9) : each]),
  )
}

/** Dap an L0 that: cau 0 la choice, cac cau con lai la score. */
function l0Answers(questions, { choice = null, args = undefined } = {}) {
  const criteria = questions[0].criteria
  const picked = choice ?? criteria[0]
  const answers = {}
  questions.forEach((question, index) => {
    if (index === 0) {
      const answer = {
        confidence: 0.92,
        choice: picked,
        probabilities: probabilitiesFor(criteria, picked),
      }
      if (args !== undefined) answer.arguments = args
      answers[String(index)] = answer
    } else {
      answers[String(index)] = { confidence: 0.9 }
    }
  })
  return answers
}

test('compile -> validate -> route: L0 chon duoc tool, arguments di den toolCall', () => {
  const { view, summary } = scenario()
  const questions = compileQuestions(view, summary)

  assert.equal(questions[0].id, TOOL_CHOICE_ID, 'cau chon tool phai dung o vi tri 0')
  assert.deepEqual(questions[0].criteria, ['read', 'grep', 'none'])

  const envelope = {
    answers: l0Answers(questions, { choice: 'read', args: { file_path: 'docs/DETAIL.md' } }),
  }
  const { answers } = validateAnswers(envelope, questions)

  assert.equal(answers['0'].choice, 'read')
  assert.deepEqual(answers['0'].arguments, { file_path: 'docs/DETAIL.md' })

  const route = routeDecision(answers, view, summary)
  assert.equal(route.kind, 'direct')
  assert.equal(route.toolCall.name, 'read')
  assert.deepEqual(route.toolCall.arguments, { file_path: 'docs/DETAIL.md' })
  assert.equal(
    argumentsValid(route.toolCall.name, route.toolCall.arguments),
    true,
    'cong phuc vu phai cho qua voi arguments that',
  )
})

test('cau hoi chon tool o vi tri 0 va criteria la giao voi danh sach chi doc', () => {
  const { view, summary } = scenario({ tools: [{ name: 'glob' }, { name: 'web_fetch' }, { name: 'write' }] })
  const questions = compileQuestions(view, summary)

  assert.equal(questions[0].id, TOOL_CHOICE_ID)
  // `none` luon o cuoi: la lua chon abstain cua issue #25, khong phai tool.
  assert.deepEqual(questions[0].criteria, ['glob', 'web_fetch', 'none'])
  assert.ok(!questions[0].criteria.includes('write'), 'tool ghi khong duoc vao criteria')
  assert.equal(questions.length, 9, 'them mot cau, khong cat cau nao')
})

test('"none" khong bao gio duoc gui di nhu mot tool that (issue #25)', () => {
  const { view, summary } = scenario({ tools: [{ name: 'glob' }, { name: 'web_fetch' }] })
  const questions = compileQuestions(view, summary)
  const wire = toWireQuestions(questions)

  // Cau 0 la choice; `none` phai co mat de L0 abstain duoc...
  assert.ok(Object.hasOwn(wire['0'].criteria, 'none'), 'none phai co trong criteria gui L0')
  // ...va mo ta phai noi ro do la "khong lam gi", khong phai ten mot tool.
  // Mo ta phai CHAT (issue #25): loc rieng hai truong hop cho phep va noi ro
  // "khong chac" KHONG phai ly do chon none — ban dau mai moi truong hop lo.
  assert.match(wire['0'].criteria.none, /already been fully answered/i)
  assert.match(wire['0'].criteria.none, /none of the listed tools can do anything/i)
  assert.match(wire['0'].criteria.none, /Do not select it because you are unsure/i)
  // Khong cau nao khac sinh ra lua chon none.
  for (const [key, question] of Object.entries(wire)) {
    if (key === '0') continue
    assert.equal(question.type, 'score', `cau ${key} khong duoc mang none`)
  }
})

test('chon "none" thi route khong bao gio tra direct (issue #25)', () => {
  const { view, summary } = scenario({ tools: [{ name: 'glob' }, { name: 'web_fetch' }] })
  const questions = compileQuestions(view, summary)
  const wire = toWireQuestions(questions)
  // Cau 0 la `choice`: phai co probabilities dung bo khoa cua criteria.
  const keys = Object.keys(wire['0'].criteria)
  const probabilities = Object.fromEntries(keys.map((key) => [key, key === 'none' ? 0.9 : 0.1 / (keys.length - 1)]))
  const envelope = {
    answers: Object.fromEntries(questions.map((_, index) => [String(index), { confidence: 0.9 }])),
  }
  envelope.answers['0'] = { choice: 'none', confidence: 0.99, probabilities }
  const { answers } = validateAnswers(envelope, wire)

  const route = routeDecision(answers, view, summary)
  assert.equal(route.kind, 'clarify')
  assert.equal(route.toolCall, null)
})

test('giao rong: khong them cau hoi chon tool, route khong tra direct', () => {
  const { view, summary } = scenario({ tools: [{ name: 'pwsh' }, { name: 'write' }] })
  const questions = compileQuestions(view, summary)

  assert.equal(questions.length, 8)
  assert.ok(!questions.some((question) => question.id === TOOL_CHOICE_ID))
  assert.ok(questions.every((question) => question.criteria === undefined))

  const envelope = {
    answers: Object.fromEntries(
      questions.map((_, index) => [String(index), { confidence: 0.9 }]),
    ),
  }
  const { answers } = validateAnswers(envelope, questions)
  const route = routeDecision(answers, view, summary)

  assert.equal(route.kind, 'clarify')
  assert.equal(route.toolCall, null)
})

test('route chi doc dap an dau tien, khong quet toan bo dap an', () => {
  const { view, summary } = scenario()

  // Choice nam o cau khac (index 1): khong duoc dung.
  const scanned = {
    0: { confidence: 0.9 },
    1: { choice: 'grep', confidence: 0.9, probabilities: { grep: 0.9, read: 0.1 } },
  }
  assert.equal(routeDecision(scanned, view, summary).kind, 'clarify')

  // Hai choice: cai o index 0 thang.
  const first = {
    0: { choice: 'grep', confidence: 0.9, probabilities: { grep: 0.9, read: 0.1 } },
    1: { choice: 'read', confidence: 0.9 },
  }
  assert.equal(routeDecision(first, view, summary).toolCall.name, 'grep')
})

test('L0 khong tra loi cau chon tool -> clarify, khong direct', () => {
  const { view, summary } = scenario()

  const empty = routeDecision([{ id: TOOL_CHOICE_ID }], view, summary)
  assert.equal(empty.kind, 'clarify')

  const absent = routeDecision({ 1: { confidence: 0.9 } }, view, summary)
  assert.equal(absent.kind, 'clarify')
  assert.equal(absent.toolCall, null)
})

test('arguments nam tren entry cua validate, khong thay choice', () => {
  const { view, summary } = scenario()
  const questions = compileQuestions(view, summary)

  const withArgs = validateAnswers(
    { answers: l0Answers(questions, { choice: 'read', args: { file_path: 'docs/DETAIL.md' } }) },
    questions,
  )
  assert.equal(withArgs.answers['0'].choice, 'read')
  assert.deepEqual(withArgs.answers['0'].arguments, { file_path: 'docs/DETAIL.md' })

  const without = validateAnswers(
    { answers: l0Answers(questions, { choice: 'read' }) },
    questions,
  )
  assert.equal(Object.hasOwn(without.answers['0'], 'arguments'), false)
})

test('huong value khong dung duoc: chuoi value bi validate bo', () => {
  const questions = [{ id: TOOL_CHOICE_ID, text: 'which tool?' }]
  const { answers } = validateAnswers(
    { answers: { 0: { confidence: 0.7, value: 'grep' } } },
    questions,
  )
  assert.equal(Object.hasOwn(answers['0'], 'value'), false)

  const { view, summary } = scenario()
  assert.notEqual(routeDecision(answers, view, summary).kind, 'direct')
})

test('validateAnswers: L0 khong chon duoc tool ngoai criteria', () => {
  const { view, summary } = scenario()
  const questions = compileQuestions(view, summary)
  const envelope = { answers: l0Answers(questions, { choice: 'read' }) }
  envelope.answers['0'].choice = 'pwsh'
  envelope.answers['0'].probabilities = { read: 0.4, grep: 0.3, pwsh: 0.3 }

  assert.throws(
    () => validateAnswers(envelope, questions),
    (error) => error instanceof ProposalError && error.code === 'INVALID_PROPOSAL',
  )
})
