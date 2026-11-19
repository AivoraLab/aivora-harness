#!/usr/bin/env node
/**
 * Sinh YAML overlay de bat shadow 24h cho DUNG MOT session (issue #8).
 *
 * Vi sao can file rieng thay vi noi chuoi trong PowerShell:
 *
 * 1. YAML co quoting va thut le; mot dau nhay sai lam config roi vao mac dinh.
 * 2. `logPath` va `sessionId` la du lieu may, khong duoc nam trong repo. File
 *    nay sinh ra chung tu mot spec JSON, va spec do do runner ghi.
 * 3. Mac dinh cua bundle KHONG bi dong toi: `cordis.patch.yml` van la
 *    `enabledSessions: []` + `logPath: ''`. File nay chi la lop phu cho mot
 *    lan chay cu the.
 *
 * Hai hinh dang:
 *
 * - Mac dinh (`- id: aivora-cerebellum`): danh cho profile da cai bundle. Day
 *   la duong chay that tren profile `desktop`.
 * - Co `plugin` (`- insert:` + duong dan tuyet doi): danh cho profile nhap
 *   khong cai bundle, dung de kiem tra overlay ma khong dong vao profile that.
 *
 * Tu choi `mode: enforce`. Script nay chi chuan bi shadow; bat enforce la quyet
 * dinh khac va phai lam bang tay sau khi cong shadow 24h xong (issue #8).
 *
 * Dung:
 *   node tools/shadow/overlay.mjs --spec <spec.json> [--out <overlay.yml>]
 *
 * spec.json:
 *   {
 *     "sessionId": "<session-id>",
 *     "logPath": "<duong-dan-tuyet-doi>/cerebellum.jsonl",
 *     "mode": "shadow",
 *     "maxInterventions": 3,
 *     "budgetTokens": 24000,
 *     "timeoutMs": 15000,
 *     "plugin": "<tuy-chon: duong-dan tuyet-doi toi src/cerebellum/index.js>"
 *   }
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ALLOWED_FIELDS = new Set([
  'sessionId',
  'logPath',
  'mode',
  'maxInterventions',
  'budgetTokens',
  'timeoutMs',
  'plugin',
])

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** YAML single-quoted scalar: chi `'` phai nhan doi. */
function quote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

function fail(message) {
  throw new Error(message)
}

function positiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) fail(`${name} phai la so nguyen > 0`)
  return value
}

/**
 * Sinh YAML. Thuan: khong doc file, khong doc bien moi truong.
 *
 * @param {object} spec
 * @returns {string}
 */
export function buildOverlay(spec) {
  if (!isPlainObject(spec)) fail('spec phai la JSON object')
  for (const key of Object.keys(spec)) {
    if (!ALLOWED_FIELDS.has(key)) fail(`spec co truong la: ${key}`)
  }

  const sessionId = spec.sessionId
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    fail('sessionId phai la chuoi khong rong')
  }
  if (sessionId === '*' || sessionId.includes('[') || sessionId.includes(']')) {
    fail('sessionId phai la mot id cu the, khong duoc dung wildcard')
  }
  if (!/^[A-Za-z0-9._:-]{4,128}$/.test(sessionId)) {
    fail('sessionId co ky tu la; chi cho phep [A-Za-z0-9._:-]')
  }

  const logPath = spec.logPath
  if (typeof logPath !== 'string' || logPath.trim() === '') {
    fail('logPath phai la chuoi khong rong')
  }

  const mode = spec.mode ?? 'shadow'
  if (mode !== 'shadow') {
    fail(`mode phai la shadow; nhan duoc ${JSON.stringify(mode)}. enforce ngoai pham vi.`)
  }

  const maxInterventions = spec.maxInterventions ?? 3
  if (!Number.isInteger(maxInterventions) || maxInterventions < 0) {
    fail('maxInterventions phai la so nguyen >= 0')
  }
  const budgetTokens = positiveInteger(spec.budgetTokens ?? 24000, 'budgetTokens')
  const timeoutMs = positiveInteger(spec.timeoutMs ?? 15000, 'timeoutMs')

  const plugin = spec.plugin
  if (plugin !== undefined && (typeof plugin !== 'string' || plugin.trim() === '')) {
    fail('plugin phai la chuoi khong rong')
  }
  const insert = typeof plugin === 'string'

  const lines = []
  lines.push('# Sinh boi tools/shadow/overlay.mjs -- KHONG SUA TAY.')
  lines.push('#')
  lines.push('# Dat shadow cho DUNG MOT session. Mac dinh cua bundle')
  lines.push('# (`enabledSessions: []`, `logPath: ""`) khong bi dong toi; day chi la lop phu.')
  lines.push('')

  let configIndent
  let keyIndent
  if (insert) {
    lines.push('- insert:')
    lines.push('    - id: aivora-cerebellum-shadow')
    lines.push(`      name: ${quote(plugin)}`)
    configIndent = '      '
    keyIndent = '        '
  } else {
    lines.push('- id: aivora-cerebellum')
    configIndent = '  '
    keyIndent = '    '
  }

  lines.push(`${configIndent}config:`)
  lines.push(`${keyIndent}enabled: true`)
  lines.push(`${keyIndent}mode: shadow`)
  lines.push(`${keyIndent}maxInterventions: ${maxInterventions}`)
  lines.push(`${keyIndent}enabledSessions:`)
  lines.push(`${keyIndent}  - ${quote(sessionId)}`)
  lines.push(`${keyIndent}budgetTokens: ${budgetTokens}`)
  lines.push(`${keyIndent}timeoutMs: ${timeoutMs}`)
  lines.push(`${keyIndent}logPath: ${quote(logPath)}`)
  lines.push('')

  return lines.join('\n')
}

function parseArgv(argv) {
  const out = { spec: '', out: '' }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) fail(`tham so khong hieu: ${token}`)
    const key = token.slice(2)
    if (!['spec', 'out'].includes(key)) fail(`co khong hieu: --${key}`)
    const value = argv[i + 1]
    if (value === undefined) fail(`--${key} can mot gia tri`)
    out[key] = value
    i += 1
  }
  if (!out.spec) fail('thieu --spec <spec.json>')
  return out
}

/**
 * CLI. Tra ve exit code de test goi truc tiep duoc.
 */
export function main(argv, io = {}) {
  const write = io.write ?? ((text) => process.stdout.write(text))
  const writeError = io.writeError ?? ((text) => process.stderr.write(text))
  const readFile = io.readFile ?? ((path, encoding) => readFileSync(path, encoding))
  const writeFile = io.writeFile ?? ((path, text) => writeFileSync(path, text))
  const makeDir = io.makeDir ?? ((path) => mkdirSync(path, { recursive: true }))

  let args
  try {
    args = parseArgv(argv)
  } catch (error) {
    writeError(`overlay: ${error?.message ?? error}\n`)
    return 2
  }

  let spec
  try {
    spec = JSON.parse(readFile(resolve(args.spec), 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    writeError(`overlay: khong doc duoc --spec ${args.spec}: ${error?.message ?? error}\n`)
    return 2
  }

  let yaml
  try {
    yaml = buildOverlay(spec)
  } catch (error) {
    writeError(`overlay: ${error?.message ?? error}\n`)
    return 2
  }

  if (!args.out) {
    write(yaml)
    return 0
  }

  try {
    const outPath = resolve(args.out)
    makeDir(dirname(outPath))
    writeFile(outPath, yaml)
    write(`${outPath}\n`)
  } catch (error) {
    writeError(`overlay: khong ghi duoc ${args.out}: ${error?.message ?? error}\n`)
    return 3
  }

  return 0
}

const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (invokedDirectly) {
  process.exitCode = main(process.argv.slice(2))
}
