/**
 * Test cho cerebellum/guards.js.
 *
 * Tam test that bai, moi guard mot cai, cong hai test tong: khong guard nao
 * chay khi moi thu tot, va thu tu first-fail (guard 1 thang guard 4).
 *
 * Khong can mang, khong can bien moi truong: guardsPass thuan va nhan `now`
 * qua tham so.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { guardsPass } from '../../src/cerebellum/guards.js'

const NOW = 1_000_000

function base() {
  return {
    options: {},
    agent: { id: 'agent-1', budget: { used: 0, limit: 100 } },
    sessionId: 'session-1',
    decision: { degraded: null, latencyMs: 10 },
    route: { kind: 'direct', reason: 'direct', toolCall: { name: 'read', arguments: {} } },
    config: {
      enabled: true,
      mode: 'shadow',
      enabledSessions: ['session-1'],
      apiKey: 'test-key',
      timeoutMs: 15000,
    },
    now: NOW,
  }
}

function run(overrides = {}) {
  return guardsPass({ ...base(), ...overrides })
}

function assertFail(result, reason) {
  assert.equal(result.pass, false)
  assert.equal(result.reason, reason)
}

test('moi dieu kien tot: khong guard nao chay', () => {
  assert.deepEqual(run(), { pass: true, reason: null })
})

test('guard 1: purpose khac undefined -> not-conversation', () => {
  assertFail(run({ options: { purpose: 'session-title' } }), 'not-conversation')
})

test('guard 2: agent rong -> no-agent', () => {
  for (const agent of [null, undefined, {}, '', []]) {
    assertFail(run({ agent }), 'no-agent')
  }
})

test('guard 3: session khong nam trong danh sach bat -> not-enabled', () => {
  assertFail(run({ sessionId: 'session-2' }), 'not-enabled')
  assertFail(run({ config: { ...base().config, enabledSessions: [] } }), 'not-enabled')
})

test('guard 4: summary co run_code hoac PTC -> ptc', () => {
  assertFail(run({ summary: { hasRunCode: true } }), 'ptc')
  assertFail(run({ summary: { hasPtc: true } }), 'ptc')
  assertFail(run({ decision: { degraded: null, latencyMs: 10, summary: { hasPtc: true } } }), 'ptc')
})

test('guard 5: vuot ngan sach -> budget', () => {
  assertFail(run({ agent: { id: 'agent-1', budget: { used: 101, limit: 100 } } }), 'budget')
})

test('guard 6: decision degraded -> degraded', () => {
  assertFail(run({ decision: { degraded: 'NO_CREDENTIAL', latencyMs: 0 } }), 'degraded')
})

test('guard 7: route khong phai direct -> route', () => {
  assertFail(run({ route: { kind: 'passthrough', reason: 'x', toolCall: null } }), 'route')
  assertFail(run({ route: null }), 'route')
})

test('guard 8: cooldown, thieu khoa, hoac qua timeoutMs -> unavailable', () => {
  assertFail(run({ decision: { degraded: null, latencyMs: 10, cooldownUntil: NOW + 1 } }), 'unavailable')
  assertFail(run({ config: { ...base().config, apiKey: '' } }), 'unavailable')
  assertFail(run({ decision: { degraded: null, latencyMs: 15001 } }), 'unavailable')
})

test('thu tu first-fail: guard 1 thang guard 4', () => {
  const result = run({ options: { purpose: 'compaction' }, summary: { hasRunCode: true } })
  assertFail(result, 'not-conversation')
})

test('thuan tuy: khong doc dong ho, bien moi truong hay Math.random', () => {
  const source = readFileSync(new URL('../../src/cerebellum/guards.js', import.meta.url), 'utf8')
  assert.equal(/Date\.now|new Date\(|process\.env|Math\.random/.test(source), false)
})

test('dau vao rac: khong nem, luon tra pass boolean va reason hop le', () => {
  for (const input of [undefined, null, [], 'x', 42]) {
    const result = guardsPass(input)
    assert.equal(typeof result.pass, 'boolean')
    assert.ok(result.reason === null || typeof result.reason === 'string')
  }
})
