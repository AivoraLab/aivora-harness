// Overlay generator: test thuần, không spawn, chạy được trên CI.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildOverlay, main } from '../../tools/shadow/overlay.mjs'

const BASE = {
  sessionId: 's-1-abcdef',
  logPath: 'logs/cerebellum.jsonl',
}

function withTempDir(run) {
  const dir = mkdtempSync(join(tmpdir(), 'aivora-shadow-overlay-'))
  try {
    return run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function capture() {
  const out = []
  const err = []
  return {
    out,
    err,
    io: {
      write: (text) => out.push(text),
      writeError: (text) => err.push(text),
    },
  }
}

test('overlay mac dinh dat shadow cho dung mot session', () => {
  const yaml = buildOverlay(BASE)
  assert.match(yaml, /^- id: aivora-cerebellum$/m)
  assert.match(yaml, /^  config:$/m)
  assert.match(yaml, /^    enabled: true$/m)
  assert.match(yaml, /^    mode: shadow$/m)
  assert.match(yaml, /^    maxInterventions: 3$/m)
  assert.match(yaml, /^    enabledSessions:$/m)
  assert.match(yaml, /^      - 's-1-abcdef'$/m)
  assert.match(yaml, /^    budgetTokens: 24000$/m)
  assert.match(yaml, /^    timeoutMs: 15000$/m)
  assert.match(yaml, /^    logPath: 'logs\/cerebellum.jsonl'$/m)
  assert.equal(yaml.includes('\t'), false)
})

test('overlay tu choi enforce va mode khac shadow', () => {
  assert.throws(() => buildOverlay({ ...BASE, mode: 'enforce' }), /shadow/)
  assert.throws(() => buildOverlay({ ...BASE, mode: 'off' }), /shadow/)
  assert.throws(() => buildOverlay({ ...BASE, mode: 'passthrough' }), /shadow/)
})

test('overlay tu choi sessionId rong, wildcard, hoac ky tu la', () => {
  assert.throws(() => buildOverlay({ ...BASE, sessionId: '' }), /sessionId/)
  assert.throws(() => buildOverlay({ ...BASE, sessionId: '   ' }), /sessionId/)
  assert.throws(() => buildOverlay({ ...BASE, sessionId: '*' }), /wildcard/)
  assert.throws(() => buildOverlay({ ...BASE, sessionId: '[a]' }), /wildcard/)
  assert.throws(() => buildOverlay({ ...BASE, sessionId: 'a b' }), /ky tu la/)
})

test('overlay tu choi logPath rong', () => {
  assert.throws(() => buildOverlay({ ...BASE, logPath: '' }), /logPath/)
  assert.throws(() => buildOverlay({ ...BASE, logPath: '   ' }), /logPath/)
})

test('overlay tu choi truong la va so sai', () => {
  assert.throws(() => buildOverlay({ ...BASE, extra: true }), /truong la/)
  assert.throws(() => buildOverlay({ ...BASE, maxInterventions: -1 }), /maxInterventions/)
  assert.throws(() => buildOverlay({ ...BASE, maxInterventions: 1.5 }), /maxInterventions/)
  assert.throws(() => buildOverlay({ ...BASE, budgetTokens: 0 }), /budgetTokens/)
  assert.throws(() => buildOverlay({ ...BASE, timeoutMs: -1 }), /timeoutMs/)
})

test('overlay insert dung plugin tuyet doi va id rieng', () => {
  const yaml = buildOverlay({ ...BASE, plugin: 'plugins/cerebellum/index.js' })
  assert.match(yaml, /^- insert:$/m)
  assert.match(yaml, /^    - id: aivora-cerebellum-shadow$/m)
  assert.match(yaml, /^      name: 'plugins\/cerebellum\/index\.js'$/m)
  assert.match(yaml, /^      config:$/m)
  assert.match(yaml, /^        mode: shadow$/m)
  assert.match(yaml, /^        enabledSessions:$/m)
})

test('overlay quote dau nhay don trong logPath', () => {
  const yaml = buildOverlay({ ...BASE, logPath: "logs/it's/cerebellum.jsonl" })
  assert.match(yaml, /logPath: 'logs\/it''s\/cerebellum\.jsonl'/)
})

test('main --spec --out ghi file', () => {
  withTempDir((dir) => {
    const spec = join(dir, 'spec.json')
    writeFileSync(spec, JSON.stringify(BASE))
    const out = join(dir, 'overlay.yml')
    const cap = capture()
    assert.equal(main(['--spec', spec, '--out', out], cap.io), 0)
    assert.equal(existsSync(out), true)
    const yaml = readFileSync(out, 'utf8')
    assert.match(yaml, /mode: shadow/)
    assert.match(yaml, /- 's-1-abcdef'/)
    assert.match(cap.out.join(''), /overlay\.yml/)
  })
})

test('main khong co --out thi in YAML ra stdout', () => {
  withTempDir((dir) => {
    const spec = join(dir, 'spec.json')
    writeFileSync(spec, JSON.stringify(BASE))
    const cap = capture()
    assert.equal(main(['--spec', spec], cap.io), 0)
    assert.match(cap.out.join(''), /^- id: aivora-cerebellum$/m)
  })
})

test('main tra 2 khi spec sai hoac mode enforce', () => {
  withTempDir((dir) => {
    const badJson = join(dir, 'bad.json')
    writeFileSync(badJson, '{not json')
    const cap = capture()
    assert.equal(main(['--spec', badJson], cap.io), 2)

    const enforce = join(dir, 'enforce.json')
    writeFileSync(enforce, JSON.stringify({ ...BASE, mode: 'enforce' }))
    const out = join(dir, 'overlay.yml')
    assert.equal(main(['--spec', enforce, '--out', out], cap.io), 2)
    assert.equal(existsSync(out), false)
    assert.match(cap.err.join(''), /enforce ngoai pham vi/)
  })
})

test('main tra 2 khi thieu --spec hoac co la', () => {
  const cap = capture()
  assert.equal(main([], cap.io), 2)
  assert.equal(main(['--nope'], cap.io), 2)
  assert.equal(main(['--spec'], cap.io), 2)
})
