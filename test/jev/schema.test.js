/** Test cho schema.js: cau hinh sai khong duoc lam hong profile. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateConfig, resolveApiKey, DEFAULTS } from '../../src/jev/schema.js'

test('config rong tra ve toan bo mac dinh, khong warning', () => {
  for (const input of [undefined, null, {}, []]) {
    const { config, warnings } = validateConfig(input)
    assert.equal(warnings.length, 0, `input ${JSON.stringify(input)} khong duoc warning`)
    for (const key of Object.keys(DEFAULTS)) {
      if (key === 'thresholds') continue
      assert.deepEqual(config[key], DEFAULTS[key], `truong ${key} phai bang mac dinh`)
    }
  }
})

test('khong bao gio nem du input la gi', () => {
  const inputs = [undefined, null, 0, '', 'abc', [], [1, 2], true, () => {}, Symbol('x')]
  for (const input of inputs) {
    assert.doesNotThrow(() => validateConfig(input), `khong duoc nem voi ${String(input)}`)
  }
})

test('giu nguyen gia tri hop le', () => {
  const { config } = validateConfig({
    enabled: false,
    model: 'my-model',
    maxInFlight: 7,
    timeoutMs: 5000,
    mode: 'enforce',
  })
  assert.equal(config.enabled, false)
  assert.equal(config.model, 'my-model')
  assert.equal(config.maxInFlight, 7)
  assert.equal(config.timeoutMs, 5000)
  assert.equal(config.mode, 'enforce')
})

test('truong khong xac dinh bi bo qua kem warning', () => {
  const { warnings, config } = validateConfig({ khong_ton_tai: 1 })
  assert.ok(warnings.some((w) => w.includes('khong_ton_tai')))
  assert.equal('khong_ton_tai' in config, false)
})

test('sai kieu thi giu mac dinh va canh bao', () => {
  const { config, warnings } = validateConfig({ telemetryEnabled: 'yes', model: 42 })
  assert.equal(config.telemetryEnabled, DEFAULTS.telemetryEnabled)
  assert.equal(config.model, DEFAULTS.model)
  assert.ok(warnings.length >= 2)
})

test('enabled sai kieu thi TAT plugin (fail-closed)', () => {
  for (const bad of ['yes', 'false', 0, 1, null, {}]) {
    const { config, warnings } = validateConfig({ enabled: bad })
    assert.equal(config.enabled, false, `enabled=${JSON.stringify(bad)} phai bi tat`)
    assert.ok(
      warnings.some((w) => w.includes('enabled')),
      `phai co canh bao cho enabled=${JSON.stringify(bad)}`,
    )
  }
})

test('enabled boolean dung thi giu nguyen', () => {
  assert.equal(validateConfig({ enabled: false }).config.enabled, false)
  assert.equal(validateConfig({ enabled: true }).config.enabled, true)
})

test('mode la khong hop le thi quay ve mac dinh', () => {
  const { config, warnings } = validateConfig({ mode: 'wat' })
  assert.equal(config.mode, DEFAULTS.mode)
  assert.ok(warnings.some((w) => w.includes('mode')))
})

test('maxInFlight = 0 bi day len 1', () => {
  const { config } = validateConfig({ maxInFlight: 0 })
  assert.equal(config.maxInFlight, 1)
})

test('timeoutMs qua nho bi day len 100', () => {
  const { config } = validateConfig({ timeoutMs: 5 })
  assert.equal(config.timeoutMs, 100)
})

test('so am bi coi la khong hop le', () => {
  const { config } = validateConfig({ cacheSize: -5 })
  assert.equal(config.cacheSize, DEFAULTS.cacheSize)
})

test('thresholds giu trong [0,1]', () => {
  const { config, warnings } = validateConfig({
    thresholds: { escalate: 0.7, externalWriteMin: 2, khong_co: 1 },
  })
  assert.equal(config.thresholds.escalate, 0.7)
  assert.equal(config.thresholds.externalWriteMin, DEFAULTS.thresholds.externalWriteMin)
  assert.equal('khong_co' in config.thresholds, false)
  assert.ok(warnings.some((w) => w.includes('externalWriteMin')))
})

test('resolveApiKey: env duoc uu tien hon config', () => {
  const config = { ...DEFAULTS, apiKeyEnv: 'MY_KEY', apiKey: 'from-config' }
  assert.equal(resolveApiKey(config, { MY_KEY: 'from-env' }), 'from-env')
  assert.equal(resolveApiKey(config, {}), 'from-config')
  assert.equal(resolveApiKey({ ...DEFAULTS, apiKey: '' }, {}), '')
})

test('resolveApiKey: env rong thi roi ve config', () => {
  const config = { ...DEFAULTS, apiKeyEnv: 'MY_KEY', apiKey: 'fallback' }
  assert.equal(resolveApiKey(config, { MY_KEY: '   ' }), 'fallback')
})

test('khong mutate object dau vao', () => {
  const input = { thresholds: { escalate: 0.9 } }
  const copy = JSON.parse(JSON.stringify(input))
  validateConfig(input)
  assert.deepEqual(input, copy)
})
