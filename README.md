# aivora-harness

Bundle cho DeepSeek Harness, cung cấp dịch vụ quyết định **có kiểu** (`aivoraJev`).

## Đang ở giai đoạn nào

**Đợt 3 — L1.** Bundle mount **hai** row: service `aivoraJev` (L0) và cerebellum (L1, chặn `llm/stream`).

Cerebellum hiện chạy **shadow**: nó dựng view, hỏi L0, chọn route và ghi quyết định — nhưng **không** phát stream tổng hợp. `enforce` vẫn tắt; chỉ được cân nhắc khi **đồng thời** đạt benchmark toàn bộ (độ đúng target đã phục vụ ≥95%, ít nhất 10 bước phục vụ, 0 lựa chọn bị cấm), shadow 24h sạch, `maxInterventions = 3` và kill switch giữ được. Cổng 95% là bar của dự án này, không phải số của AGH. Shadow chỉ đo tần suất/rò rỉ, không chứng minh L0 đúng.

Chưa có:

- ❌ Risk gate (L2, `tools/pre-execute`) — chưa viết
- ❌ File memory (L2) — chưa viết
- ❌ Progress guard (L2) — chưa viết
- ❌ Panel UI — chưa viết

Bằng chứng cho nền tảng của L1 nằm ở [`docs/P0-SPIKE-RESULT.md`](docs/P0-SPIKE-RESULT.md); phương pháp làm việc ở [`docs/PLAYBOOK.md`](docs/PLAYBOOK.md).

## Những gì nó làm

Cung cấp service `aivoraJev` trên `ctx`. Service này:

1. Nhận `{ label, state, questions }`
2. Thu nhỏ `state` cho vừa ngân sách token
3. Gọi `POST <endpoint>/systemone`
4. **Validate chặt** câu trả lời — sai bất kỳ điều kiện nào thì **từ chối**, không đoán
5. Cache theo `(label, model, state, questions)`
6. Giới hạn số request đồng thời
7. Vào cooldown khi lỗi liên tiếp
8. Ghi telemetry JSONL

## Cài đặt

Bundle này là JS thuần, **không có dependency**, không cần build. Cài bằng đường dẫn thư mục:

```
Plugins > Add plugin > chọn thư mục này
```

Hoặc qua `plugin_manager` với `action: install_bundle`.

## Cấu hình

Mặc định trong `cordis.patch.yml`:

| Trường | Mặc định | Ý nghĩa |
|---|---|---|
| `enabled` | `true` | Bật/tắt plugin. `false` ⇒ **không** cung cấp service `aivoraJev` |
| `mode` | `shadow` | `off / shadow / enforce`. `off` ⇒ L0 không gọi mạng. Ở row L0 `aivora-jev`, `shadow` và `enforce` giống nhau: service chỉ trả quyết định typed. Cerebellum L1 có mode riêng ở phần dưới; mặc định là `shadow` và không phát stream tổng hợp. |
| `endpoint` | `https://api.typesafe.ai/v1` | Base URL của System One |
| `model` | `jev-latest` | Model id |
| `apiKeyEnv` | `TYPESAFE_API_KEY` | Tên biến môi trường chứa khoá |
| `apiKey` | `""` | Khoá dự phòng nếu không có env |
| `maxInFlight` | `4` | Số request đồng thời tối đa |
| `timeoutMs` | `15000` | Deadline mỗi request |
| `cacheSize` | `128` | Số mục cache |
| `cacheTtlMs` | `600000` | TTL cache (10 phút) |
| `errorStreak` | `3` | Số lỗi liên tiếp trước khi cooldown |
| `errorCooldownMs` | `30000` | Thời gian cooldown |
| `stateBudgetTokens` | `24000` | Ngân sách cho `state` |
| `requestBudgetTokens` | `48000` | Ngân sách cho câu hỏi |
| `telemetryEnabled` | `true` | Ghi telemetry |
| `telemetryDir` | `""` | Thư mục ghi; rỗng = `<home>/.dsh/plugins/aivora-harness` |
| `telemetryRotateBytes` | `20971520` | Ngưỡng xoay vòng file telemetry (20 MB) |
| `thresholds` | xem dưới | **Dành cho L1, hiện chưa có tác dụng**: `escalate` 0.5, `externalWriteMin` 0.6, `ambiguityGate` 0.4 |

**Cấu hình sai không làm hỏng profile.** Validator thu hồi giá trị mặc định và ghi cảnh báo, không ném lỗi.

### Cấu hình cerebellum (L1)

Row `aivora-cerebellum`. Mặc định **tắt việc phục vụ**, kể cả khi `enabled: true`.

| Khoá | Mặc định | Ý nghĩa |
|---|---|---|
| `enabled` | `true` | Tắt thì plugin không đăng ký listener nào |
| `mode` | `shadow` | `shadow` = ghi quyết định rồi gọi `next()`; `enforce` = phát stream tổng hợp |
| `maxInterventions` | `3` | Trần số lượt được phục vụ. Agent loop không có trần step nên đây là hàng rào duy nhất |
| `enabledSessions` | `[]` | Danh sách session được phép. **Rỗng = chưa bật cho session nào** |
| `budgetTokens` | `24000` | Ngân sách cho payload gửi L0 |
| `timeoutMs` | `15000` | Coi L0 là không sẵn sàng nếu chậm hơn ngưỡng này |
| `logPath` | `""` | Ghi bằng chứng JSONL; rỗng = **không ghi** |

`enabledSessions` rỗng nghĩa là **không session nào** được phục vụ. Đây là chủ ý: bật L1 cho cả máy phải là quyết định rõ ràng, không phải hệ quả của việc cài bundle.

#### Argument resolver (thử nghiệm, mặc định tắt)

L0 (`jev-latest`) chỉ trả `choice`/`confidence`; hợp đồng công khai không có trường
`arguments`. Vì vậy L1 **không** còn phát lại tham số của lần gọi cùng tool trước
đó — replay đúng toàn bộ 10 row "same target" (5 nhóm alias) và sai toàn bộ 5 row
"changed target" trong benchmark sau #33. Khi `route` là `direct` mà thiếu tham số
bắt buộc, L1 có thể gọi một resolver riêng (OpenAI-compatible function calling) để
lấy tham số của **hành động hiện tại**. Resolver này tắt mặc định và fail closed ở
mọi biên.

| Khoá | Mặc định | Ý nghĩa |
|---|---|---|
| `enabled` | `false` | Bật resolver. Tắt ⇒ route thiếu tham số sẽ không phục vụ |
| `endpoint` | `""` | URL đầy đủ của chat-completions; phải là `https`, hoặc `http` + loopback |
| `model` | `""` | Model id gửi cho provider |
| `apiKeyEnv` | `AIVORA_ARGUMENT_API_KEY` | Tên biến môi trường chứa khoá; không ghi khoá vào config |
| `allowUserContent` | `false` | Cho phép gửi nội dung người dùng/tool result ra provider. Phải bật tường minh |
| `enabledSessions` | `[]` | Danh sách session được gọi resolver; rỗng = không session nào |
| `timeoutMs` | `10000` | Trần thời gian một lần gọi resolver |

Resolver chỉ nhận **một** tool-call đã được L0 chọn, chỉ gửi message người dùng
gần nhất (tối đa 4000 ký tự) và tối đa một tool result (2000 ký tự), kiểm schema
bằng tay, và trả `abstain` khi thiếu/không chắc. Nó không thay đổi ngưỡng, không
tự chọn tool khác. Nó **chỉ chạy ở `mode: enforce`** và chỉ khi session nằm trong
`enabledSessions`; shadow không gọi provider (shadow chỉ đo tần suất, và egress
không được trả giá bằng một quyết định không bao giờ được phục vụ). Xem
[`docs/DETAIL.md`](docs/DETAIL.md#argument-resolver) để biết lý do và giới hạn.

`logPath` rỗng cũng là chủ ý: plugin không tự tạo file trong thư mục người dùng, và hiện chưa có xoay vòng theo dung lượng. Muốn chạy bước shadow 24h của Đợt 3 thì phải bật cả hai cùng lúc:

```yaml
- id: aivora-cerebellum
  config:
    mode: shadow
    enabledSessions: ['<session-id>']
    logPath: '<thu-muc-bat-ky>/cerebellum.jsonl'
```

Shadow sẽ ghi `would-serve` / `skip` kèm lý do cho từng bước, nhưng không bao giờ phát stream tổng hợp.

Hướng dẫn chạy shadow 24h và mẫu báo cáo: [`docs/SHADOW-24H-REPORT.md`](docs/SHADOW-24H-REPORT.md).

## API

```js
const jev = ctx.get('aivoraJev')
if (jev) {
  const result = await jev.decide({
    label: 'cerebellum.step',
    state: { goal, recent_steps, known_files },
    questions: {
      op: { criteria: ['read', 'edit', 'answer'] },
    },
  })
}
```

Kết quả thành công:

```js
{
  answers: { op: { choice: 'read', confidence: 0.87, probabilities: {...} } },
  usage: { inputTokens: 312, outputTokens: 4 },
  latencyMs: 118,
  shrinkLevel: 0,
  cache: false,   // true nếu lấy từ cache
}
```

Kết quả bị hạ cấp (luôn có `degraded`, **không bao giờ ném**):

```js
{ degraded: 'NO_CREDENTIAL', detail: '...', answers: null, usage: null, latencyMs: 0 }
```

### Các mã `degraded`

| Mã | Nghĩa |
|---|---|
| `MODE_OFF` | `mode: off` |
| `NO_CREDENTIAL` | Không tìm thấy khoá API |
| `COOLDOWN` | Đang trong thời gian chờ sau lỗi liên tiếp |
| `STATE_TOO_LARGE` | `state` vượt ngân sách ở mọi cấp thu nhỏ |
| `QUESTIONS_TOO_LARGE` | Câu hỏi vượt ngân sách |
| `INVALID_PROPOSAL` | Câu trả lời sai hợp đồng (xem dưới) |
| `HTTP` | Endpoint trả mã lỗi |
| `TIMEOUT` | Quá deadline |
| `TRANSPORT` | Lỗi mạng hoặc response không phải JSON |

## Hợp đồng "không đoán"

Một câu trả lời chỉ được chấp nhận khi **tất cả** đúng:

- `choice` nằm trong `criteria`
- `confidence` là số hữu hạn trong `[0, 1]`
- `probabilities` có **đúng** bộ khoá của `criteria`
- mọi xác suất hữu hạn và không âm
- tổng xác suất xấp xỉ 1 (dung sai 0.02)
- `argmax(probabilities) === choice`

Sai bất kỳ điều nào ⇒ `INVALID_PROPOSAL`. Không lấy đại argmax, không làm tròn.

## Telemetry

Mỗi lần gọi `decide()` đều ghi một dòng JSONL — kể cả cache hit, và kể cả các nhánh hạ cấp (`NO_CREDENTIAL`, `COOLDOWN`, `STATE_TOO_LARGE`, `QUESTIONS_TOO_LARGE`). **Ngoại lệ duy nhất là `MODE_OFF`**: plugin đang tắt có ý nên không ghi. Có ba hình dạng dòng:

Thành công (gọi mạng thật):

```json
{"at":1763...,"label":"cerebellum.step","digest":"...","latencyMs":118,"shrinkLevel":0,"usage":{...},"keys":["op"]}
```

Cache hit:

```json
{"at":1763...,"label":"cerebellum.step","digest":"...","latencyMs":0,"outcome":"CACHE_HIT"}
```

Hạ cấp / lỗi:

```json
{"at":1763...,"label":"cerebellum.step","digest":"...","outcome":"TRANSPORT","detail":"..."}
```

Vì vậy khi đọc file, hãy kiểm `outcome` trước: có `outcome` ⇒ không phải một quyết định thành công mới. Dòng thành công mang `usage`/`keys`/`shrinkLevel`; dòng lỗi mang `outcome`/`detail`.

`digest` là **SHA-256 cắt còn 32 ký tự hex**, không phải nội dung `state`. Dùng nó để nhóm các lần gọi giống nhau mà không ghi trạng thái agent xuống đĩa.

Xoay vòng khi vượt `telemetryRotateBytes` (20 MB). Lỗi ghi **không** chặn quyết định.

## Kiểm thử

```bash
node --test --test-isolation=none "test/**/*.test.js"
```

`--test-isolation=none` là bắt buộc trong môi trường sandbox chặn `spawn`. Trên máy thường có thể bỏ cờ này.

## Giấy phép

Apache-2.0. Xem [LICENSE](LICENSE).
