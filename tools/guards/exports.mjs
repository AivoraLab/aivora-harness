/** Guard: moi `exports` va `files` trong package.json phai tro toi file co that. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

export async function runExportsGuard() {
  const problems = []
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

  const check = (label, relativePath) => {
    if (!existsSync(join(ROOT, relativePath))) problems.push(`${label} -> thieu file "${relativePath}"`)
  }

  for (const [key, value] of Object.entries(pkg.exports ?? {})) {
    if (typeof value !== 'string' || value.includes('*')) continue
    check(`exports["${key}"]`, value)
  }

  for (const entry of pkg.files ?? []) {
    if (typeof entry !== 'string' || entry.includes('*')) continue
    check('files[]', entry)
  }

  if (!pkg.dsh?.bundle?.patch) {
    problems.push('package.json thieu dsh.bundle.patch')
  } else {
    check('dsh.bundle.patch', pkg.dsh.bundle.patch)
  }

  if (!pkg.name) problems.push('package.json thieu "name"')

  return problems
}
