// Tổng hợp log shadow 24h: test thuần, không spawn, chạy được trên CI.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSummary, formatReport, kindOf, main, parseLogText } from '../../tools/shadow/report.mjs'

function withTempDir(run) {
  const dir = mkdtempSync(join(tmpdir(), 'aivora-shadow-report-'))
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

function writeLog(dir, lines) {
  const path = join(dir, 'cerebellum.jsonl')
  writeFileSync(path, `${lines.join('\n')}\n`)
  return path
}

const WINDOW = {
  startedAt: '2026-11-18T00:00:00.000Z',
  endedAt: '2026-11-19T01:00:00.000Z',
  minHours: 24,
}

test('parseLogText bo BOM, bo dong trong, dem dong hong', () => {
  const text = '\uFEFF{"event":"armed"}\n\nnot json\n[1,2]\n{"kind":"skip","reason":"not-enabled"}\n'
  const { records, errors } = parseLogText(text)
  assert.equal(records.length, 2)
  assert.equal(errors.length, 2)
  assert.equal(kindOf(records[0]), 'armed')
  assert.equal(kindOf(records[1]), 'skip')
})

test('buildSummary dem kind/reason, tinh ti le tren quyet dinh', () => {
  const records = [
    { event: 'armed', mode: 'shadow' },
    { event: 'skip', reason: 'invalid-call', sessionId: 's-1', messageCount: 2 },
    { event: 'skip', reason: 'invalid-call', sessionId: 's-1', messageCount: 3 },
    {
      event: 'would-serve',
      reason: null,
      mode: 'shadow',
      route: 'direct',
      tool: 'read',
      sessionId: 's-1',
      messageCount: 4,
    },
    { event: 'skip', reason: 'not-enabled', sessionId: 's-2', messageCount: 1 },
  ]
  const summary = buildSummary(records, WINDOW)

  assert.equal(summary.wouldServe, 1)
  assert.equal(summary.skip, 3)
  assert.equal(summary.decisions, 3)
  assert.equal(summary.wouldServeRatio, 1 / 3)
  assert.equal(summary.invalidCall, 2)
  assert.equal(summary.notEnabled, 1)
  assert.equal(summary.durationHours, 25)
  assert.equal(summary.verdict.code, 'READY')
  assert.deepEqual(summary.kinds.map((entry) => entry.key), ['skip', 'armed', 'would-serve'])
  assert.equal(summary.sessions[0].sessionId, 's-1')
  assert.equal(summary.sessions[0].total, 3)
  assert.equal(summary.sessions[1].sessionId, 's-2')
})

test('buildSummary chi dem quyet dinh trong ti le, khong dem armed/dispose', () => {
  const records = [
    { event: 'armed' },
    { event: 'would-serve' },
    { event: 'skip', reason: 'route' },
    { event: 'dispose' },
  ]
  const summary = buildSummary(records, WINDOW)
  assert.equal(summary.decisions, 2)
  assert.equal(summary.wouldServeRatio, 0.5)
})

test('kind la alias cua event', () => {
  const summary = buildSummary([
    { kind: 'would-serve' },
    { kind: 'skip', reason: 'route' },
  ], WINDOW)
  assert.equal(summary.wouldServe, 1)
  assert.equal(summary.skip, 1)
})

test('verdict BLOCKED khi moi buoc la invalid-call (#15)', () => {
  const records = [
    { event: 'armed' },
    { event: 'skip', reason: 'invalid-call' },
    { event: 'skip', reason: 'invalid-call' },
    { event: 'skip', reason: 'invalid-call' },
  ]
  const summary = buildSummary(records, WINDOW)
  assert.equal(summary.wouldServe, 0)
  assert.equal(summary.invalidCall, 3)
  assert.equal(summary.verdict.code, 'BLOCKED')
})

test('verdict ENFORCE-LEAK khi shadow ghi serve', () => {
  const summary = buildSummary([{ event: 'serve' }, { event: 'would-serve' }], WINDOW)
  assert.equal(summary.verdict.code, 'ENFORCE-LEAK')
})

test('verdict NO-DATA, NO-DECISIONS, NO-WOULD-SERVE', () => {
  assert.equal(buildSummary([]).verdict.code, 'NO-DATA')
  assert.equal(buildSummary([{ event: 'armed' }]).verdict.code, 'NO-DECISIONS')
  assert.equal(
    buildSummary([{ event: 'armed' }, { event: 'skip', reason: 'route' }], WINDOW).verdict.code,
    'NO-WOULD-SERVE',
  )
})

test('verdict INCOMPLETE khi thieu cua so hoac duoi 24h', () => {
  const noWindow = buildSummary([{ event: 'would-serve' }, { event: 'skip', reason: 'route' }])
  assert.equal(noWindow.verdict.code, 'INCOMPLETE')

  const short = buildSummary(
    [{ event: 'would-serve' }, { event: 'skip', reason: 'route' }],
    {
      startedAt: '2026-11-18T00:00:00.000Z',
      endedAt: '2026-11-18T23:00:00.000Z',
      minHours: 24,
    },
  )
  assert.equal(short.verdict.code, 'INCOMPLETE')
})

test('formatReport co bang kind, ti le va ket luan', () => {
  const summary = buildSummary(
    [
      { event: 'armed' },
      { event: 'would-serve', sessionId: 's-1' },
      { event: 'skip', reason: 'invalid-call', sessionId: 's-1' },
    ],
    WINDOW,
  )
  const report = formatReport(summary, { logPath: 'logs/cerebellum.jsonl', runPath: 'run.json' })
  assert.match(report, /## 1\. Dem theo `kind`/)
  assert.match(report, /\| would-serve \| 1 \|/)
  assert.match(report, /\| ti le would-serve \| 50\.0% \|/)
  assert.match(report, /READY/)
})

test('main --json in JSON va tra 0', () => {
  withTempDir((dir) => {
    const log = writeLog(dir, ['{"event":"armed"}', '{"event":"skip","reason":"invalid-call"}'])
    const cap = capture()
    const code = main(['--log', log, '--json'], cap.io)
    assert.equal(code, 0)
    const parsed = JSON.parse(cap.out.join(''))
    assert.equal(parsed.verdict.code, 'BLOCKED')
    assert.equal(parsed.invalidCall, 1)
  })
})

test('main --md ghi bao cao va van in bang', () => {
  withTempDir((dir) => {
    const log = writeLog(dir, [
      '{"event":"armed"}',
      '{"event":"would-serve","sessionId":"s-1"}',
      '{"event":"skip","reason":"invalid-call","sessionId":"s-1"}',
    ])
    const runPath = join(dir, 'run.json')
    writeFileSync(
      runPath,
      JSON.stringify({
        startedAtUtc: '2026-11-18T00:00:00.000Z',
        endedAtUtc: '2026-11-19T01:00:00.000Z',
      }),
    )
    const md = join(dir, 'report.md')
    const cap = capture()
    const code = main(['--log', log, '--run', runPath, '--md', md], cap.io)
    assert.equal(code, 0)
    const text = readFileSync(md, 'utf8')
    assert.match(text, /## 5\. Tin hieu/)
    assert.match(text, /\| would-serve \| 1 \|/)
    assert.match(text, /READY/)
    assert.match(cap.out.join(''), /\| kind \| count \|/)
  })
})

test('main --require-would-serve tra 4 khi khong co would-serve', () => {
  withTempDir((dir) => {
    const log = writeLog(dir, ['{"event":"armed"}', '{"event":"skip","reason":"invalid-call"}'])
    const cap = capture()
    assert.equal(main(['--log', log, '--require-would-serve'], cap.io), 4)
    assert.match(cap.err.join(''), /would-serve/)
  })
})

test('main tra ma loi cho thieu file va tham so sai', () => {
  withTempDir((dir) => {
    const cap = capture()
    assert.equal(main(['--log', join(dir, 'missing.jsonl')], cap.io), 3)
    assert.equal(main([], cap.io), 2)
    assert.equal(main(['--nope'], cap.io), 2)
    assert.equal(main(['--log', join(dir, 'x'), '--min-hours', 'abc'], cap.io), 2)
  })
})

test('main tra 6 khi ENFORCE-LEAK, ke ca co --require-would-serve', () => {
  withTempDir((dir) => {
    const log = writeLog(dir, ['{"event":"serve"}'])
    const cap = capture()
    assert.equal(main(['--log', log], cap.io), 6)
    assert.equal(main(['--log', log, '--require-would-serve'], cap.io), 6)
    assert.match(cap.err.join(''), /ENFORCE-LEAK/)
  })
})

test('verdict NOT-ENABLED khi moi dong skip la not-enabled', () => {
  const summary = buildSummary(
    [
      { event: 'armed' },
      { event: 'skip', reason: 'not-enabled', sessionId: 's-1' },
      { event: 'skip', reason: 'not-enabled', sessionId: 's-2' },
    ],
    WINDOW,
  )
  assert.equal(summary.decisions, 0)
  assert.equal(summary.wouldServeRatio, null)
  assert.equal(summary.verdict.code, 'NOT-ENABLED')
})

test('formatReport noi ro thieu run.json khi duration null', () => {
  const summary = buildSummary([{ event: 'would-serve' }, { event: 'skip', reason: 'route' }])
  const report = formatReport(summary)
  assert.match(report, /thieu startedAtUtc\/endedAtUtc/)
})

test('ti le bo not-enabled khoi mau so', () => {
  const summary = buildSummary(
    [
      { event: 'would-serve' },
      { event: 'skip', reason: 'route' },
      { event: 'skip', reason: 'not-enabled' },
    ],
    WINDOW,
  )
  assert.equal(summary.decisions, 2)
  assert.equal(summary.wouldServeRatio, 0.5)
})

test('kind la dem duoc, khong crash', () => {
  const summary = buildSummary([{ event: 'mystery' }], WINDOW)
  assert.equal(summary.total, 1)
  assert.equal(summary.kinds[0].key, 'mystery')
})

test('main --json va --md cung luc', () => {
  withTempDir((dir) => {
    const log = writeLog(dir, ['{"event":"would-serve"}'])
    const md = join(dir, 'report.md')
    const cap = capture()
    assert.equal(main(['--log', log, '--json', '--md', md], cap.io), 0)
    assert.doesNotThrow(() => JSON.parse(cap.out.join('')))
    assert.match(readFileSync(md, 'utf8'), /## 1\. Dem theo `kind`/)
  })
})

test('main --min-hours 0 chap nhan cua so 0h', () => {
  withTempDir((dir) => {
    const log = writeLog(dir, ['{"event":"would-serve"}'])
    const runPath = join(dir, 'run.json')
    writeFileSync(
      runPath,
      JSON.stringify({
        startedAtUtc: '2026-11-18T00:00:00.000Z',
        endedAtUtc: '2026-11-18T00:00:00.000Z',
      }),
    )
    const cap = capture()
    assert.equal(main(['--log', log, '--run', runPath, '--min-hours', '0'], cap.io), 0)
    assert.match(cap.out.join(''), /READY/)
  })
})

test('main --md khong ghi duong dan tuyet doi cua may', () => {
  withTempDir((dir) => {
    const log = writeLog(dir, ['{"event":"would-serve"}'])
    const md = join(dir, 'report.md')
    const cap = capture()
    assert.equal(main(['--log', log, '--md', md], cap.io), 0)
    const text = readFileSync(md, 'utf8')
    assert.equal(text.includes(dir), false)
    assert.match(text, /cerebellum\.jsonl/)
  })
})
