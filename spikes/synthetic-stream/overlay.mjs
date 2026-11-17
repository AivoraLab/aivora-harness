#!/usr/bin/env node
/**
 * Sinh overlay YAML cho `dsh --patch` (P0 spike).
 *
 * Vi sao can mot file Node rieng thay vi noi chuoi trong PowerShell:
 *
 * 1. `toolArguments` la JSON long trong YAML. Doc/ghi lai o Node de dang va
 *    khong bi quoting cua PowerShell lam sai.
 * 2. Overlay phai chua DUONG DAN TUYET DOI (xem R5 sec.7.2: chi `insert:` duoc
 *    `app-boot` doi thanh `file:` URL). Sinh o day de mot cho duy nhat chiu
 *    trach nhiem ve dinh dang do.
 * 3. YAML viet tay rat de sai (thu tu, thut le, dau nhay). Emit tu day co the
 *    kiem tra lai bang mat.
 *
 * Vi sao tham so di qua FILE JSON (`--spec`) chu khong phai tung flag:
 * Windows PowerShell 5.1 an dau nhay kep khi truyen tham so cho tien trinh
 * native, nen `--args '{"file_path":"package.json"}'` den Node duoi dang
 * `{file_path:package.json}` va JSON.parse chet. Dua ca bo tham so vao mot file
 * JSON xoa han lop loi do, va ban than spec lai la bang chung doc duoc.
 *
 * Khong import `@deepseek-ai/*`, khong dependency ngoai.
 *
 * Dung:
 *   node overlay.mjs --spec <spec.json> --out <overlay.yml>
 *
 * `spec.json` (moi field tru `plugin` deu tuy chon):
 *   {
 *     "plugin": "<repo>/spikes/synthetic-stream/index.js",
 *     "enabled": true,
 *     "plan": "tool-then-text",
 *     "tool": "read",
 *     "args": { "file_path": "package.json" },
 *     "finalText": "[aivora-spike] synthetic stream complete",
 *     "maxInterventions": 2,
 *     "sessionAllowList": [],
 *     "logPath": "<repo>/.agent/tmp/evidence/tool/plugin-log.jsonl",
 *     "provider": "aivora-spike",
 *     "model": "spike-model"
 *   }
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/** YAML single-quoted scalar: chi `'` phai nhan doi. */
function q(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/** Scalar thuan: string -> quoted, con lai -> JSON literal. */
function scalar(value) {
  return typeof value === 'string' ? q(value) : JSON.stringify(value)
}

/** toolArguments la object phang; giu nguyen thu tu key. */
function emitArgs(args, indent) {
  const pad = ' '.repeat(indent)
  const entries = Object.entries(args)
  if (entries.length === 0) return ' {}'
  return entries
    .map(([key, value]) => `\n${pad}${q(key)}: ${scalar(value)}`)
    .join('')
}

function fail(message) {
  process.stderr.write(`overlay: ${message}\n`)
  process.exit(2)
}

function parseArgv(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) fail(`unexpected token ${token}`)
    const key = token.slice(2)
    if (key !== 'spec' && key !== 'out') fail(`unknown flag --${key}`)
    const value = argv[i + 1]
    if (value === undefined) fail(`--${key} needs a value`)
    out[key] = value
    i += 1
  }
  if (!out.spec) fail('--spec is required')
  return out
}

function loadSpec(path) {
  let text
  try {
    text = readFileSync(resolve(path), 'utf8')
  } catch (error) {
    fail(`cannot read --spec ${path}: ${error.message}`)
  }
  let spec
  try {
    // Windows PowerShell 5.1 ghi file UTF-8 co BOM; BOM lam JSON.parse chet.
    spec = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    fail(`--spec is not valid JSON: ${error.message}`)
  }
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) fail('--spec must be a JSON object')
  return spec
}

function build(spec) {
  if (typeof spec.plugin !== 'string' || spec.plugin === '') fail('spec.plugin must be a non-empty string')
  const pluginPath = resolve(spec.plugin)

  const enabled = spec.enabled === undefined ? true : spec.enabled === true
  const plan = spec.plan ?? 'tool-then-text'
  if (!['tool-then-text', 'text-only', 'passthrough'].includes(plan)) fail(`spec.plan is not one of the three plans: ${plan}`)

  const toolName = spec.tool ?? 'read'
  const maxInterventions = spec.maxInterventions ?? 2
  if (!Number.isInteger(maxInterventions) || maxInterventions < 0) {
    fail(`spec.maxInterventions must be a non-negative integer, got ${JSON.stringify(spec.maxInterventions)}`)
  }

  const toolArguments = spec.args ?? { file_path: 'package.json' }
  if (toolArguments === null || typeof toolArguments !== 'object' || Array.isArray(toolArguments)) {
    fail('spec.args must be a JSON object')
  }

  const sessionAllowList = spec.sessionAllowList ?? []
  if (!Array.isArray(sessionAllowList)) fail('spec.sessionAllowList must be a JSON array')

  const finalText = spec.finalText ?? '[aivora-spike] synthetic stream complete'
  const logPath = spec.logPath ?? ''
  const provider = spec.provider ?? 'aivora-spike'
  const model = spec.model ?? 'spike-model'

  const lines = []
  lines.push('# Overlay sinh boi spikes/synthetic-stream/overlay.mjs -- DUNG SUA TAY.')
  lines.push('#')
  lines.push('# Hai lop:')
  lines.push('#   1. `insert:` mount plugin spike bang DUONG DAN TUYET DOI. `app-boot`')
  lines.push('#      doi `name` tuyet doi thanh `file:` URL (R5 sec.7.2), nen khong can')
  lines.push('#      pnpm, khong can node_modules, khong can cai gi.')
  lines.push('#   2. `agent-default-model` bi keo sang mot provider KHONG CO ADAPTER.')
  lines.push('#      Ly do (R5 sec.4.4): voi provider chinh thuc, `prepareCall` di nhanh')
  lines.push('#      model-listing qua HTTP va co the chet TRUOC waterfall `llm/stream`.')
  lines.push('#      Voi provider la, `prepareCall` nem `NO_ADAPTER` -- agent-loop nuot')
  lines.push('#      loi nay va van goi waterfall, tuc la plugin cua ta bat duoc.')
  lines.push('')
  lines.push('- insert:')
  lines.push('    - id: aivora-spike-synthetic-stream')
  lines.push(`      name: ${q(pluginPath)}`)
  lines.push('      config:')
  lines.push(`        enabled: ${enabled}`)
  lines.push(`        plan: ${q(plan)}`)
  lines.push(`        toolName: ${q(toolName)}`)
  lines.push(`        toolArguments:${emitArgs(toolArguments, 10)}`)
  lines.push(`        finalText: ${q(finalText)}`)
  lines.push(`        maxInterventions: ${maxInterventions}`)
  if (sessionAllowList.length === 0) {
    lines.push('        sessionAllowList: []')
  } else {
    lines.push('        sessionAllowList:')
    for (const entry of sessionAllowList) lines.push(`          - ${scalar(entry)}`)
  }
  lines.push(`        logPath: ${q(logPath)}`)
  lines.push('')
  lines.push('- id: agent-default-model')
  lines.push('  config:')
  lines.push(`    provider: ${q(provider)}`)
  lines.push(`    model: ${q(model)}`)
  lines.push('')

  return lines.join('\n')
}

const argv = parseArgv(process.argv.slice(2))
const spec = loadSpec(argv.spec)
const yaml = build(spec)
const out = resolve(argv.out ?? '.agent/tmp/spike-overlay.yml')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, yaml, 'utf8')
process.stdout.write(`${out}\n`)
