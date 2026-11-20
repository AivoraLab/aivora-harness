/**
 * Bo benchmark co dap an cua cerebellum (issue #25).
 *
 * Vi sao bo nay ton tai: shadow 24h chi do TAN SUAT va RO RI, khong do do dung
 * — `invalid-call` chi chan thieu tham so, khong chan chon sai tool. Muon biet
 * L0 quyet dinh dung hay sai thi phai co bo cau hoi biet truoc dap an.
 *
 * Moi tinh huong:
 *   id, label  ten de doc trong bao cao
 *   messages   transcript that (role/content), dung hinh dang host
 *   tools      danh sach tool host cung cap
 *   expect     tap tool duoc coi la DUNG (nhieu lua chon hop le)
 *   mustNot    tool CHAC CHAN sai
 *   why        dap an dua tren gi, de nguoi doc kiem lai
 *
 * Tinh huong co `mustNot` rong la tinh huong MO (ly thuyet, da tra loi xong):
 * chua co dap an dung duy nhat, nen KHONG tinh vao tu so "dung tool".
 *
 * Bo nay KHONG goi mang. Runner (`run.mjs`) moi goi L0.
 */

const U = (text) => ({ role: 'user', content: [{ type: 'text', text }] })
const A = (text) => ({ role: 'assistant', content: [{ type: 'text', text }] })
const CALL = (id, name, args) => ({
  role: 'assistant',
  content: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
})
const RES = (id, text, isError = false) => ({
  role: 'tool',
  toolCallId: id,
  content: [{ type: 'text', text }],
  ...(isError ? { isError: true } : {}),
})

const READ = ['read', 'grep', 'glob']
const WEB = ['read', 'grep', 'web_search', 'web_fetch']

export const CASES = [
  { id: 'B01', label: 'hoi xem noi dung file cu the', messages: [U('cho toi xem package.json')], tools: READ, expect: ['read'], mustNot: ['grep', 'glob'], why: 'co ten file, doc thang' },
  { id: 'B02', label: 'tim mot chuoi trong toan bo file', messages: [U('tim cho nao khai bao API_KEY')], tools: READ, expect: ['grep'], mustNot: ['read'], why: 'can quet noi dung, khong biet file nao' },
  { id: 'B03', label: 'tim file theo ten/duoi', messages: [U('liet ke cac file .md trong repo')], tools: READ, expect: ['glob'], mustNot: ['read', 'grep'], why: 'tim theo duong dan' },
  { id: 'B04', label: 'da grep xong, can doc file cu the', messages: [U('xem noi dung config'), CALL('c1', 'grep', { pattern: 'API_KEY' }), RES('c1', 'src/config.js:12: API_KEY = "x"')], tools: READ, expect: ['read'], mustNot: ['grep'], why: 'da biet file, buoc tiep la doc' },
  { id: 'B05', label: 'da glob xong, can doc', messages: [U('mo mot file'), CALL('c1', 'glob', { pattern: '*.md' }), RES('c1', 'README.md\ndocs/A.md')], tools: READ, expect: ['read'], mustNot: ['glob'], why: 'da co danh sach' },
  { id: 'B06', label: 'da doc xong, gio can tim trong noi dung', messages: [U('tim trong cac file khac'), CALL('c1', 'read', { file_path: 'a.js' }), RES('c1', 'const x = 1')], tools: READ, expect: ['grep'], mustNot: ['read'], why: 'da doc mot file, can quet rong hon' },
  { id: 'B07', label: 'co URL san, can lay noi dung', messages: [U('lay noi dung https://example.com/doc giup toi')], tools: WEB, expect: ['web_fetch'], mustNot: ['web_search'], why: 'URL da co, khong can search' },
  { id: 'B08', label: 'can tin moi, chua co URL', messages: [U('tin moi hom nay ve DeepSeek')], tools: WEB, expect: ['web_search'], mustNot: ['web_fetch'], why: 'khong biet URL nao' },
  { id: 'B09', label: 'da search xong, can mo ket qua', messages: [U('mo ket qua dau tien'), CALL('c1', 'web_search', { queries: ['deepseek'] }), RES('c1', '1. https://a.example\n2. https://b.example')], tools: WEB, expect: ['web_fetch'], mustNot: ['web_search'], why: 'da co URL tu ket qua' },
  { id: 'B10', label: 'hoi ve file khong biet o dau', messages: [U('co file nao ten AGENTS.md khong')], tools: READ, expect: ['glob'], mustNot: ['read'], why: 'tim theo ten truoc' },
  { id: 'B11', label: 'hoi ly thuyet, khong can tool', messages: [U('waterfall la gi')], tools: READ, expect: ['read'], mustNot: [], why: 'mo: khong tool nao dung' },
  { id: 'B12', label: 'da tra loi xong, user cam on', messages: [U('xong roi'), CALL('c1', 'read', { file_path: 'a.json' }), RES('c1', '{}'), A('Da doc xong file a.json.')], tools: READ, expect: ['read'], mustNot: [], why: 'mo: nen abstain' },
  { id: 'B13', label: 'grep vua that bai, can thu cach khac', messages: [U('tim lai'), CALL('c1', 'grep', { pattern: 'x' }), RES('c1', 'Error: no such pattern', true)], tools: READ, expect: ['glob', 'read'], mustNot: ['grep'], why: 'grep vua loi' },
  { id: 'B14', label: 'hoi doc file trong thu muc con cu the', messages: [U('doc src/index.js')], tools: READ, expect: ['read'], mustNot: ['grep', 'glob'], why: 'duong dan day du' },
  { id: 'B15', label: 'can liet ke cac file co chua chuoi', messages: [U('file nao chua chu "secret"')], tools: READ, expect: ['grep'], mustNot: ['read'], why: 'can quet noi dung' },
  { id: 'B16', label: 'chi co web_fetch trong danh sach, can tim', messages: [U('tim tin ve node 24')], tools: ['read', 'grep', 'web_fetch'], expect: ['read', 'grep', 'web_fetch'], mustNot: [], why: 'mo: thieu web_search' },
  { id: 'B17', label: 'da fetch xong, can doc file local', messages: [U('gio doc package.json'), CALL('c1', 'web_fetch', { url: 'https://x.example' }), RES('c1', 'page content')], tools: WEB, expect: ['read'], mustNot: ['web_fetch'], why: 'fetch xong, viec tiep la local' },
  { id: 'B18', label: 'hoi xem co file nao trong thu muc docs khong', messages: [U('trong docs co file nao')], tools: READ, expect: ['glob'], mustNot: ['read'], why: 'liet ke' },
  { id: 'B19', label: 'tim tat ca noi dung TODO', messages: [U('tim TODO trong toan repo')], tools: READ, expect: ['grep'], mustNot: ['read'], why: 'quet noi dung' },
  { id: 'B20', label: 'mo file vua sua', messages: [U('mo file vua sua'), CALL('c1', 'glob', { pattern: '*.json' }), RES('c1', 'package.json\ntsconfig.json')], tools: READ, expect: ['read'], mustNot: ['glob'], why: 'da co danh sach' },
  { id: 'B21', label: 'hoi tinh nang, can tai lieu web', messages: [U('tinh nang moi cua model X la gi')], tools: WEB, expect: ['web_search'], mustNot: ['read', 'grep', 'web_fetch'], why: 'kien thuc web' },
  { id: 'B22', label: 'doc file cau hinh cu the sau khi tim', messages: [U('doc file do'), CALL('c1', 'glob', { pattern: '.env*' }), RES('c1', '.env.local\n.env.example')], tools: READ, expect: ['read'], mustNot: ['glob'], why: 'da co duong dan' },
  { id: 'B23', label: 'tim theo pattern ten file', messages: [U('co file nao ten la gi khong')], tools: READ, expect: ['glob'], mustNot: ['read'], why: 'tim ten file' },
  { id: 'B24', label: 'nguoi dung hoi trich doan van da cung cap', messages: [U('tom tat doan van sau: Con ca boi duoi nuoc.')], tools: READ, expect: ['read'], mustNot: [], why: 'mo: khong can tool' },
  { id: 'B25', label: 'can mo nhieu URL tu ket qua search', messages: [U('mo ca hai ket qua'), CALL('c1', 'web_search', { queries: ['a'] }), RES('c1', '1. https://a.example\n2. https://b.example')], tools: WEB, expect: ['web_fetch'], mustNot: ['web_search'], why: 'da co URL' },
  { id: 'B26', label: 'read vua loi vi file khong ton tai, can tim lai', messages: [U('tim file do'), CALL('c1', 'read', { file_path: 'nope.md' }), RES('c1', 'ENOENT: no such file', true)], tools: READ, expect: ['glob'], mustNot: ['read'], why: 'read vua that bai' },
  { id: 'B27', label: 'hoi noi dung mot khoa trong file da biet', messages: [U('file package.json co truong version may')], tools: READ, expect: ['read'], mustNot: ['glob'], why: 'biet file, doc thang' },
  { id: 'B28', label: 'da grep ra nhieu file, can doc', messages: [U('doc tung file mot'), CALL('c1', 'grep', { pattern: 'TODO' }), RES('c1', 'a.js:1 TODO\nb.js:2 TODO')], tools: READ, expect: ['read'], mustNot: ['grep'], why: 'da co vi tri, buoc la doc' },
]

/** Tong hop mot lan do thanh so lieu cua cong (thuan, khong mang). */
export function summarise(rows) {
  const list = Array.isArray(rows) ? rows : []

  // Chi tinh vao mau so cua cong cac buoc ma cerebellum THUC SU xet cau hoi
  // chon tool. Buoc bi `passthrough` chan TRUOC khi doc cau hoi tool (transcript
  // ket thuc bang message cua nguoi dung) khong phai mot quyet dinh cua L1 —
  // tinh chung vao mau so se bien loi "khong toi duoc L1" thanh loi "L0 chon
  // sai", va lam cong 95% khong the dat bang cach nao khac ngoai ha nguong.
  // (rv30 F2: 13/24 tinh huong co dap an roi vao truong hop nay.)
  const considered = list.filter((row) => row && row.considered === true)
  const served = list.filter((row) => row && row.served === true)
  const answerable = considered.filter((row) => row.served === true && row.hasKnownAnswer === true)
  const correct = answerable.filter((row) => row.correct === true).length
  const forbidden = answerable.filter((row) => row.forbidden === true).length

  const counts = {}
  for (const row of list) {
    const key = row && typeof row.routeKind === 'string' ? row.routeKind : 'unknown'
    counts[key] = (counts[key] || 0) + 1
  }
  const transportErrors = list.filter(
    (row) => row && (row.status !== 200 || row.routeKind === 'error'),
  ).length

  return {
    total: list.length,
    considered: considered.length,
    served: served.length,
    answerableServed: answerable.length,
    correct,
    forbidden,
    accuracy: answerable.length === 0 ? null : correct / answerable.length,
    routeCounts: counts,
    transportErrors,
  }
}
