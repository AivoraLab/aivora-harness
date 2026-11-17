/**
 * Guard: moi module nguon phai import duoc.
 *
 * Thay cho `node --check` (phai spawn tien trinh con, khong chay duoc trong
 * sandbox) bang import dong. Cac module nguon khong co tac dung phu o cap
 * module, nen import la kiem tra cu phap + lien ket import cung luc.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

function collect(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collect(full, out)
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full)
  }
  return out
}

export async function runLoadGuard() {
  const problems = []
  const files = [...collect(join(ROOT, 'src')), join(ROOT, 'index.js')]

  for (const file of files) {
    const rel = file.slice(ROOT.length).replaceAll('\\', '/')
    try {
      await import(pathToFileURL(file).href)
    } catch (error) {
      problems.push(`${rel}: ${error?.message ?? error}`)
    }
  }

  if (problems.length === 0 && files.length === 0) {
    problems.push('khong tim thay module nguon nao')
  }

  return problems
}
