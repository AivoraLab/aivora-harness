# P0 spike — stream `tool-call` tổng hợp

Đây **không phải mã sản phẩm**. Đây là thí nghiệm trả lời một câu hỏi duy nhất:

> Waterfall `llm/stream` của DeepSeek Harness có chấp nhận một stream do plugin tự
> dựng — không có adapter, không có request mạng — và agent loop có thực thi tool
> trong stream đó như bình thường không?

Câu trả lời là **có**. Biên bản đầy đủ, bằng chứng thô và các giới hạn nằm ở
[`docs/P0-SPIKE-RESULT.md`](../../docs/P0-SPIKE-RESULT.md).

Nếu câu trả lời là không, toàn bộ tầng L1 (cerebellum) phải đổi hướng sang thay
`AgentFactory`, đắt hơn 3–5 lần. Đó là lý do thí nghiệm này phải xong trước Đợt 3.

---

## Các file

| File | Vai trò |
|---|---|
| `index.js` | plugin chặn `llm/stream` và phát stream tổng hợp |
| `positive-control.js` | đối chứng **dương**: cùng chặn `llm/stream` nhưng **có** phát `usage` |
| `run.ps1` | chạy một thí nghiệm headless và thu bằng chứng |
| `overlay.mjs` | sinh overlay `--patch` (chứa đường dẫn tuyệt đối, nên không commit kết quả) |
| `cordis.patch.yml` | patch của bundle, nếu muốn cài như một bundle thật |
| `package.json` | metadata bundle; row mặc định **tắt** |

---

## Chạy

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force

# Can thiệp: tool-call ở lượt 1, text ở lượt 2
.\spikes\synthetic-stream\run.ps1 -Tag tool

# Không gọi tool, chỉ text
.\spikes\synthetic-stream\run.ps1 -Tag text -Plan text-only

# Đối chứng: gọi next() -> chuỗi thật chạy, lộ NO_ADAPTER, exit 1
.\spikes\synthetic-stream\run.ps1 -Tag control -Plan passthrough

# Tắt hẳn plugin
.\spikes\synthetic-stream\run.ps1 -Tag off -Enabled $false
```

Không cần API key, không cần mạng, không cần `pnpm`, không cần cài gì vào profile.

Mỗi lần chạy tạo một `DSH_HOME` riêng dưới `.agent/tmp/` và lưu 9 file bằng chứng
vào `.agent/tmp/evidence/<Tag>/`: `spec.json`, `overlay.yml`, `stdout.jsonl`,
`stderr.log`, `exit-code.txt`, `plugin-log.jsonl`, `meta.json`,
`evidence-snippets.txt`, `command.txt`.

---

## Cấu hình

| Khoá | Mặc định | Ý nghĩa |
|---|---|---|
| `enabled` | `false` | phải là boolean `true`; chuỗi `"true"` **không** bật |
| `plan` | `tool-then-text` | `tool-then-text` \| `text-only` \| `passthrough` |
| `toolName` | `read` | phải là tool có thật trong profile |
| `toolArguments` | `{ file_path: 'package.json' }` | object, được `JSON.stringify` trước khi phát |
| `finalText` | `[aivora-spike] synthetic stream complete` | văn bản của lượt cuối |
| `maxInterventions` | `2` | trần số lần can thiệp — agent loop **không** có trần step |
| `sessionAllowList` | `[]` | rỗng = mọi session; khác rỗng = chỉ những session này |
| `logPath` | `''` | ghi JSONL bằng chứng; rỗng = không ghi |

---

## Ba điều dễ sai khi đọc code này

1. **Listener phải đồng bộ.** Cordis dùng ngay giá trị trả về, không `await`. Khai báo `async` là gãy cả pipeline.
2. **Không gọi `next()` = veto toàn bộ phần còn lại**, kể cả adapter. Đó là cách chặn request mạng, và cũng là lý do `dsh-cost-meter` không bao giờ nhìn thấy stream này.
3. **Không được có key `undefined` trong chunk.** Accumulator của host từ chối `undefined` ở bất kỳ key nào, kể cả `name: undefined`. Phải bỏ hẳn key.

Chi tiết hợp đồng: [`docs/P0-SPIKE-RESULT.md`](../../docs/P0-SPIKE-RESULT.md) §4.

---

## Không phát `usage` là có chủ đích

Stream tổng hợp **cố ý** không có chunk `{type:'usage'}`. Đó là cơ chế khiến
`dsh-cost-meter` không ghi chi phí cho lượt do plugin phục vụ.

`positive-control.js` làm ngược lại — cùng chặn `llm/stream`, nhưng có `usage` — để
chứng minh sự im lặng là do thiếu `usage`, không phải do cost-meter hỏng. Xem
`test/spikes/cost-meter-silence.test.js`.
