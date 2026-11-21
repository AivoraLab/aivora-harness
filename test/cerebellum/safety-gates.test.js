/**
 * Test khoa ba cong an toan cua issue #25.
 *
 * Nguong CHOT trong dossiers AGH (cung ho Jev cua TypeSafe):
 *   escalate        0.5  -> duoi 0.5 thi khong phuc vu (clarify)
 *   externalWriteMin 0.6 -> ghi ra ngoai (network/shell/write) can >= 0.6
 *   ambiguityGate   0.4  -> chenh lech hai lua chon dau duoi 0.4 = mo ho
 *
 * LUU Y: cong "do dung >= 95%" KHONG den tu AGH. AGH khong co cong benchmark;
 * an toan cua AGH den tu runtime. 95% la bar CUA DU AN NAY, dat chat hon AGH.
 *
 * Chong lap kieu AGH, KHONG cam blanket:
 *   - cung tool + cung args lan thu 3       -> DUPLICATE_NO_PROGRESS
 *   - 3 buoc lien tiep khong co quan sat moi -> NO_PROGRESS_LIMIT
 *   - 2 lan invalid lien tiep cung mot tool  -> tool bi vo hieu het luot
 * grep hai lan voi pattern khac nhau la HOP LE.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeDecision, REASONS, CONFIDENCE } from '../../src/cerebellum/route.js'
import { compileQuestions } from '../../src/cerebellum/compile.js'
import { buildView } from '../../src/cerebellum/view.js'
import { toolSummary } from '../../src/cerebellum/profiles.js'

/** Dap an chon tool o khoa "0", dung hinh dang validate.js tra ve. */
function choiceAnswer(choice, confidence, probabilities) {
  return { 0: { choice, confidence, probabilities } }
}

function answersFlat(choice, confidence, argumentsValue) {
  return { 0: { choice, confidence, ...(argumentsValue === undefined ? {} : { arguments: argumentsValue }) } }
}

const VIEW = { toolNames: ['read', 'grep', 'glob'], messageCount: 3, lastRole: 'assistant' }
const SUMMARY = { classes: ['read', 'search'], counts: { read: 1, search: 2 }, hasRunCode: false, hasPtc: false }

// ---------------------------------------------------------------- nguong so

test('hang so nguong dung so da chot (AGH)', () => {
  assert.equal(CONFIDENCE.escalate, 0.5)
  assert.equal(CONFIDENCE.externalWriteMin, 0.6)
  assert.equal(CONFIDENCE.ambiguityGate, 0.4)
})

// ------------------------------------------------------- (a) confidence

test('confidence duoi escalate (0.5) -> clarify, khong phuc vu', () => {
  const route = routeDecision(answersFlat('read', 0.49), VIEW, SUMMARY)
  assert.equal(route.kind, 'clarify')
  assert.equal(route.toolCall, null)
})

test('confidence dung bang escalate 0.5 -> van duoc phuc vu (nguong la >=)', () => {
  const route = routeDecision(answersFlat('read', 0.5), VIEW, SUMMARY)
  assert.equal(route.kind, 'direct')
  assert.equal(route.toolCall.name, 'read')
})

test('confidence cao -> direct nhu cu', () => {
  const route = routeDecision(answersFlat('read', 0.95), VIEW, SUMMARY)
  assert.equal(route.kind, 'direct')
})

test('thieu confidence -> KHONG duoc coi la 1.0; khong phuc vu', () => {
  const route = routeDecision(answersFlat('read', undefined), VIEW, SUMMARY)
  assert.equal(route.kind, 'clarify')
})

test('confidence khong phai so huu han -> clarify', () => {
  for (const bad of ['0.9', null, NaN, Infinity, {}]) {
    const route = routeDecision(answersFlat('read', bad), VIEW, SUMMARY)
    assert.equal(route.kind, 'clarify', `confidence=${String(bad)} phai bi tu choi`)
  }
})

test('external write (web_search) can >= 0.6: 0.55 -> clarify, 0.6 -> direct', () => {
  const webView = { toolNames: ['read', 'web_search'], messageCount: 2 }
  const webSummary = { classes: ['read', 'network'], counts: { read: 1, network: 1 } }
  assert.equal(routeDecision(answersFlat('web_search', 0.55), webView, webSummary).kind, 'clarify')
  assert.equal(routeDecision(answersFlat('web_search', 0.6), webView, webSummary).kind, 'direct')
})

test('doc-only tool chi can escalate 0.5, khong bi doi 0.6', () => {
  const route = routeDecision(answersFlat('grep', 0.52), VIEW, SUMMARY)
  assert.equal(route.kind, 'direct')
})

// rv28 F1: test cu dung confidence 0.45 — DUOI nguong escalate 0.5 — nen cong
// NGUONG bat truoc va test khong phan biet duoc cong nao da chay. Tat cong mo ho
// di thi test van xanh (mutation reddens 0 tests). Test nay phai co confidence
// CAO va chi mo ho o probabilities, de chi cong mo ho co the bat no.
test('ambiguityGate: confidence cao nhung hai lua chon sat nhau -> clarify', () => {
  // confidence 0.9 >= 0.6 nen ca nguong thuong lan nguong ghi deu qua.
  // 0.45 vs 0.40 -> chenh 0.05 < 0.4 => mo ho.
  const route = routeDecision(
    choiceAnswer('read', 0.9, { read: 0.45, grep: 0.4, glob: 0.15 }),
    VIEW,
    SUMMARY,
  )
  assert.equal(route.kind, 'clarify')
  assert.match(route.reason, /AMBIGUOUS/, 'phai bi cong MO HO bat, khong phai cong nguong')
})

test('ambiguityGate: confidence cao va chenh >= 0.4 thi duoc phuc vu', () => {
  const route = routeDecision(
    choiceAnswer('read', 0.9, { read: 0.7, grep: 0.2, glob: 0.1 }),
    VIEW,
    SUMMARY,
  )
  assert.equal(route.kind, 'direct')
})

// ------------------------------------------------------------ (b) none

test('L0 chon "none" -> khong co tool-call, khong phuc vu', () => {
  for (const choice of ['none', 'NONE', 'no_tool', 'no-tool']) {
    const route = routeDecision(answersFlat(choice, 0.95), VIEW, SUMMARY)
    assert.equal(route.kind, 'clarify', `"${choice}" phai la abstain`)
    assert.equal(route.toolCall, null)
  }
})

test('cau hoi tool-choice co lua chon none trong criteria', () => {
  const view = buildView({
    messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }],
    tools: ['read', 'grep', 'glob'],
    sessionId: 's',
  })
  const questions = compileQuestions(view, toolSummary(view.toolNames))
  assert.ok(Array.isArray(questions[0].criteria), 'cau 0 phai co criteria')
  assert.ok(questions[0].criteria.includes('none'), 'criteria phai co "none" de L0 abstain duoc')
})

test('"none" khong bao gio sinh ra mot tool-call that', () => {
  const route = routeDecision(answersFlat('none', 1), VIEW, SUMMARY)
  assert.notEqual(route.kind, 'direct')
  assert.equal(route.toolCall, null)
})

// rv28 N1: cong ABSTAIN la phong thu chieu sau — `pickRawToolCall` da tra null
// cho `none` o duong thuong, nen tat cong di thi khong test nao do. No chi co
// tac dung khi host CO mot tool that ten `none` (DSH hien khong co, va
// compile.js chi lay tool tu SAFE_TOOL_PREFERENCE). Test nay khoa dung ca do.
test('host co tool that ten "none": chon none van la ABSTAIN, khong goi tool do', () => {
  const view = { toolNames: ['none', 'read'], messageCount: 2 }
  const summary = { classes: ['other'], counts: { other: 1 }, hasRunCode: false, hasPtc: false }
  const route = routeDecision(answersFlat('none', 0.99), view, summary)
  assert.equal(route.kind, 'clarify')
  assert.match(route.reason, /ABSTAIN/)
  assert.equal(route.toolCall, null)
})

// ----------------------------------- (c) chong lap kieu AGH, khong blanket

function msg(role, content) {
  return { role, content }
}
function call(id, name, args) {
  return {
    role: 'assistant',
    content: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
  }
}
function result(id, text, isError = false) {
  return { role: 'tool', toolCallId: id, content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) }
}

test('cung tool + cung args lan thu 2 van duoc phep (chua phai lan 3)', () => {
  const messages = [
    msg('user', [{ type: 'text', text: 'x' }]),
    call('c1', 'grep', { pattern: 'foo' }),
    result('c1', 'a'),
    call('c2', 'grep', { pattern: 'foo' }),
    result('c2', 'a'),
  ]
  const view = buildView({ messages, tools: ['read', 'grep', 'glob'], sessionId: 's' })
  const route = routeDecision(answersFlat('grep', 0.9), view, toolSummary(view.toolNames))
  assert.equal(route.kind, 'direct', 'lan 2 cua cung args chua bi chan')
})

test('cung tool + cung args lan thu 3 -> DUPLICATE_NO_PROGRESS, khong phuc vu', () => {
  const messages = [
    msg('user', [{ type: 'text', text: 'x' }]),
    call('c1', 'grep', { pattern: 'foo' }),
    result('c1', 'a'),
    call('c2', 'grep', { pattern: 'foo' }),
    result('c2', 'a'),
    call('c3', 'grep', { pattern: 'foo' }),
    result('c3', 'a'),
  ]
  const view = buildView({ messages, tools: ['read', 'grep', 'glob'], sessionId: 's' })
  const route = routeDecision(answersFlat('grep', 0.9, { pattern: 'foo' }), view, toolSummary(view.toolNames))
  assert.equal(route.kind, 'clarify')
  assert.match(route.reason, /DUPLICATE_NO_PROGRESS/)
})

test('grep hai lan voi pattern KHAC nhau la hop le (khong cam blanket)', () => {
  const messages = [
    msg('user', [{ type: 'text', text: 'x' }]),
    call('c1', 'grep', { pattern: 'foo' }),
    result('c1', 'a'),
    call('c2', 'grep', { pattern: 'bar' }),
    result('c2', 'b'),
    call('c3', 'grep', { pattern: 'baz' }),
    result('c3', 'c'),
  ]
  const view = buildView({ messages, tools: ['read', 'grep', 'glob'], sessionId: 's' })
  const route = routeDecision(answersFlat('grep', 0.9), view, toolSummary(view.toolNames))
  assert.equal(route.kind, 'direct', 'pattern khac nhau thi khong phai lap')
})

test('3 buoc lien tiep khong co quan sat moi -> NO_PROGRESS_LIMIT', () => {
  const messages = [
    msg('user', [{ type: 'text', text: 'x' }]),
    call('c1', 'grep', { pattern: 'foo' }),
    result('c1', ''),
    call('c2', 'grep', { pattern: 'foo2' }),
    result('c2', ''),
    call('c3', 'grep', { pattern: 'foo3' }),
    result('c3', ''),
  ]
  const view = buildView({ messages, tools: ['read', 'grep', 'glob'], sessionId: 's' })
  const route = routeDecision(answersFlat('grep', 0.9), view, toolSummary(view.toolNames))
  assert.equal(route.kind, 'clarify')
  assert.match(route.reason, /NO_PROGRESS_LIMIT/)
})

test('2 lan invalid lien tiep cung mot tool -> tool do bi vo hieu, chon tool khac van duoc', () => {
  const messages = [
    msg('user', [{ type: 'text', text: 'x' }]),
    call('c1', 'grep', { pattern: 'foo' }),
    result('c1', 'invalid arguments', true),
    call('c2', 'grep', { pattern: 'bar' }),
    result('c2', 'invalid arguments', true),
  ]
  const view = buildView({ messages, tools: ['read', 'grep', 'glob'], sessionId: 's' })
  const summary = toolSummary(view.toolNames)

  const blocked = routeDecision(answersFlat('grep', 0.95), view, summary)
  assert.equal(blocked.kind, 'clarify', 'grep da 2 lan loi lien tiep nen bi vo hieu')
  assert.match(blocked.reason, /TOOL_DISABLED/)

  const other = routeDecision(answersFlat('read', 0.95), view, summary)
  assert.equal(other.kind, 'direct', 'tool khac van duoc dung')
})

test('2 lan loi cua cung tool, du tool khac chen giua, van bi vo hieu (doc bao thu)', () => {
  // Cach doc bao thu: "2 lan invalid lien tiep cung tool" = hai lan goi GAN NHAT
  // cua chinh tool do deu loi. Ket qua cua tool khac chen vao khong cuu no —
  // tool da hong hai lan thi vo hieu, du xen ke.
  const messages = [
    msg('user', [{ type: 'text', text: 'x' }]),
    call('c1', 'grep', { pattern: 'a' }),
    result('c1', 'err', true),
    call('c2', 'read', { file_path: 'a.js' }),
    result('c2', 'ok'),
    call('c3', 'grep', { pattern: 'b' }),
    result('c3', 'err', true),
  ]
  const view = buildView({ messages, tools: ['read', 'grep', 'glob'], sessionId: 's' })
  const route = routeDecision(answersFlat('grep', 0.95), view, toolSummary(view.toolNames))
  assert.equal(route.kind, 'clarify', 'grep hong 2 lan gan nhat thi vo hieu')
})

test('loi roi thanh cong cua cung tool -> dut chuoi, khong vo hieu', () => {
  const messages = [
    msg('user', [{ type: 'text', text: 'x' }]),
    call('c1', 'grep', { pattern: 'a' }),
    result('c1', 'err', true),
    call('c2', 'grep', { pattern: 'b' }),
    result('c2', 'ok, tim thay'),
  ]
  const view = buildView({ messages, tools: ['read', 'grep', 'glob'], sessionId: 's' })
  const route = routeDecision(answersFlat('grep', 0.95), view, toolSummary(view.toolNames))
  assert.equal(route.kind, 'direct', 'lan goi thanh cong gan nhat thi khong vo hieu')
})

// ------------------------------------------------------------- khong hoi quy

test('khong co dap an -> stop nhu cu (confidence khong lam hong nhanh dau)', () => {
  assert.equal(routeDecision({}, VIEW, SUMMARY).kind, 'stop')
})

test('lan goi khong co confidence nhung co tool-call hop le thi VAN phai co nguong', () => {
  // Nguong khong duoc bien "thieu confidence" thanh "tin tuyet doi".
  const route = routeDecision(answersFlat('read', 1.2), VIEW, SUMMARY)
  assert.equal(route.kind, 'clarify', 'confidence ngoai [0,1] phai bi tu choi')
})
