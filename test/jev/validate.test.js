/** Test cho validate.js: hợp đồng "không đoán" của Jev. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateAnswers, ProposalError, EPSILON } from '../../src/jev/validate.js'

const questions = { op: { criteria: ['read', 'write'] } }

function envelope(answerOverrides = {}) {
  return {
    answers: {
      op: {
        choice: 'read',
        confidence: 0.8,
        probabilities: { read: 0.8, write: 0.2 },
        ...answerOverrides,
      },
    },
    usage: { input_tokens: 11, output_tokens: 2 },
  }
}

function expectReject(mutate, expectedCode = 'INVALID_PROPOSAL') {
  const env = envelope()
  mutate(env)
  assert.throws(
    () => validateAnswers(env, questions),
    (error) => {
      assert.ok(error instanceof ProposalError, 'phải là ProposalError')
      assert.equal(error.code, expectedCode)
      return true
    },
  )
}

test('happy path: trả choice, confidence, probabilities đã lọc', () => {
  const result = validateAnswers(envelope(), questions)
  assert.equal(result.answers.op.choice, 'read')
  assert.equal(result.answers.op.confidence, 0.8)
  assert.deepEqual(result.answers.op.probabilities, { read: 0.8, write: 0.2 })
  assert.equal(result.usage.inputTokens, 11)
  assert.equal(result.usage.outputTokens, 2)
})

test('usage thiếu thì mặc định 0, không ném', () => {
  const env = envelope()
  delete env.usage
  const result = validateAnswers(env, questions)
  assert.equal(result.usage.inputTokens, 0)
  assert.equal(result.usage.outputTokens, 0)
})

// ─── các nhánh REJECT — đây là hợp đồng an toàn ───────────────────────────

test('reject: envelope không phải object', () => {
  assert.throws(() => validateAnswers(null, questions), ProposalError)
  assert.throws(() => validateAnswers('tot', questions), ProposalError)
})

test('reject: thiếu answers', () => {
  expectReject((env) => { delete env.answers })
})

test('reject: thiếu câu trả lời cho một câu hỏi', () => {
  expectReject((env) => { delete env.answers.op })
})

test('reject: choice ngoài criteria', () => {
  expectReject((env) => {
    env.answers.op.choice = 'delete'
    env.answers.op.probabilities = { read: 0.5, write: 0.5 }
  })
})

test('reject: argmax khác choice', () => {
  expectReject((env) => {
    env.answers.op.choice = 'read'
    env.answers.op.probabilities = { read: 0.1, write: 0.9 }
  })
})

test('reject: tổng xác suất lệch quá dung sai', () => {
  expectReject((env) => { env.answers.op.probabilities = { read: 0.9, write: 0.5 } })
})

test('reject: tổng xác suất hơi lệch trong dung sai thì CHẤP NHẬN', () => {
  const env = envelope()
  const half = EPSILON / 2
  env.answers.op.probabilities = { read: 0.8 + half, write: 0.2 - half }
  const result = validateAnswers(env, questions)
  assert.equal(result.answers.op.choice, 'read')
})

test('reject: probabilities thừa khoá', () => {
  expectReject((env) => { env.answers.op.probabilities = { read: 0.5, write: 0.3, x: 0.2 } })
})

test('reject: probabilities thiếu khoá', () => {
  expectReject((env) => { env.answers.op.probabilities = { read: 1 } })
})

test('reject: probabilities không phải object', () => {
  expectReject((env) => { env.answers.op.probabilities = 'yes' })
})

test('reject: confidence ngoài [0,1]', () => {
  expectReject((env) => { env.answers.op.confidence = 1.5 })
  expectReject((env) => { env.answers.op.confidence = -0.1 })
})

test('reject: confidence không hữu hạn', () => {
  expectReject((env) => { env.answers.op.confidence = Number.NaN })
  expectReject((env) => { env.answers.op.confidence = Infinity })
})

test('reject: xác suất âm', () => {
  expectReject((env) => { env.answers.op.probabilities = { read: 1.2, write: -0.2 } })
})

test('reject: xác suất không hữu hạn', () => {
  expectReject((env) => { env.answers.op.probabilities = { read: Number.NaN, write: 0.5 } })
})

// ─── câu hỏi kiểu score / noul: không cần probabilities ───────────────────

test('câu hỏi không có criteria (score/noul): chỉ cần confidence', () => {
  const q = { diem: { type: 'score' } }
  const env = { answers: { diem: { confidence: 0.7, value: 42 } } }
  const result = validateAnswers(env, q)
  assert.equal(result.answers.diem.confidence, 0.7)
  assert.equal(result.answers.diem.value, 42)
})

test('câu hỏi noul: trả confidence, không có value', () => {
  const q = { nen: { type: 'noul' } }
  const env = { answers: { nen: { confidence: 0.9 } } }
  const result = validateAnswers(env, q)
  assert.equal(result.answers.nen.confidence, 0.9)
  assert.equal(result.answers.nen.value, undefined)
})

test('criteria hữu hạn: chấp nhận mảng object có id', () => {
  const q = { op: { criteria: [{ id: 'a' }, { id: 'b' }] } }
  const env = { answers: { op: { choice: 'a', confidence: 0.6, probabilities: { a: 0.6, b: 0.4 } } } }
  const result = validateAnswers(env, q)
  assert.equal(result.answers.op.choice, 'a')
})
