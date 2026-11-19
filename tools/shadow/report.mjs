#!/usr/bin/env node
/**
 * Tong hop log shadow 24h cua cerebellum (issue #8).
 *
 * Vi sao can script nay: mot lan chay shadow 24h sinh ra hang nghin dong JSONL.
 * Doc bang mat khong tra loi duoc cau hoi cua cong: co bao nhieu lan
 * `would-serve`, bao nhieu lan `skip`, va vi sao. Script doc log, dem theo
 * `kind`/`reason`, tinh ti le `would-serve` / `skip`, va in ra bang.
 *
 * Hinh dang dong do `src/cerebellum/index.js` ghi:
 *
 *   {"event":"armed","mode":"shadow","maxInterventions":3}
 *   {"event":"skip","reason":"not-enabled","sessionId":"..."}
 *   {"event":"would-serve","reason":null,"mode":"shadow","route":"direct",
 *    "routeReason":"...","tool":"read","sessionId":"...","messageCount":12}
 *
 * Truong that trong log la `event`, khong phai `kind`. Script doc `kind` truoc
 * roi `event` de ca hai hinh dang deu dung duoc; trong bao cao, ca hai deu duoc
 * goi la `kind` (alias), dung nhu yeu cau cua issue.
 *
 * Script thuan: khong doc dong ho, khong doc bien moi truong, khong goi mang.
 * `startedAt`/`endedAt` duoc truyen vao tu `run.json` cua runner.
 *
 * Dung:
 *   node tools/shadow/report.mjs --log <path> [--run <run.json>]
 *        [--md <out.md>] [--json] [--min-hours 24] [--require-would-serve]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Path for the report. Keep it relative to cwd when possible; otherwise show
 * only the basename. The report is meant to be pasted into an issue, so an
 * absolute machine path must not leak into it.
 */
function displayPath(value) {
  if (typeof value !== 'string' || value === '') return '(khong ro)'
  const absolute = resolve(value)
  const rel = relative(process.cwd(), absolute)
  if (rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)) return rel
  return basename(absolute)
}

/**
 * Doc JSONL. Dong trong bi bo qua; dong hong duoc dem vao `errors`, khong nem.
 * BOM o dau file bi bo (Windows PowerShell 5.1 ghi UTF-8 co BOM).
 */
export function parseLogText(text) {
  const records = []
  const errors = []
  if (typeof text !== 'string') return { records, errors }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (line === '') continue
    try {
      const value = JSON.parse(line)
      if (isPlainObject(value)) records.push(value)
      else errors.push({ line: i + 1, message: 'khong phai object' })
    } catch (error) {
      errors.push({ line: i + 1, message: String(error?.message ?? error) })
    }
  }
  return { records, errors }
}

/** `kind` la alias cua `event`; ca hai deu duoc chap nhan. */
export function kindOf(record) {
  if (!isPlainObject(record)) return 'unknown'
  if (typeof record.kind === 'string' && record.kind !== '') return record.kind
  if (typeof record.event === 'string' && record.event !== '') return record.event
  return 'unknown'
}

function reasonOf(record) {
  if (!isPlainObject(record)) return '(none)'
  const reason = record.reason
  return typeof reason === 'string' && reason !== '' ? reason : '(none)'
}

function parseDate(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

function sortedEntries(map) {
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

function percent(value) {
  if (value === null) return 'n/a'
  return `${(value * 100).toFixed(1)}%`
}

/**
 * Tom tat thuan tu danh sach record.
 *
 * @param {object[]} records
 * @param {object} [options] { startedAt, endedAt, minHours, unparsedLines }
 */
export function buildSummary(records, options = {}) {
  const list = Array.isArray(records) ? records : []
  const minHours = Number.isFinite(options.minHours) ? options.minHours : 24
  const startedAt = parseDate(options.startedAt)
  const endedAt = parseDate(options.endedAt)

  const kinds = new Map()
  const reasons = new Map()
  const sessions = new Map()
  const tools = new Map()
  const modes = new Map()
  let maxMessageCount = 0

  for (const record of list) {
    const kind = kindOf(record)
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1)

    const reason = reasonOf(record)
    const reasonKey = `${kind}\u0000${reason}`
    reasons.set(reasonKey, (reasons.get(reasonKey) ?? 0) + 1)

    if (typeof record.mode === 'string' && record.mode !== '') {
      modes.set(record.mode, (modes.get(record.mode) ?? 0) + 1)
    }
    if (typeof record.tool === 'string' && record.tool !== '') {
      tools.set(record.tool, (tools.get(record.tool) ?? 0) + 1)
    }
    if (Number.isFinite(record.messageCount)) {
      maxMessageCount = Math.max(maxMessageCount, record.messageCount)
    }

    if (typeof record.sessionId === 'string' && record.sessionId !== '') {
      const entry = sessions.get(record.sessionId) ?? {
        sessionId: record.sessionId,
        total: 0,
        wouldServe: 0,
        skip: 0,
        lastMessageCount: 0,
      }
      entry.total += 1
      if (kind === 'would-serve') entry.wouldServe += 1
      if (kind === 'skip') entry.skip += 1
      if (Number.isFinite(record.messageCount)) {
        entry.lastMessageCount = Math.max(entry.lastMessageCount, record.messageCount)
      }
      sessions.set(record.sessionId, entry)
    }
  }

  const kindCounts = sortedEntries(kinds)
  const reasonCounts = sortedEntries(reasons).map(({ key, count }) => {
    const [kind, reason] = key.split('\u0000')
    return { kind, reason, count }
  })

  const wouldServe = kinds.get('would-serve') ?? 0
  const skip = kinds.get('skip') ?? 0
  const serve = kinds.get('serve') ?? 0
  const errors = kinds.get('error') ?? 0
  const invalidCall = reasonCounts
    .filter((entry) => entry.kind === 'skip' && entry.reason === 'invalid-call')
    .reduce((sum, entry) => sum + entry.count, 0)
  const notEnabled = reasonCounts
    .filter((entry) => entry.kind === 'skip' && entry.reason === 'not-enabled')
    .reduce((sum, entry) => sum + entry.count, 0)

  // `not-enabled` is a guard result for a session that was not opted in. The
  // listener is global, so every other session writes it. It is not a decision
  // of the enabled session, so it must not dilute the ratio.
  const decisions = wouldServe + skip - notEnabled
  const wouldServeRatio = decisions === 0 ? null : wouldServe / decisions

  const durationHours =
    startedAt !== null && endedAt !== null ? (endedAt - startedAt) / 3600000 : null

  const verdict = decideVerdict({
    total: list.length,
    decisions,
    wouldServe,
    serve,
    invalidCall,
    notEnabled,
    durationHours,
    minHours,
  })

  return {
    total: list.length,
    kinds: kindCounts,
    reasons: reasonCounts,
    sessions: [...sessions.values()].sort((a, b) => b.total - a.total),
    tools: sortedEntries(tools),
    modes: sortedEntries(modes),
    wouldServe,
    skip,
    serve,
    errors,
    decisions,
    wouldServeRatio,
    invalidCall,
    notEnabled,
    unparsedLines: Number.isFinite(options.unparsedLines) ? options.unparsedLines : 0,
    maxMessageCount,
    startedAt: startedAt === null ? null : new Date(startedAt).toISOString(),
    endedAt: endedAt === null ? null : new Date(endedAt).toISOString(),
    durationHours,
    minHours,
    verdict,
  }
}

function decideVerdict(input) {
  if (input.serve > 0) {
    return {
      code: 'ENFORCE-LEAK',
      detail:
        'Shadow mode ghi mot dong `serve`. Mode phai la shadow va khong duoc phat stream tong hop.',
    }
  }
  if (input.total === 0) {
    return { code: 'NO-DATA', detail: 'Log rong. Kiem tra logPath, sessionId va plugin da mount chua.' }
  }
  if (input.decisions === 0) {
    if (input.notEnabled > 0) {
      return {
        code: 'NOT-ENABLED',
        detail:
          'Moi dong skip la `not-enabled`: session id trong lop phu khong khop session dang chay.',
      }
    }
    return {
      code: 'NO-DECISIONS',
      detail: 'Chi co dong vong doi (`armed`/`dispose`/`error`), khong co buoc quyet dinh nao.',
    }
  }
  if (input.wouldServe === 0 && input.invalidCall > 0) {
    return {
      code: 'BLOCKED',
      detail:
        'Khong co `would-serve` va co it nhat mot buoc `skip: invalid-call`: guard da pass nhung tool-call thieu tham so bat buoc. Log ghi truoc #17 thi binh thuong; log sau #20/#21 thi can xem.',
    }
  }
  if (input.wouldServe === 0) {
    return { code: 'NO-WOULD-SERVE', detail: 'Khong co lan nao `would-serve`. Xem bang ly do de biet vi sao.' }
  }
  if (input.durationHours === null) {
    return {
      code: 'INCOMPLETE',
      detail: 'Khong xac dinh duoc cua so quan sat (thieu startedAt/endedAt trong run.json).',
    }
  }
  if (input.durationHours < input.minHours) {
    return {
      code: 'INCOMPLETE',
      detail: `Cua so quan sat ${input.durationHours.toFixed(1)} h < ${input.minHours} h.`,
    }
  }
  return { code: 'READY', detail: 'Du 24h, co `would-serve`, khong co `serve`.' }
}

export function formatKindTable(summary) {
  const rows = summary.kinds.map((entry) => `| ${entry.key} | ${entry.count} |`)
  return ['| kind | count |', '|---|---:|', ...rows].join('\n')
}

export function formatReasonTable(summary) {
  const rows = summary.reasons.map(
    (entry) => `| ${entry.kind} | ${entry.reason} | ${entry.count} |`,
  )
  return ['| kind | reason | count |', '|---|---|---:|', ...rows].join('\n')
}

export function formatSessionTable(summary) {
  if (summary.sessions.length === 0) return '_Khong co sessionId nao trong log._'
  const rows = summary.sessions.map(
    (entry) =>
      `| ${entry.sessionId} | ${entry.total} | ${entry.wouldServe} | ${entry.skip} | ${entry.lastMessageCount} |`,
  )
  return [
    '| sessionId | total | would-serve | skip | messageCount |',
    '|---|---:|---:|---:|---:|',
    ...rows,
  ].join('\n')
}

export function formatReport(summary, meta = {}) {
  const logPath = typeof meta.logPath === 'string' ? meta.logPath : '(khong ro)'
  const runPath = typeof meta.runPath === 'string' ? meta.runPath : '(khong ro)'
  const window =
    summary.startedAt === null && summary.endedAt === null
      ? '(khong xac dinh)'
      : `${summary.startedAt ?? '?'} -> ${summary.endedAt ?? '?'}`
  const duration =
    summary.durationHours === null ? '(khong xac dinh)' : `${summary.durationHours.toFixed(1)} h`

  const missing = []
  if (summary.serve > 0) missing.push('- Co dong `serve`: mode khong phai shadow, hoac plugin da phat stream.')
  if (summary.total === 0) missing.push('- Log rong: chua co buoc nao chay qua cerebellum.')
  if (summary.decisions === 0) {
    if (summary.notEnabled > 0) {
      missing.push('- Moi dong skip la `not-enabled`: session id trong lop phu khong khop session dang chay.')
    } else {
      missing.push('- Chua co dong `would-serve`/`skip` nao.')
    }
  }
  if (summary.wouldServe === 0 && summary.invalidCall > 0) {
    missing.push('- Khong co `would-serve`, co buoc `invalid-call`: thieu tham so bat buoc. Truoc #17 la binh thuong; sau #20/#21 thi can xem.')
  } else if (summary.wouldServe === 0) {
    missing.push('- Khong co `would-serve`: xem bang ly do.')
  }
  if (summary.durationHours === null) {
    missing.push('- Khong xac dinh duoc cua so quan sat: thieu startedAtUtc/endedAtUtc trong run.json.')
  } else if (summary.durationHours < summary.minHours) {
    missing.push(`- Cua so quan sat moi ${summary.durationHours.toFixed(1)} h, can >= ${summary.minHours} h.`)
  }
  if (missing.length === 0) missing.push('- Khong con thieu theo cac kiem tra tu dong.')

  return [
    '# Shadow 24h - bao cao',
    '',
    `**Trang thai:** \`${summary.verdict.code}\` - ${summary.verdict.detail}`,
    '',
    '## 0. Cua so quan sat',
    '',
    `- Bat dau / ket thuc: ${window}`,
    `- Thoi luong: ${duration} (yeu cau >= ${summary.minHours} h)`,
    `- Log: \`${logPath}\` (${summary.total} dong, ${summary.unparsedLines} dong khong doc duoc)`,
    `- Run: \`${runPath}\``,
    `- Session: ${summary.sessions.length === 0 ? '(khong co)' : summary.sessions.map((s) => s.sessionId).join(', ')}`,
    '',
    '## 1. Dem theo `kind`',
    '',
    formatKindTable(summary),
    '',
    '## 2. Dem theo `kind` / `reason`',
    '',
    formatReasonTable(summary),
    '',
    '## 3. Ti le `would-serve` / `skip`',
    '',
    '| chi so | gia tri |',
    '|---|---:|',
    `| would-serve | ${summary.wouldServe} |`,
    `| skip (tong) | ${summary.skip} |`,
    `| skip not-enabled (loai khoi mau so) | ${summary.notEnabled} |`,
    `| quyet dinh (would-serve + skip - not-enabled) | ${summary.decisions} |`,
    `| ti le would-serve | ${percent(summary.wouldServeRatio)} |`,
    `| serve (khong duoc phep o shadow) | ${summary.serve} |`,
    '',
    '## 4. Theo session',
    '',
    formatSessionTable(summary),
    '',
    '## 5. Tin hieu',
    '',
    `- \`invalid-call\`: ${summary.invalidCall}`,
    `- \`not-enabled\`: ${summary.notEnabled}`,
    `- \`error\`: ${summary.errors}`,
    `- Dong khong doc duoc: ${summary.unparsedLines}`,
    `- messageCount lon nhat: ${summary.maxMessageCount}`,
    `- mode da thay: ${summary.modes.length === 0 ? '(khong co)' : summary.modes.map((m) => `${m.key}=${m.count}`).join(', ')}`,
    '',
    '## 6. Ket luan',
    '',
    `${summary.verdict.code}: ${summary.verdict.detail}`,
    '',
    '## 7. Con thieu',
    '',
    ...missing,
    '',
  ].join('\n')
}

function parseArgv(argv) {
  const out = {
    log: '',
    run: '',
    md: '',
    json: false,
    minHours: 24,
    requireWouldServe: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--json') { out.json = true; continue }
    if (token === '--require-would-serve') { out.requireWouldServe = true; continue }
    if (token === '--help' || token === '-h') { out.help = true; continue }
    if (!token.startsWith('--')) return { error: `tham so khong hieu: ${token}` }
    const key = token.slice(2)
    if (!['log', 'run', 'md', 'min-hours'].includes(key)) return { error: `co khong hieu: --${key}` }
    const value = argv[i + 1]
    if (value === undefined) return { error: `--${key} can mot gia tri` }
    if (key === 'log') out.log = value
    if (key === 'run') out.run = value
    if (key === 'md') out.md = value
    if (key === 'min-hours') {
      const n = Number(value)
      if (!Number.isFinite(n) || n < 0) return { error: '--min-hours phai la so >= 0' }
      out.minHours = n
    }
    i += 1
  }
  return out
}

/**
 * CLI. Tra ve exit code thay vi goi `process.exit` de test goi truc tiep duoc.
 */
export function main(argv, io = {}) {
  const write = io.write ?? ((text) => process.stdout.write(text))
  const writeError = io.writeError ?? ((text) => process.stderr.write(text))
  const readFile = io.readFile ?? ((path, encoding) => readFileSync(path, encoding))
  const writeFile = io.writeFile ?? ((path, text) => writeFileSync(path, text))
  const makeDir = io.makeDir ?? ((path) => mkdirSync(path, { recursive: true }))

  const args = parseArgv(argv)
  if (args.error) {
    writeError(`report: ${args.error}\n`)
    return 2
  }
  if (args.help) {
    write('Dung: node tools/shadow/report.mjs --log <path> [--run <run.json>] [--md <out.md>] [--json] [--min-hours 24] [--require-would-serve]\n')
    write('Exit: 0 ok; 2 args; 3 unreadable; 4 no would-serve; 5 cannot write --md; 6 ENFORCE-LEAK\n')
    return 0
  }
  if (!args.log) {
    writeError('report: thieu --log <path>\n')
    return 2
  }

  let text
  try {
    text = readFile(resolve(args.log), 'utf8')
  } catch (error) {
    writeError(`report: khong doc duoc ${args.log}: ${error?.message ?? error}\n`)
    return 3
  }

  let run = {}
  if (args.run) {
    try {
      run = JSON.parse(readFile(resolve(args.run), 'utf8').replace(/^\uFEFF/, ''))
    } catch (error) {
      writeError(`report: khong doc duoc --run ${args.run}: ${error?.message ?? error}\n`)
      return 3
    }
    if (!isPlainObject(run)) run = {}
  }

  const parsed = parseLogText(text)
  const summary = buildSummary(parsed.records, {
    startedAt: run.startedAtUtc ?? null,
    endedAt: run.endedAtUtc ?? null,
    minHours: args.minHours,
    unparsedLines: parsed.errors.length,
  })

  if (args.json) {
    write(`${JSON.stringify(summary, null, 2)}\n`)
  } else {
    write(`${formatKindTable(summary)}\n\n`)
    write(`would-serve: ${summary.wouldServe} | skip: ${summary.skip} | ti le: ${percent(summary.wouldServeRatio)}\n`)
    write(`trang thai: ${summary.verdict.code} - ${summary.verdict.detail}\n`)
  }

  if (args.md) {
    try {
      const outPath = resolve(args.md)
      makeDir(dirname(outPath))
      writeFile(outPath, formatReport(summary, { logPath: displayPath(args.log), runPath: displayPath(args.run) }))
      if (args.json) writeError(`report: da ghi ${outPath}\n`)
      else write(`report: da ghi ${outPath}\n`)
    } catch (error) {
      writeError(`report: khong ghi duoc --md ${args.md}: ${error?.message ?? error}\n`)
      return 5
    }
  }

  if (summary.verdict.code === 'ENFORCE-LEAK') {
    writeError('report: ENFORCE-LEAK - shadow da phat stream; exit 6\n')
    return 6
  }

  if (args.requireWouldServe && summary.wouldServe === 0) {
    writeError('report: khong co `would-serve` nao (--require-would-serve)\n')
    return 4
  }

  return 0
}

const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (invokedDirectly) {
  process.exitCode = main(process.argv.slice(2))
}
