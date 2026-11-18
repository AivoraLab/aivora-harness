/** Test cho profiles.js: bang phan loai tool va tong hop. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TOOL_CLASSES, toolClass, toolSummary } from '../../src/cerebellum/profiles.js'

const EXPECTED = new Map([
  ['read', 'read'],
  ['write', 'edit'],
  ['edit', 'edit'],
  ['glob', 'search'],
  ['grep', 'search'],
  ['pwsh', 'shell'],
  ['bash', 'shell'],
  ['web_search', 'network'],
  ['web_fetch', 'network'],
  ['todo_write', 'plan'],
  ['create_goal', 'plan'],
  ['subagent', 'other'],
  ['workflow', 'other'],
  ['run_code', 'other'],
])

test('TOOL_CLASSES co dung bay nhom va khong the sua', () => {
  assert.deepEqual([...TOOL_CLASSES], ['read', 'search', 'edit', 'shell', 'network', 'plan', 'other'])
  assert.equal(Object.isFrozen(TOOL_CLASSES), true)
})

test('phan loai dung bay nhom cho muoi bon tool cua profile', () => {
  const seen = new Set()
  for (const [name, expected] of EXPECTED) {
    const actual = toolClass(name)
    assert.equal(actual, expected, `${name} phai la ${expected}`)
    seen.add(actual)
  }
  assert.deepEqual([...seen].sort(), [...TOOL_CLASSES].sort())
})

test('ten khong phan biet hoa thuong', () => {
  assert.equal(toolClass('READ'), 'read')
  assert.equal(toolClass('Web_Search'), 'network')
  assert.equal(toolClass('ToDo_Write'), 'plan')
  assert.equal(toolClass('Run_Code'), 'other')
})

test('ten la tra other va khong bao gio nem', () => {
  const junk = [undefined, null, 42, true, {}, [], Symbol('x'), '', 'khong_ton_tai', '__proto__', 'toString']
  for (const name of junk) {
    let actual
    assert.doesNotThrow(() => {
      actual = toolClass(name)
    }, `khong nem voi ${String(name)}`)
    assert.equal(actual, 'other')
    assert.ok(TOOL_CLASSES.includes(actual))
  }
})

test('toolSummary voi mang rong', () => {
  assert.deepEqual(toolSummary([]), { classes: [], counts: {}, hasRunCode: false, hasPtc: false })
})

test('toolSummary chiu duoc dau vao khong phai mang', () => {
  for (const input of [undefined, null, 'read', 42, {}]) {
    assert.deepEqual(toolSummary(input), { classes: [], counts: {}, hasRunCode: false, hasPtc: false })
  }
})

test('toolSummary sap xep, loai trung va dem dung ten trung', () => {
  const summary = toolSummary(['write', 'read', 'write', 'grep', 'read'])
  assert.deepEqual(summary.classes, ['edit', 'read', 'search'])
  assert.deepEqual(summary.counts, { edit: 2, read: 2, search: 1 })
  assert.equal(summary.hasRunCode, false)
  assert.equal(summary.hasPtc, false)
})

test('toolSummary voi ten la: vao nhom other', () => {
  const summary = toolSummary(['khong_ton_tai', 'read'])
  assert.deepEqual(summary.classes, ['other', 'read'])
  assert.deepEqual(summary.counts, { other: 1, read: 1 })
})

test('run_code bat hasRunCode va hasPtc, khong phan biet hoa thuong', () => {
  const summary = toolSummary(['RUN_CODE', 'read'])
  assert.deepEqual(summary.classes, ['other', 'read'])
  assert.equal(summary.hasRunCode, true)
  assert.equal(summary.hasPtc, true)
  assert.equal(toolSummary(['workflow']).hasRunCode, false)
})

test('bo qua phan tu khong phai chuoi', () => {
  const summary = toolSummary(['read', null, 42, { name: 'edit' }])
  assert.deepEqual(summary.classes, ['read'])
  assert.deepEqual(summary.counts, { read: 1 })
})
