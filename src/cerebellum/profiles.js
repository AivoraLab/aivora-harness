import { createHash } from 'node:crypto'

/**
 * Bang phan loai tool cho cerebellum.
 *
 * Sau nhom dau mo ta hanh vi truc tiep cua tool: doc, tim, ghi/sua, chay lenh,
 * goi mang. 'plan' la tool lap ke hoach. 'other' la catch-all: subagent,
 * workflow va run_code khong thuoc sau nhom hanh vi con lai, va moi ten la
 * cung roi vao day.
 *
 * Module thuan: khong doc dong ho, khong doc mang, khong bao gio nem.
 */

/** Bay nhom, giu dung thu tu hop dong. */
export const TOOL_CLASSES = Object.freeze([
  'read',
  'search',
  'edit',
  'shell',
  'network',
  'plan',
  'other',
])

/**
 * Whitelist tool chi doc. Day la nguon duy nhat cho `criteria` cua cau hoi
 * chon tool (compile.js) va cho danh sach tool ma view.js nho tham so.
 */
export const SAFE_TOOL_PREFERENCE = Object.freeze([
  'read',
  'grep',
  'glob',
  'web_search',
  'web_fetch',
])

/** Bang tra cuu ten -> nhom. Dung Map de ten nhu '__proto__' khong lam hong. */
const CLASS_BY_NAME = new Map([
  ['read', 'read'],
  ['write', 'edit'],
  ['edit', 'edit'],
  ['glob', 'search'],
  ['grep', 'search'],
  ['pwsh', 'shell'],
  ['bash', 'shell'],
  ['web_search', 'network'],
  ['web_fetch', 'network'],
  ['todo_write', 'plan'],
  ['create_goal', 'plan'],
  ['subagent', 'other'],
  ['workflow', 'other'],
  ['run_code', 'other'],
])

/**
 * Nhom cua mot tool. Khong bao gio nem: ten la hay khong phai chuoi deu tra
 * 'other'. Ten khong phan biet hoa/thuong.
 */
export function toolClass(name) {
  if (typeof name !== 'string') return 'other'
  return CLASS_BY_NAME.get(name.toLowerCase()) ?? 'other'
}

/**
 * Tong hop mot danh sach ten tool.
 *
 * classes la tap hop da sap xep, khong trung. counts dem so lan xuat hien cua
 * tung nhom. View da loai trung nen binh thuong moi ten chi xuat hien mot lan.
 * hasRunCode/hasPtc bat khi co 'run_code': o profile nay PTC chi chay qua no.
 */
export function toolSummary(names) {
  const list = Array.isArray(names) ? names : []
  const classes = []
  const counts = {}
  let hasRunCode = false

  for (const name of list) {
    if (typeof name !== 'string') continue
    const cls = toolClass(name)
    if (counts[cls] === undefined) {
      counts[cls] = 0
      classes.push(cls)
    }
    counts[cls] += 1
    if (name.toLowerCase() === 'run_code') hasRunCode = true
  }

  classes.sort()
  return { classes, counts, hasRunCode, hasPtc: hasRunCode }
}

/** JSON chuan hoa thu tu khoa, de {a:1,b:2} va {b:2,a:1} la mot. */
function stableArgs(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return JSON.stringify(value) ?? 'null'
  }
  const keys = Object.keys(value).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableArgs(value[key])}`).join(',')}}`
}

/**
 * Hash cua (ten tool, tham so).
 *
 * MOT cho duy nhat dung cong thuc nay: `view.js` ghi `callKey` vao lich su goi
 * tool, `route.js` tinh cung hash de dem so lan lap. Hai noi lech nhau thi cong
 * lap khong bao gio khop va tro thanh code chet — mot loi im lang, chi lo ra
 * khi co nguoi quen dieu tra vi sao cong lap khong hanh dong.
 *
 * Tra hash chu KHONG tra tham so: view di vao `state` gui L0 va vao log, nen
 * giu tham so nguyen van se ro ri noi dung tool (`content` cua edit, URL co
 * token). `test/cerebellum/tool-arguments.test.js` da khoa rang buoc do.
 */
export function callKeyOf(name, rawArguments) {
  let parsed = rawArguments
  if (typeof rawArguments === 'string') {
    try {
      parsed = JSON.parse(rawArguments)
    } catch {
      parsed = rawArguments
    }
  }
  return createHash('sha256')
    .update(`${String(name)}\u0000${stableArgs(parsed)}`)
    .digest('hex')
    .slice(0, 16)
}
