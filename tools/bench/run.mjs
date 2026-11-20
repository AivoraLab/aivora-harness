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
  // `considered` = cerebellum co thuc su xet cau hoi chon tool khong. Buoc bi
  // `passthrough` tra ve TRUOC khi doc cau hoi tool, nen cau tra loi cua L0 cho
  // buoc do khong duoc dung va khong duoc tinh vao mau so (rv30 F2). Khong co
  // truong nay thi lo hong dinh tuyen bi ghi thanh loi cua L0.
  const considered = routeKind !== 'passthrough' && status === 200

  rows.push({
    id: item.id,
    label: item.label,
    // Luu lai dap an dang ky de so hai lan chay: khong co no thi mot lan "tot
    // hon" khong phan biet duoc voi mot lan bo cau hoi da bi noi long (rv30 F3).
    expect: item.expect,
    mustNot: item.mustNot,
    why: item.why,
    choice,
    confidence,
    routeKind,
    routeReason,
    considered,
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
console.log(`duoc xet (khong passthrough): ${totals.considered}`)
console.log(`phuc vu                  : ${totals.served}`)
console.log(`  trong do co dap an     : ${totals.answerableServed}`)
console.log(`  dung                   : ${totals.correct}`)
console.log(`  chon tool bi cam       : ${totals.forbidden}`)
console.log(`do dung tren served      : ${totals.accuracy === null ? 'n/a' : `${(totals.accuracy * 100).toFixed(1)}%`}`)
console.log(`phan bo route            : ${JSON.stringify(totals.routeCounts)}`)
console.log(`loi van chuyen (non-200) : ${totals.transportErrors}`)
// rv30 F4: mot lan chay hong het (khoa het han, mat mang) tung cho ra dung chuoi
// "phuc vu 0, KHONG DAT - mau so qua nho", giong het mot lan chay that bai lanh
// manh. Kiem truoc khi in dong CONG, de khong ai doc/paste mot dong "CONG NOT
// MET" cua mot lan chay khong he dien ra (rv30 R5).
if (totals.total > 0 && totals.transportErrors === totals.total) {
  console.error('\nDUNG: ca ' + totals.total + ' buoc deu loi van chuyen (non-200/loi).')
  console.error('Kiem tra khoa va mang. Day KHONG phai ket qua cua benchmark.')
  console.error('CONG enforce: bo qua (loi van chuyen), khong danh gia.')
  process.exit(3)
}

console.log(`CONG enforce             : ${verdict.pass ? 'DAT' : 'KHONG DAT'} - ${verdict.reason}`)
if (totals.transportErrors > 0) {
  console.error('\nCANH BAO: ' + totals.transportErrors + '/' + totals.total + ' buoc loi van chuyen; ket qua khong day du.')
}

const jsonIndex = process.argv.indexOf('--json')
if (jsonIndex > 0 && process.argv[jsonIndex + 1]) {
  const out = process.argv[jsonIndex + 1]
  writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), model: MODEL, totals, verdict, rows }, null, 2)}\n`, 'utf8')
  console.log(`da ghi ${out}`)
}

// Exit 0 chi khi cong DAT: mot lan do khong dat phai la loi voi script goi.
process.exit(verdict.pass ? 0 : 1)
