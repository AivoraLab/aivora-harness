/**
 * Guard: tai lieu phai khop voi code.
 *
 * Lop loi nay da xay ra that hai lan trong du an: README quang ba `enabled` va
 * `mode: enforce` trong khi code khong doc chung, va mot so test bi ghi cung
 * roi lech. Guard nay bien viec do thanh loi CI.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULTS } from '../../src/jev/schema.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

export async function runDocsSyncGuard() {
  const problems = []
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')

  // 1. Moi truong cau hinh phai co trong bang cau hinh cua README.
  const documented = new Set()
  for (const line of readme.split('\n')) {
    const match = line.match(/^\|\s*`([a-zA-Z0-9_]+)`\s*\|/)
    if (match) documented.add(match[1])
  }
  for (const key of Object.keys(DEFAULTS)) {
    if (!documented.has(key)) {
      problems.push(`DEFAULTS.${key} khong co trong bang cau hinh README`)
    }
  }

  // 2. Moi ma `degraded` trong code phai duoc README nhac den.
  const source = readFileSync(join(ROOT, 'src/jev/index.js'), 'utf8')
  const codes = new Set([...source.matchAll(/degraded\('([A-Z_]+)'/g)].map((m) => m[1]))
  for (const code of codes) {
    if (!readme.includes(`\`${code}\``)) {
      problems.push(`ma degraded ${code} khong duoc README nhac den`)
    }
  }

  // 3. Khong duoc ghi cung so luong test: no se lech ngay khi them test.
  for (const file of ['README.md', 'docs/DETAIL.md']) {
    const content = readFileSync(join(ROOT, file), 'utf8')
    const match = content.match(/\b(\d{2,4})\s+test\b/)
    if (match) problems.push(`${file} ghi cung so test ("${match[0]}")`)
  }

  return problems
}
