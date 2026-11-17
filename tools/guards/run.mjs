/**
 * Guard runner — tương đương `tools/guards` của agnes-harness ở quy mô nhỏ.
 *
 * Mỗi guard trả về danh sách lỗi. Runner in kết quả và thoát mã 1 nếu có bất
 * kỳ lỗi nào, để CI chặn được thay đổi sai.
 */
import { runExportsGuard } from './exports.mjs'
import { runHygieneGuard } from './hygiene.mjs'
import { runDocsSyncGuard } from './docs-sync.mjs'
import { runLoadGuard } from './load.mjs'

const GUARDS = [
  ['exports', runExportsGuard],
  ['hygiene', runHygieneGuard],
  ['docs-sync', runDocsSyncGuard],
  ['load', runLoadGuard],
]

let failed = 0

for (const [name, run] of GUARDS) {
  try {
    const problems = await run()
    if (problems.length === 0) {
      console.log(`ok    ${name}`)
    } else {
      failed += 1
      console.error(`FAIL  ${name}`)
      for (const problem of problems) console.error(`      ${problem}`)
    }
  } catch (error) {
    failed += 1
    console.error(`FAIL  ${name} (nem loi)`)
    console.error(`      ${error?.message ?? error}`)
  }
}

if (failed > 0) {
  console.error(`\n${failed}/${GUARDS.length} guard that bai`)
  process.exit(1)
}

console.log(`\ntat ca ${GUARDS.length} guard deu pass`)
