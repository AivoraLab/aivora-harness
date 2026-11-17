/**
 * Guard: khong duoc de tai lieu noi bo, duong dan may, hay bi mat vao repo.
 *
 * Day la ban co che hoa cua hang rao `.gitignore`: `.gitignore` ngan commit
 * vo tinh, guard nay bat loi neu ai do da `git add -f` hoac doi ten file.
 *
 * Guard xet TUNG DOAN duong dan cua moi file trong git, khong chi ten file:
 * `.gitignore` co the bi thu hep pham vi (vi du `/spikes/*` chi chan con truc
 * tiep, con thu muc long sau thi lot qua), nen mot doan bi cam nam o bat ky
 * cap nao cung phai bi bat.
 *
 * Guard chi xet file NAM TRONG GIT. Tai lieu nghien cuu van ton tai tren dia
 * (bi ignore) va do la trang thai dung — chung khong duoc coi la vi pham.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

const SKIP_DIRS = new Set(['.git', 'node_modules', 'coverage'])

/**
 * Doan duong dan khong duoc phep co mat trong git.
 *
 * Moi mau duoc kiem tra tren TUNG doan cua duong dan (tach theo `/`), khong
 * chi doan cuoi. Nho vay `agnes-harness/some-file.md` hay `.agent/x.md` deu
 * bi bat. Cac mau ten chinh xac dung `^...$` de `agent.md` hay
 * `agents-harness.md` khong bi bao dong gia.
 */
const FORBIDDEN_SEGMENTS = [
  { pattern: /^agnes-harness$/, why: 'ban clone tham chieu' },
  { pattern: /^\.agent$/, why: 'thu muc lam viec noi bo cua agent' },
  { pattern: /^RESEARCH-AGNES-TO-DSH\.md$/, why: 'tai lieu nghien cuu noi bo' },
  { pattern: /^PLUGIN-INTEGRATION-MAP\.md$/, why: 'tai lieu nghien cuu noi bo' },
  { pattern: /\.html$/, why: 'ban trinh bay noi bo' },
  { pattern: /^telemetry\.jsonl/, why: 'du lieu sinh ra khi chay' },
]

const TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.svg', '.txt'])

/**
 * Duong dan tuyet doi cua may ca nhan.
 *
 * Phai doi mot ky tu phan cach phia truoc, neu khong `https://` se khop nham
 * vi `s:/` trong URL.
 */
const ABSOLUTE_PATHS = [/(?:^|[\s"'(=,])[A-Za-z]:[\\/]/m, /(?:^|[\s"'(=,])\/home\/[a-z]/m, /(?:^|[\s"'(=,])\/Users\/[A-Za-z]/m]

/** Mau bi mat thong dung. */
const SECRETS = [
  /sk-[A-Za-z0-9]{16,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /gho_[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /npm_[A-Za-z0-9]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
]

/** Danh sach file ma git dang theo doi; null khi khong goi duoc git. */
function gitTrackedFiles() {
  try {
    const output = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    return output.split('\u0000').filter(Boolean)
  } catch {
    return null
  }
}

/**
 * Doc `.gitignore` thanh cac mau don gian: duong dan chinh xac, thu muc, glob duoi.
 *
 * Ten thu muc duoc cat dau `/` cuoi de so khop theo doan duong dan.
 */
function ignoreRules() {
  const text = readFileSync(join(ROOT, '.gitignore'), 'utf8')
  const exact = new Set()
  const dirs = []
  const suffixGlobs = []

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('!')) continue
    if (line.startsWith('/')) {
      const withoutRoot = line.slice(1)
      if (withoutRoot.endsWith('/')) dirs.push(withoutRoot.slice(0, -1))
      else exact.add(withoutRoot)
    } else if (line.endsWith('/')) {
      dirs.push(line.slice(0, -1))
    } else if (line.startsWith('*.')) {
      suffixGlobs.push(line.slice(1))
    } else if (!line.includes('*')) {
      exact.add(line)
    }
  }

  return { exact, dirs, suffixGlobs }
}

/** Mot duong dan tuong doi co bi `.gitignore` chan khong (xap xi theo dong). */
function isIgnored(rel, rules) {
  if (rules.exact.has(rel)) return true
  if (rules.dirs.some((dir) => rel === dir || rel.startsWith(`${dir}/`))) return true
  return rules.suffixGlobs.some((suffix) => rel.endsWith(suffix))
}

/**
 * Khi khong goi duoc git: tu ap `.gitignore` de bo qua tai lieu noi bo.
 *
 * Cat tia ngay tai thu muc bi ignore thay vi liet ke het roi loc, de khong
 * phai di vao `agnes-harness/` (~450 MB). Thu muc KHONG bi ignore van duoc di
 * vao, nho vay file nam trong thu muc bi cam long sau van duoc kiem — dung
 * truong hop `.gitignore` bi thu hep pham vi.
 */
function unignoredFiles(rules, dir = ROOT, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = join(dir, entry.name)
    const rel = full.slice(ROOT.length).replaceAll('\\', '/')
    if (entry.isDirectory()) {
      if (!isIgnored(rel, rules)) unignoredFiles(rules, full, out)
    } else if (entry.isFile() && !isIgnored(rel, rules)) {
      out.push(rel)
    }
  }
  return out
}

function extensionOf(rel) {
  const index = rel.lastIndexOf('.')
  return index === -1 ? '' : rel.slice(index)
}

export async function runHygieneGuard() {
  const problems = []
  const tracked = gitTrackedFiles()
  const useGit = tracked !== null

  const files = useGit ? tracked : unignoredFiles(ignoreRules())

  if (files.length === 0) problems.push('khong tim thay file nao de kiem')

  for (const rel of files) {
    const segments = rel.split('/')
    const name = segments.at(-1) ?? rel

    for (const rule of FORBIDDEN_SEGMENTS) {
      const hit = segments.find((segment) => rule.pattern.test(segment))
      if (hit !== undefined) {
        problems.push(`duong dan bi cam trong repo: ${rel} (doan "${hit}": ${rule.why})`)
      }
    }

    if (!TEXT_EXTENSIONS.has(extensionOf(name))) continue

    // `.gitignore` phai nhac ten tai lieu bi chan, do la cong dung cua no.
    const isIgnoreFile = name === '.gitignore'
    const content = readFileSync(join(ROOT, rel), 'utf8')

    for (const pattern of ABSOLUTE_PATHS) {
      if (pattern.test(content)) problems.push(`duong dan tuyet doi trong ${rel}`)
    }

    if (!isIgnoreFile) {
      for (const pattern of SECRETS) {
        if (pattern.test(content)) problems.push(`nghi bi mat trong ${rel}: ${pattern}`)
      }
    }
  }

  return problems
}
