/**
 * Quy tac ro ri cua `view` — issue #25, review rv28 F2.
 *
 * `view` di vao `state` gui L0, nen KHONG duoc mang tham so nguyen van cua tool.
 * Ban than quy tac nay da duoc ghi o `tool-arguments.test.js`, nhung test o do
 * dung tool `write` — ma `write` khong nam trong REMEMBERED_TOOLS nen tham so
 * bi bo vi ly do khac. Nghia la test do khong chung minh duoc quy tac cho
 * nhung tool CO duoc ghi nho (`read`, `grep`, `web_fetch`).
 *
 * File nay khoa dung cho do, va khoa luon truong moi `toolCallHistory` cua
 * #25: no phai la hash, khong phai tham so.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildView } from '../../src/cerebellum/view.js'

const SECRET = 'BI-MAT-KHONG-DUOC-ROI'

function viewOf(toolName, args) {
  return buildView({
    tools: [toolName],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'x' }] },
      {
        role: 'assistant',
        content: [{ type: 'tool-call', id: 'c1', name: toolName, arguments: JSON.stringify(args) }],
      },
      { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] },
    ],
  })
}

test('toolCallHistory KHONG mang tham so nguyen van (hash), ke ca tool duoc nho', () => {
  for (const [tool, args] of [
    ['read', { file_path: SECRET }],
    ['grep', { pattern: SECRET }],
    ['web_fetch', { url: `https://x.example/?token=${SECRET}` }],
    ['write', { file_path: 'a.txt', content: SECRET }],
  ]) {
    const view = viewOf(tool, args)
    assert.equal(view.toolCallHistory.length, 1)
    const entry = view.toolCallHistory[0]
    assert.equal(entry.name, tool)
    assert.match(entry.callKey, /^[0-9a-f]{16}$/, 'callKey phai la hash, khong phai tham so')
    assert.equal(
      JSON.stringify(entry).includes(SECRET),
      false,
      `toolCallHistory cua ${tool} ro ri tham so`,
    )
  }
})

test('hai lan goi cung tham so cho CUNG callKey; khac tham so cho khac', () => {
  const a = viewOf('grep', { pattern: 'foo' }).toolCallHistory[0].callKey
  const b = viewOf('grep', { pattern: 'foo' }).toolCallHistory[0].callKey
  const c = viewOf('grep', { pattern: 'bar' }).toolCallHistory[0].callKey
  const d = viewOf('read', { pattern: 'foo' }).toolCallHistory[0].callKey
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.notEqual(a, d, 'cung tham so nhung khac tool phai khac hash')
})

test('thu tu khoa tham so khong lam doi callKey', () => {
  const one = viewOf('read', { file_path: 'a', extra: 'b' }).toolCallHistory[0].callKey
  const two = viewOf('read', { extra: 'b', file_path: 'a' }).toolCallHistory[0].callKey
  assert.equal(one, two)
})
