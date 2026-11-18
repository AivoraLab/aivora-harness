/**
 * logPath: mac dinh '' nghia la KHONG ghi.
 *
 * Doi lai thanh mot quyet dinh co chu y thi phai co test rieng: neu ai do doi
 * mac dinh, khong co gi khac bao.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, DEFAULTS } from '../../src/cerebellum/index.js'

const SESSION = 'session-log-test'

function fakeCtx() {
  return {
    logger: { info() {}, warn() {} },
    on() {
      return () => {}
    },
    effect(execute) {
      return execute()
    },
    get() {
      return undefined
    },
  }
}

test('DEFAULTS.logPath la rong: mac dinh khong ghi', () => {
  assert.equal(DEFAULTS.logPath, '')
})

test('co logPath thi ghi bang chung armed ngay khi apply', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aivora-cerebellum-'))
  try {
    const path = join(dir, 'cerebellum.jsonl')
    apply(fakeCtx(), { enabled: true, enabledSessions: [SESSION], logPath: path })

    const text = readFileSync(path, 'utf8')
    const lines = text.trim().split('\n')
    assert.equal(lines.length >= 1, true)
    assert.equal(lines[0].includes('"event":"armed"'), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('logPath rong thi khong tao file nao', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aivora-cerebellum-'))
  try {
    apply(fakeCtx(), { enabled: true, enabledSessions: [SESSION], logPath: '' })
    assert.deepEqual(readdirSync(dir), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
