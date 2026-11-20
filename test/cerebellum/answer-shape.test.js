// The answer shape L0 actually returns, under the tool-choice contract: the
// first answer (index 0) is the tool choice, the rest are scores. Without this
// test, the round-3 defect (route.js reading only `entry.answer`) can come back
// silently: with real L0 output every step would look unanswered.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeDecision } from '../../src/cerebellum/route.js'

function view(overrides = {}) {
  return {
    sessionId: 's1',
    turn: 2,
    step: 1,
    toolNames: ['read', 'grep'],
    lastToolName: 'read',
    lastRole: 'tool',
    messageCount: 4,
    hasUserText: false,
    ...overrides,
  }
}

function summary(overrides = {}) {
  return { classes: ['read'], counts: { read: 1 }, hasRunCode: false, hasPtc: false, ...overrides }
}

function choice(overrides = {}) {
  return {
    id: 'tool-choice',
    choice: 'read',
    confidence: 0.9,
    probabilities: { read: 0.9, grep: 0.1 },
    ...overrides,
  }
}

test('L0 score answers after the tool choice are not "missing"', () => {
  const answers = {
    0: choice(),
    1: { confidence: 0.4 },
    2: { confidence: 0.9 },
  }
  const result = routeDecision(answers, view(), summary())
  assert.notEqual(result.kind, 'clarify', 'khong duoc coi la thieu cau tra loi')
  assert.equal(result.kind, 'direct')
})

test('L0 choice answer at index 0 names the tool', () => {
  const result = routeDecision([choice()], view(), summary())
  assert.equal(result.kind, 'direct')
  assert.equal(result.toolCall.name, 'read')
})

test('L0 value answer {value} does not name a tool', () => {
  const answers = { 0: { confidence: 0.7, value: 1 }, 1: { confidence: 0.9 } }
  const result = routeDecision(answers, view(), summary())
  assert.notEqual(result.kind, 'direct')
  assert.equal(result.toolCall, null)
})

test('answers as an object keyed by index, L0 shape', () => {
  const answers = { 0: choice({ choice: 'grep', probabilities: { read: 0.1, grep: 0.9 } }), 1: { confidence: 0.4 } }
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'direct')
  assert.equal(result.toolCall.name, 'grep')
})

test('plain object answer keeps its arguments', () => {
  // `confidence` la bat buoc tu issue #25: thieu no thi khong phuc vu (fail
  // closed), nen fixture phai mang confidence that.
  const answers = [
    { id: 'tool-choice', tool: 'read', arguments: { file_path: 'package.json' }, confidence: 0.9 },
  ]
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'direct')
  assert.equal(result.toolCall.name, 'read')
  assert.deepEqual(result.toolCall.arguments, { file_path: 'package.json' })
})

test('thieu confidence thi KHONG phuc vu, du tool-call hop le (issue #25)', () => {
  const answers = [{ id: 'tool-choice', tool: 'read', arguments: { file_path: 'package.json' } }]
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'clarify')
  assert.equal(result.toolCall, null)
})

test('missing answer still gives clarify', () => {
  const answers = [{ id: 'tool-choice', required: true }]
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'clarify')
})
