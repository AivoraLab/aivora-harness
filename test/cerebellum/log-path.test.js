// logPath: '' means no write. This test must catch a change of that default.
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

test('DEFAULTS.logPath is empty', () => {
  assert.equal(DEFAULTS.logPath, '')
})

test('a given logPath writes an armed line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aivora-cerebellum-'))
  try {
    const path = join(dir, 'cerebellum.jsonl')
    apply(fakeCtx(), { enabled: true, enabledSessions: [SESSION], logPath: path })

    const lines = readFileSync(path, 'utf8').trim().split('\n')
    assert.equal(lines[0].includes('"event":"armed"'), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('empty logPath writes nothing into HOME', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aivora-home-'))
  const savedProfile = process.env.USERPROFILE
  const savedHome = process.env.HOME
  try {
    process.env.USERPROFILE = dir
    process.env.HOME = dir
    apply(fakeCtx(), { enabled: true, enabledSessions: [SESSION], logPath: '' })
    assert.deepEqual(readdirSync(dir), [])
  } finally {
    restoreEnv('USERPROFILE', savedProfile)
    restoreEnv('HOME', savedHome)
    rmSync(dir, { recursive: true, force: true })
  }
})

// Only restore when the variable existed: writing the literal "undefined" back
// leaves a fake path in the environment for the rest of the process.
function restoreEnv(name, value) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}
