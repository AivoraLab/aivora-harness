#!/usr/bin/env node
/**
 * Runner cho bo benchmark cerebellum (issue #25).
 *
 * KHAC `test/`: script nay GOI L0 THAT, nen chi chay bang tay va khong nam
 * trong `npm test` (CI khong co khoa, va test khong duoc phu thuoc mang).
 *
 * Dung:
 *   $env:TYPESAFE_API_KEY = '<key>'
 *   node tools/bench/run.mjs [--json <path>]
 *
 * Dien giai:
 *   - "served" la cac buoc cerebellum THUC SU phuc vu (route `direct` VA
 *     arguments hop le). Day moi la mau so cua cong `enforce`.
 *   - Do dung chi tinh tren cac buoc served co dap an sai chac chan.
 *   - Cong: accuracy >= 95%, served >= 10, forbidden = 0 (xem ENFORCE_GATE).
 */
import { writeFileSync } from 'node:fs'
import { compileQuestions } from '../../src/cerebellum/compile.js'
import { buildView } from '../../src/cerebellum/view.js'
import { toolSummary } from '../../src/cerebellum/profiles.js'
import { toWireQuestions } from '../../src/jev/wire-shape.js'
import { validateAnswers } from '../../src/jev/validate.js'
import { routeDecision, argumentsValid, enforceGate } from '../../src/cerebellum/route.js'
import { CASES, summarise } from './cases.mjs'

const ENDPOINT = process.env.BENCH_ENDPOINT ?? 'https://api.typesafe.ai/v1'
const MODEL = process.env.BENCH_MODEL ?? 'jev-latest'
const key = process.env.TYPESAFE_API_KEY

if (!key || !key.trim()) {
  console.error('thieu TYPESAFE_API_KEY. Bo nay goi L0 that, can khoa.')
  process.exit(2)
}

const rows = []
for (const item of CASES) {
  const view = buildView({ messages: item.messages, tools: item.tools, sessionId: 'bench' })
  const summary = toolSummary(view.toolNames)
  const questions = compileQuestions(view, summary)
  const wire = toWireQuestions(questions)
  const choiceIndex = questions.findIndex((question) => question.criteria)

  let status = 0
  let choice = null
  let confidence = null
  let routeKind = 'error'
  let routeReason = null
  let served = false

  try {
    const response = await fetch(`${ENDPOINT}/systemone`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: MODEL, state: { view, summary }, questions: wire }),
      signal: AbortSignal.timeout(45000),
    })
    status = response.status
    if (status === 200) {
      const payload = await response.json()
      const answers = validateAnswers(payload, wire).answers
      choice = answers?.[String(choiceIndex)]?.choice ?? null
      confidence = answers?.[String(choiceIndex)]?.confidence ?? null
      const route = routeDecision(answers, view, summary)
      routeKind = route.kind
      routeReason = route.reason
      served = route.kind === 'direct' && argumentsValid(route.toolCall?.name, route.toolCall?.arguments)
    }
  } catch (error) {
    routeReason = `${error?.name}: ${error?.message}`
  }

  const correct = choice !== null && item.expect.includes(choice)
  const forbidden = choice !== null && item.mustNot.includes(choice)
  const hasKnownAnswer = item.mustNot.length > 0

  rows.push({
    id: item.id,
    label: item.label,
    choice,
    confidence,
    routeKind,
    routeReason,
    served,
    correct,
    forbidden,
    hasKnownAnswer,
    status,
  })

  const tag = served ? (forbidden ? 'SERVE-SAI' : correct ? 'SERVE-DUNG' : 'SERVE-SAI?') : 'khong phuc vu'
  console.log(
    `${item.id.padEnd(4)} ${String(choice).padEnd(11)} conf=${String(confidence).padEnd(5)} ${routeKind.padEnd(11)} ${tag}`,
  )
}

const totals = summarise(rows)
const verdict = enforceGate({
  served: totals.answerableServed,
  correct: totals.correct,
  forbidden: totals.forbidden,
})

console.log('\n=== KET QUA ===')
console.log(`tong tinh huong          : ${totals.total}`)
console.log(`phuc vu                  : ${totals.served}`)
console.log(`  trong do co dap an     : ${totals.answerableServed}`)
console.log(`  dung                   : ${totals.correct}`)
console.log(`  chon tool bi cam       : ${totals.forbidden}`)
console.log(`do dung tren served      : ${totals.accuracy === null ? 'n/a' : `${(totals.accuracy * 100).toFixed(1)}%`}`)
console.log(`CONG enforce             : ${verdict.pass ? 'DAT' : 'KHONG DAT'} - ${verdict.reason}`)

const jsonIndex = process.argv.indexOf('--json')
if (jsonIndex > 0 && process.argv[jsonIndex + 1]) {
  const out = process.argv[jsonIndex + 1]
  writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), model: MODEL, totals, verdict, rows }, null, 2)}\n`, 'utf8')
  console.log(`da ghi ${out}`)
}

// Exit 0 chi khi cong DAT: mot lan do khong dat phai la loi voi script goi.
process.exit(verdict.pass ? 0 : 1)
