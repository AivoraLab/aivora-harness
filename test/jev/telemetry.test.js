/** Test cho telemetry.js: ghi JSONL thật vào thư mục tạm, xoay vòng, không ném lỗi. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTelemetry } from '../../src/jev/telemetry.js'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'aivora-telemetry-'))
}

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true })
}

test('ghi một bản ghi thành một dòng JSON hợp lệ', async () => {
  const dir = tempDir()
  try {
    const t = createTelemetry({ dir })
    await t.write({ label: 'cerebellum.step', ok: true, n: 1 })
    await t.write({ label: 'gate.tool', ok: false, n: 2 })

    const lines = readFileSync(t.path(), 'utf8').trim().split('\n')
    assert.equal(lines.length, 2)
    assert.deepEqual(JSON.parse(lines[0]), { label: 'cerebellum.step', ok: true, n: 1 })
    assert.deepEqual(JSON.parse(lines[1]), { label: 'gate.tool', ok: false, n: 2 })
  } finally {
    cleanup(dir)
  }
})

test('tự tạo thư mục nếu chưa có', async () => {
  const root = tempDir()
  const dir = join(root, 'a', 'b', 'c')
  try {
    const t = createTelemetry({ dir })
    await t.write({ ok: true })
    assert.equal(statSync(t.path()).isFile(), true)
  } finally {
    cleanup(root)
  }
})

test('xoay vòng khi vượt ngưỡng dung lượng', async () => {
  const dir = tempDir()
  try {
    const t = createTelemetry({ dir, rotateBytes: 120 })
    // Mỗi dòng ~40 byte -> 4 dòng sẽ vượt 120.
    for (let i = 0; i < 6; i += 1) await t.write({ i, pad: 'x'.repeat(20) })

    const files = readdirSync(dir)
    const rotated = files.filter((f) => f !== 'telemetry.jsonl')
    assert.ok(rotated.length >= 1, `phải có ít nhất 1 file xoay vòng, thấy: ${files.join(', ')}`)
    assert.ok(rotated.every((f) => /^telemetry-.*\.jsonl$/.test(f)))
  } finally {
    cleanup(dir)
  }
})

test('không ném khi thư mục không tạo được (nuốt lỗi I/O)', async () => {
  // Trỏ vào một đường dẫn mà cha là file -> mkdir chắc chắn thất bại.
  const dir = tempDir()
  const blocker = join(dir, 'blocker')
  writeFileSync(blocker, 'x')
  try {
    const t = createTelemetry({ dir: join(blocker, 'nested') })
    await assert.doesNotReject(() => t.write({ ok: true }))
  } finally {
    cleanup(dir)
  }
})

test('ghi bản ghi có ký tự tiếng Việt không lỗi encoding', async () => {
  const dir = tempDir()
  try {
    const t = createTelemetry({ dir })
    await t.write({ label: 'quyết định bước', kind: 'cerebellum' })
    const content = readFileSync(t.path(), 'utf8')
    assert.match(content, /quyết định bước/)
    assert.doesNotMatch(content, /\uFFFD/, 'không được có ký tự thay thế U+FFFD')
  } finally {
    cleanup(dir)
  }
})
