/** Ghi telemetry JSONL, xoay vòng theo dung lượng. Không bao giờ ném lỗi vào luồng quyết định. */

import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

export function createTelemetry({ dir, rotateBytes = 20 * 1024 * 1024, file = 'telemetry.jsonl' }) {
  const target = join(dir, file)
  let ensured = false

  function ensureDir() {
    if (ensured) return
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      ensured = true
    } catch {
      ensured = false
    }
  }

  function rotateIfNeeded() {
    try {
      if (!existsSync(target)) return
      if (statSync(target).size < rotateBytes) return
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      renameSync(target, join(dir, `telemetry-${stamp}.jsonl`))
    } catch {
      // Xoay vòng thất bại không được chặn ghi; lần sau thử lại.
    }
  }

  async function write(record) {
    ensureDir()
    rotateIfNeeded()
    try {
      appendFileSync(target, `${JSON.stringify(record)}\n`, 'utf8')
    } catch {
      // Telemetry là quan sát, không phải hợp đồng: nuốt lỗi ghi.
    }
  }

  function path() {
    return target
  }

  return { write, path }
}
