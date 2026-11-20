# Aivora (Jev cerebellum)

## Bundle này làm gì

Cung cấp Cordis service `aivoraJev`: một client gọi model **System One** (TypeSafe) và trả về câu trả lời typed đã hiệu chuẩn.

Mục đích dài hạn là để một bước agent được quyết định **không cần** một request hội thoại đầy đủ. Bundle hiện chỉ mới có phần client; phần dùng nó để điều phối bước chưa viết.

## Phạm vi hiện tại — đọc kỹ

Đây là **Đợt 1**. Bundle mount đúng **một row** (`aivora-jev`).

| Thành phần | Trạng thái |
|---|---|
| Service L0 `aivoraJev` | ✅ có |
| Validate proposal | ✅ có |
| Cache, semaphore, cooldown | ✅ có |
| Telemetry JSONL | ✅ có |
| Cerebellum L1 (`llm/stream`) | ❌ chưa viết |
| Risk gate L2 (`tools/pre-execute`) | ❌ chưa viết |
| File memory L2 | ❌ chưa viết |
| Progress guard L2 | ❌ chưa viết |
| Panel UI | ❌ chưa viết |

Lý do L1 chưa viết: cần chứng minh bằng runtime rằng waterfall `llm/stream` chấp nhận stream `tool-call` tổng hợp. Nếu không, toàn bộ thiết kế L1 phải đổi hướng. Viết trước khi spike xong là đánh cược.

## Cách dùng

### 1. Đặt khoá API

```powershell
$env:TYPESAFE_API_KEY = "..."
```

Hoặc đặt `apiKey` trực tiếp trong `cordis.patch.yml`. Env được ưu tiên.

### 2. Đọc service từ plugin khác

```js
const jev = ctx.get('aivoraJev')
if (!jev) return  // profile không có aivora, thoát an toàn

const result = await jev.decide({
  label: 'my-feature.classify',
  state: { text: userInput },
  questions: {
    kind: { type: 'choice', instructions: 'loai gi?', criteria: { bug: 'loi', feature: 'tinh nang', question: 'cau hoi' } },
  },
})

if (result.degraded) {
  // không có quyết định — tự xử lý
} else {
  const choice = result.answers.kind.choice
  const confidence = result.answers.kind.confidence
}
```

### Hợp đồng L0 — dạng thật của `questions`

`questions` là **object** `{ tên: Question }`; đáp án trả về theo đúng những tên đó.
`Question` là union theo field `type` (nguồn: `GET https://api.typesafe.ai/openapi.json`):

| `type` | `criteria` | Bắt buộc |
|---|---|---|
| `choice` | **object** `{ tên: mô tả }`, 1..255 khoá | `type`, `criteria` |
| `score` | **array** mô tả các mức, 1..10 phần tử | `type`, `criteria` |
| `noul` | không có `criteria` (có/không) | `type` |

Gửi `criteria` dạng **mảng chuỗi** cho `choice` sẽ bị L0 trả `422`
(`Input should be a valid dictionary`) — đây là lỗi đã gặp, xem issue #24.

`score` chỉ nhận **1..10** mức. `wire-shape.js` **âm thầm** thay thang đo mặc
định `['no','unclear','yes']` nếu bên gọi đưa vào một danh sách ngoài khoảng đó:
đẩy nguyên danh sách lên L0 sẽ bị `422 too_long`, và hỏng hẳn còn tệ hơn hỏng
ngầm. Hệ quả cần biết: một thang **11 mức trở lên** của bạn sẽ trở thành thang
3 mức — giá trị `score` trả về khi đó đọc theo 3 mức, không theo thang gốc.

Trong bundle, `compile.js` giữ dạng nội bộ `{ id, text, criteria: string[] }` cho
`route.js`. `src/jev/wire-shape.js` là lớp duy nhất đổi sang dạng wire trước khi
gửi, và `validate.js` đọc được cả hai dạng.

### 3. Kiểm trạng thái trước khi gọi

```js
const status = jev.ready()
// { apiKey: true, mode: 'shadow', endpoint: '...', model: '...' }
```

## Cấu hình sai

Validator **không bao giờ ném**. Nó:

- bỏ qua trường không xác định (kèm cảnh báo)
- thu hồi giá trị mặc định khi sai kiểu
- kẹp giá trị vô nghĩa (`maxInFlight < 1` → `1`)

Nhờ vậy một lỗi gõ trong `cordis.patch.yml` không làm hỏng cả profile.

## Giới hạn cần biết

1. **Chưa test với dịch vụ thật.** Chưa có API key TypeSafe trong môi trường phát triển. Toàn bộ đường mạng được test bằng `fetchImpl` giả.
2. **Không có `payload` trong `GenerateOptions` của DSH** — nên không cắm được Jev làm `LlmAdapter`; phải gọi HTTP riêng (đây là lý do có `wire.js`).
3. **`mode` mặc định là `shadow`** — chưa có gì thực thi, nên chưa có khác biệt hành vi giữa các mode ở Đợt 1.
4. **Số byte UTF-8 ÷ 3** là cách ước lượng token, không dùng tokenizer thật. Ước lượng bảo thủ, đủ để chặn trước khi gửi.

## Ranh giới dữ liệu của view

`buildView` không ghi log. Log JSONL của cerebellum chỉ có
`event`/`reason`/`mode`/`route`/`routeReason`/`tool`/`sessionId`/`messageCount`
(`src/cerebellum/index.js`). Nhưng `view` được gửi nguyên trong body request
của L0: `service.decide({ state: { view, summary } })`, rồi
`src/jev/index.js` chuyển `state` đã qua `fitBudget` vào `postDecision`.

Vì vậy `view` là dữ liệu **rời máy** tới TypeSafe, không phải log nội bộ:

- `toolArguments` chỉ giữ tham số của 5 tool chỉ đọc trong `criteria`
  (`read`, `grep`, `glob`, `web_search`, `web_fetch`), không giữ `write`/`edit`.
- Tối đa 8 khoá, 512 ký tự mỗi giá trị, 2048 ký tự tổng; quá giới hạn thì bỏ
  toàn bộ tham số của tool đó, không cắt ngắn.
- Không có transcript, không có nội dung message, không có `content` của tool ghi.
- `summary` vẫn được gửi kèm; `fitBudget` có thể thu nhỏ `state` nếu vượt
  `stateBudgetTokens`.

Đây là ranh giới cần giữ khi thêm trường mới vào `view`: nếu trường đó chứa
dữ liệu người dùng, nó sẽ đi tới TypeSafe chứ không chỉ nằm trong log.

## Cấu trúc mã

```
index.js                 entry, re-export L0
cordis.patch.yml         mount một row aivora-jev
src/jev/
  index.js               apply(), createJevClient(), decide()
  schema.js              validateConfig (viết tay, không cần schemastery)
  wire.js                POST tới System One
  validate.js            hợp đồng "không đoán"
  budget.js              ước lượng token, thu nhỏ state
  cache.js               LRU + TTL
  semaphore.js           giới hạn đồng thời
  telemetry.js           ghi JSONL, xoay vòng
test/jev/                test cho từng module
```

## Vì sao không dùng dependency ngoài

Bundle cài bằng đường dẫn thư mục trong một profile mà `node_modules` chỉ có ba gói host (`cosmokit`, `dsh-util-values`, `schemastery`). Import bất kỳ gói nào khác sẽ gãy lúc chạy. Vì vậy:

- Không import `@deepseek-ai/schemastery` → validator viết tay ở `schema.js`
- Không import `@deepseek-ai/cordis` → chỉ dùng `ctx` được truyền vào
- Không dùng build step → JS thuần, Node 24 chạy trực tiếp

## Kiểm thử

```bash
node --test --test-isolation=none "test/**/*.test.js"
```

Trạng thái: toàn bộ test chạy bằng `npm test`. CI chạy lại trên mọi push và pull request; số test không được ghi cứng ở đây để tránh lệch theo thời gian.
