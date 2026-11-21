# Aivora (Jev cerebellum)

## Bundle này làm gì

Cung cấp Cordis service `aivoraJev`: một client gọi model **System One** (TypeSafe) và trả về câu trả lời typed đã hiệu chuẩn. Bundle còn mount cerebellum L1 trên `llm/stream`.

L1 hiện chạy ở **shadow**: dựng view, gọi L0, đánh giá route và ghi quyết định; nó không phát stream tổng hợp. L2 (risk gate, memory, progress) và Panel UI chưa được viết.

## Phạm vi hiện tại — đọc kỹ

Bundle mount **hai row**: `aivora-jev` (L0) và `aivora-cerebellum` (L1).

| Thành phần | Trạng thái |
|---|---|
| Service L0 `aivoraJev` | ✅ có |
| Validate proposal | ✅ có |
| Cache, semaphore, cooldown | ✅ có |
| Telemetry JSONL | ✅ có |
| Cerebellum L1 (`llm/stream`) | ✅ có, shadow mặc định; không phát stream tổng hợp |
| Risk gate L2 (`tools/pre-execute`) | ❌ chưa viết |
| File memory L2 | ❌ chưa viết |
| Progress guard L2 | ❌ chưa viết |
| Panel UI | ❌ chưa viết |

Nền tảng L1 được kiểm chứng ở [kết quả P0 spike](P0-SPIKE-RESULT.md). `enforce` vẫn tắt cho toàn bộ session theo cấu hình mặc định; chỉ được cân nhắc sau khi benchmark mới và các điều kiện vận hành trong runbook đều đạt.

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

1. Test tự động dùng `fetchImpl` giả, không phụ thuộc mạng hay API key. Đường live chỉ chạy qua `npm run bench`, yêu cầu `TYPESAFE_API_KEY`, dùng fixture tổng hợp và không thực thi tool được đề xuất.
2. **Không có `payload` trong `GenerateOptions` của DSH** — nên không cắm được Jev làm `LlmAdapter`; phải gọi HTTP riêng (đây là lý do có `wire.js`).
3. L1 mặc định ở **shadow** và `enabledSessions: []`, nên hiện không phục vụ session nào. `enforce` là mode riêng của L1 và chỉ được cân nhắc khi toàn bộ cổng benchmark mới và điều kiện shadow/kill-switch đạt.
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
- `toolArguments` **không còn** là nguồn tham số để phát tool-call. `route` đọc
  `arguments` từ chính câu trả lời L0; thiếu thì fail closed. Xem
  [Argument resolver](#argument-resolver).
- Không có transcript, không có nội dung message, không có `content` của tool ghi.
- `summary` vẫn được gửi kèm; `fitBudget` có thể thu nhỏ `state` nếu vượt
  `stateBudgetTokens`.

Đây là ranh giới cần giữ khi thêm trường mới vào `view`: nếu trường đó chứa
dữ liệu người dùng, nó sẽ đi tới TypeSafe chứ không chỉ nằm trong log.

## Argument resolver

L0 `jev-latest` chỉ trả `choice`/`confidence`/`probabilities`; hợp đồng công
khai không có trường `arguments`. Trước #34, `route.js` lấp chỗ trống bằng
`view.toolArguments` — tham số của lần gọi cùng tool thành công gần nhất. Cơ chế
này đúng khi mục tiêu lặp lại, nhưng sai khi mục tiêu đổi: benchmark sau #33 có
5/5 ca "changed target" phục vụ tham số cũ, trong khi 5/5 ca "same target" đúng.
Không có tín hiệu nào trong `view` phân biệt hai loại. Vì vậy route **không** còn
đọc `view.toolArguments`; thiếu tham số của hành động hiện tại thì fail closed.

Để vẫn phục vụ được, L1 có resolver riêng trong `src/cerebellum/arguments.js`:
một lời gọi OpenAI-compatible function calling, mặc định tắt. Nó chỉ chạy khi
`route` là `direct` và `argumentsValid` thất bại, và chỉ khi đủ bốn điều kiện:
`enabled`, `allowUserContent`, session nằm trong `enabledSessions`, endpoint/khoá
hợp lệ. Nó chỉ chạy ở `mode: enforce` và bỏ qua quyết định đã `degraded`: gọi
provider trong shadow hoặc sau một lỗi transport sẽ gửi nội dung ra ngoài rồi vứt
kết quả. Prompt nói rõ hành động hiện tại là **bước cuối** trong message, không
lặp mục tiêu của bước trước, không tự thêm `offset`/`limit`/`path`/`include` khi
câu không nêu, và trả `abstain` khi thiếu.

Biên an toàn: endpoint phải `https` (hoặc `http` + loopback), redirect bị chặn,
response tối đa 64 KiB, timeout, tối đa 2 lần gọi đồng thời, schema kiểm tay
(`additionalProperties: false`), `web_fetch` chỉ nhận `http`/`https`, và mọi
lỗi transport/HTTP/schema đều thành `abstain` — không có route dự phòng. Lý do
abstain được ghi vào benchmark (`argumentResolutionReason`). Plugin log **không**
ghi tham số; report benchmark (toàn fixture tổng hợp) vẫn giữ `target`/`toolCall`
để chẩn đoán, nên đừng dùng report đó làm mẫu cho log production.

Giới hạn: resolver không chứng minh được độ đúng; nó chỉ là cơ chế. Kết quả
đo nằm ở issue #34/#4. Nó gửi message người dùng gần nhất (tối đa 4000 ký tự)
và tối đa một tool result (2000 ký tự) ra provider thứ ba, nên
`allowUserContent` phải là quyết định riêng, và không được bật cho traffic live
khi chưa có quyết định về quyền riêng tư.

**Thử nghiệm intent không đổi mặc định này.** `buildView(options)` không đưa
`intentSummary` vào view. Chỉ lời gọi tường minh
`buildView(options, { includeIntentSummary: true })` mới giữ một bản tóm tắt được
truyền sẵn, rút gọn tối đa 240 ký tự. L1 production gọi `buildView(options)`
không có cờ này và không trích nội dung từ transcript. Benchmark dùng các intent
được viết sẵn, hoàn toàn tổng hợp; không dùng message hay dữ liệu người dùng thật.
Khi bật, field được gửi trong `state.view` **và** được nhắc lại trong câu hỏi
chọn tool để đo tác động của context rõ ràng. Do đó không được bật cho traffic
live nếu chưa có quyết định riêng về quyền riêng tư.

## Cấu trúc mã

```
index.js                 entry, re-export L0
cordis.patch.yml         mount hai row: aivora-jev (L0), aivora-cerebellum (L1)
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

## Ngưỡng an toàn của `route.js` (issue #25)

Ba cổng chạy trước khi trả `direct`. Vượt qua một cổng cứng hơn là phải bảo
thủ hơn — không cổng nào được nới để test xanh.

| Hằng số | Giá trị | Ý nghĩa |
|---|---|---|
| `CONFIDENCE.escalate` | 0.5 | dưới 0.5 → `clarify`, không phục vụ |
| `CONFIDENCE.externalWriteMin` | 0.6 | tool ghi ra ngoài (network/shell/write) cần ≥ 0.6 |
| `CONFIDENCE.ambiguityGate` | 0.4 | hiệu hai xác suất cao nhất < 0.4 → mơ hồ → `clarify` |
| `DUPLICATE_CALL_LIMIT` | 3 | cùng tool + cùng tham số chạy lần 3 → `DUPLICATE_NO_PROGRESS` |
| `NO_PROGRESS_LIMIT` | 3 | 3 bước liền không có quan sát mới → `NO_PROGRESS_LIMIT` |
| `INVALID_DISABLE_LIMIT` | 2 | 2 lần lỗi gần nhất của cùng tool → tool bị vô hiệu hết lượt |

Nguồn của 0.5 / 0.6 / 0.4 là dossier AGH, cùng họ Jev với TypeSafe.

**Không cấm tool vừa chạy.** `grep` hai lần với pattern khác nhau là hợp lệ; chỉ
lần thứ 3 với **cùng** tham số mới bị chặn.

### Lựa chọn `none`

Câu chọn tool luôn có lựa chọn `none` để L0 abstain được. `route.js` chặn nó
trước khi trả `direct`, nên `none` không bao giờ thành tool-call.

Mô tả phải chặt: bản đầu viết "khi không có tool nào nên chạy", và L0 chọn
`none` 14/28 lần — dùng làm chỗ trốn khi không chắc. Bản hiện tại chỉ cho phép
hai trường hợp (đã trả lời xong, hoặc không tool nào áp dụng) và nói rõ "không
chắc" không phải lý do chọn `none`.

### Cổng `enforce` — số của dự án này, KHÔNG phải của AGH

`ENFORCE_GATE` trong `route.js`:

| Điều kiện | Giá trị |
|---|---|
| Độ đúng trên quyết định **được phục vụ** | ≥ 95% |
| Số bước **được phục vụ** | ≥ 10 (trên bộ 28 câu) |
| Chọn tool bị cấm | 0 |
| Shadow | sạch (`serve = 0`) |
| `maxInterventions` | giữ 3, kèm kill switch |

**AGH không có cổng benchmark.** An toàn của AGH đến từ runtime (confidence
split + phanh no-progress + vô hiệu tool sau 2 lỗi). Con số 95% là bar của dự
án này, chặt hơn AGH.

Điều kiện **≥ 10 bước phục vụ** tồn tại vì lý do đo lường: 0/0 không có nghĩa và
**không** được đọc là "đạt về mặt toán học".

Kỷ lục đo lần đầu (2026-11-20): phục vụ **0/28**, confidence trung vị 0.31, cao
nhất 0.64. Cổng **không đạt** — ghi lại đúng như vậy, không hạ ngưỡng để đạt.
