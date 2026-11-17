/** Test cho budget.js: ước lượng token và thu nhỏ state theo ngân sách. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimateTokens, fitBudget, SHRINK_LEVELS } from '../../src/jev/budget.js'

test('estimateTokens: chuỗi rỗng là 0', () => {
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens(null), 0)
  assert.equal(estimateTokens(undefined), 0)
})

test('estimateTokens: utf8 chia 3 làm tròn lên', () => {
  // "abc" = 3 byte -> ceil(3/3) = 1
  assert.equal(estimateTokens('abc'), 1)
  // 4 byte -> ceil(4/3) = 2
  assert.equal(estimateTokens('abcd'), 2)
  // tiếng Việt nhiều byte: "ế" = 3 byte
  assert.equal(estimateTokens('ế'), 1)
})

test('fitBudget: state nhỏ hơn ngân sách giữ nguyên cấp 0', () => {
  const state = { goal: 'x', recent_steps: [] }
  const fitted = fitBudget(state, 1000)
  assert.equal(fitted.level, 0)
  assert.equal(fitted.state, state)
  assert.ok(fitted.tokens <= 1000)
})

test('fitBudget: state lớn bị thu nhỏ xuống dưới ngân sách', () => {
  const state = {
    goal: 'lam gi do',
    recent_steps: Array.from({ length: 30 }, (_, i) => ({ i, text: 'y'.repeat(200) })),
    previous_answer: 'z'.repeat(5000),
    known_files: Array.from({ length: 100 }, (_, i) => `file-${i}.js`),
    file_activity: Array.from({ length: 50 }, (_, i) => ({ path: `f${i}` })),
    observation_views: Array.from({ length: 20 }, (_, i) => ({ i })),
    last_result: { output: 'w'.repeat(3000) },
  }
  const before = estimateTokens(state)
  assert.ok(before > 2000, `state gốc phải lớn, đo được ${before}`)

  const fitted = fitBudget(state, 500)
  assert.notEqual(fitted, null, 'phải thu nhỏ được')
  assert.ok(fitted.tokens <= 500, `phải dưới ngân sách, đo được ${fitted.tokens}`)
  assert.ok(fitted.level > 0, 'phải dùng cấp > 0')
})

test('fitBudget: cấp thu nhỏ tăng dần thì token không tăng', () => {
  const state = {
    goal: 'g',
    recent_steps: Array.from({ length: 40 }, (_, i) => ({ i, t: 'x'.repeat(100) })),
    previous_answer: 'p'.repeat(4000),
    known_files: Array.from({ length: 80 }, (_, i) => `f${i}`),
  }
  let previous = Infinity
  for (const budget of [100000, 5000, 1000, 300]) {
    const fitted = fitBudget(state, budget)
    if (fitted === null) continue
    assert.ok(fitted.tokens <= previous, `budget ${budget} -> ${fitted.tokens} phải <= ${previous}`)
    previous = fitted.tokens
  }
})

test('fitBudget: ngân sách quá nhỏ thì trả null chứ không gửi tràn', () => {
  const state = { goal: 'x'.repeat(10000) }
  assert.equal(fitBudget(state, 1), null)
})

test('fitBudget: budgetTokens không hữu hạn thì giữ nguyên', () => {
  const state = { goal: 'x'.repeat(10000) }
  const fitted = fitBudget(state, Number.NaN)
  assert.equal(fitted.level, 0)
})

test('SHRINK_LEVELS là số dương', () => {
  assert.ok(Number.isInteger(SHRINK_LEVELS) && SHRINK_LEVELS > 1)
})
