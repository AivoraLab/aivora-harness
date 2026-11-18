// The answer shape L0 actually returns. Without this test, the round-3 defect
// (route.js reading only `entry.answer`) can come back silently: with real L0
// output every step would look unanswered and fall into `clarify`.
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

test('L0 score answer {confidence} counts as answered', () => {
  const answers = [{ id: '0', confidence: 0.9 }]
  const result = routeDecision(answers, view(), summary())
  assert.notEqual(result.kind, 'clarify', 'khong duoc coi la thieu cau tra loi')
  assert.equal(result.kind, 'direct')
})

test('L0 choice answer {choice} counts as answered', () => {
  const answers = [{ id: '0', confidence: 0.8, choice: 'read' }]
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'direct')
  assert.equal(result.toolCall.name, 'read')
})

test('L0 value answer {value} counts as answered', () => {
  const answers = [{ id: '0', confidence: 0.7, value: 1 }]
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'direct')
})

test('answers as an object keyed by id, L0 shape', () => {
  const answers = { 0: { confidence: 0.9 }, 1: { confidence: 0.4 } }
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'direct')
})

test('plain object answer keeps its arguments', () => {
  const answers = [{ id: '0', tool: 'read', arguments: { file_path: 'package.json' } }]
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'direct')
  assert.equal(result.toolCall.name, 'read')
  assert.deepEqual(result.toolCall.arguments, { file_path: 'package.json' })
})

test('missing answer still gives clarify', () => {
  const answers = [{ id: '0', required: true }]
  const result = routeDecision(answers, view(), summary())
  assert.equal(result.kind, 'clarify')
})
