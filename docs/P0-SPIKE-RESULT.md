# Biên bản P0 spike — `llm/stream` có nhận stream tổng hợp?

**Trạng thái: ĐẠT 4/4 tiêu chí.**
**Kết luận kiến trúc: đi tiếp L1 (cerebellum) theo hướng chặn `llm/stream`.**
**Không cần chuyển hướng sang thay `AgentFactory`.**

Ngày đo: 2026-11-17. Người đo: agent `lead` + 3 agent độc lập (harness, cơ chế cost, kiểm toán).

---

## 1. Vì sao đây là cổng quyết định

Toàn bộ tầng L1 giả định rằng một plugin có thể **thay hoàn toàn** stream của model
bằng chuỗi chunk do mình dựng, và agent loop vẫn xử lý nó như stream thật: lắp
message, append vào session, thực thi tool, lặp lại.

Nếu giả định đó sai, L1 phải đổi hướng sang thay `AgentFactory` — đắt hơn 3–5 lần
và phá preset/settings của profile. Viết L1 trước khi đo là đánh cược.

Kết quả: giả định **đúng**, và rẻ hơn dự kiến — không cần adapter, không cần API
key, không cần mạng.

---

## 2. Môi trường đo

| Thành phần | Giá trị |
|---|---|
| DSH desktop (nguồn hợp đồng) | `0.2.2-rc.3`, đọc từ source TypeScript giải nén trong `app.asar` |
| DSH CLI (nơi chạy thật) | `0.2.2-rc.1`, cài bằng npm toàn cục |
| Profile chạy thật | `headless` (template `dsh-base` + `dsh-headless`), tạo mới trong `DSH_HOME` tạm nằm trong repo |
| Plugin cài thêm | `dsh-cost-meter` 1.9.65, `dsh-context` 0.84.1 — mount bằng đường dẫn tuyệt đối trong overlay `--patch` |
| Model route | `provider: aivora-spike`, `model: spike-model` — **không có adapter nào đăng ký** |
| Mạng | không dùng. `DEEPSEEK_API_KEY` bị xoá khỏi môi trường tiến trình con |

Chênh lệch rc.1 / rc.3 là hạn chế thật, xem §8.

---

## 3. Bốn tiêu chí

### Tiêu chí 1 — Tool thực thi được: **ĐẠT**

Plugin phát `tool-call` tên `read`. stdout `--json` của `dsh`:

```json
{"type":"tool_call","callId":"spike-call-1-…","tool":"read","input":{"file_path":"package.json"}}
{"type":"tool_result","callId":"spike-call-1-…","status":"completed","result":"<path>…/package.json</path>\n<type>file</type>\n<content>\n1: {\n2:   \"name\": \"aivora-harness\",…"}
```

Kiểm toán độc lập so **từng byte** 40 dòng đầu của `result` với `package.json` trên đĩa: giống hệt.
`turn_end` có `reason.kind: "completed"`, exit code `0`.

Điều này chứng minh: block `tool-call` do plugin bịa được pipeline thật nhận, validate, dispatch và trả kết quả thật.

### Tiêu chí 2 — `dsh-cost-meter` không ghi chi phí: **ĐẠT**, nhưng phải đo đúng chỗ

Đây là tiêu chí dễ tự lừa mình nhất, nên nó được đo ở **ba tầng** và tầng yếu bị loại.

**Tầng 1 — sổ cái (bằng chứng YẾU, đã bị bác).** Sau khi chạy, `ledger.json` có `days: {}` và `writeReceipts: []`.
Nhưng kiểm toán đã dựng một đối chứng có `usage` và model **có giá**: chi phí vào
projection đúng `cost: 0.09`, còn `days` **vẫn rỗng**. Vậy `days: {}` là kiểm tra
luôn đúng, không phân biệt được "bị chặn" với "không bao giờ ghi". **Không dùng làm bằng chứng.**

**Tầng 2 — cơ chế, đo trên chính code cost-meter: ĐÂY LÀ BẰNG CHỤNG CHÍNH.**
`dsh-cost-meter` export `createLlmStreamBilling({ account })`, và chỉ gọi `account(...)`
khi nó **đã thấy** một chunk `{type:'usage'}` trong stream mà nó bọc.

Test dựng handler thật đó, cho `next()` trả về **chính stream do plugin sinh ra**:

| Đầu vào | `account` được gọi |
|---|---|
| stream của spike (không có `usage`) | **0 lần** |
| cùng stream đó, thêm đúng một chunk `usage` | **1 lần** |
| stream của `positive-control.js` (có `usage` 100/20) | **1 lần** |

Cùng một handler, cùng một stream, khác đúng một chunk → khác biệt là do `usage`,
không phải do handler chết. Đây là phép đo không mập mờ.

**Tầng 3 — thứ tự waterfall: cũng đã đo.**
Dựng `Context` thật của cordis và gọi `ctx.waterfall(ctx, 'llm/stream', …)`:

- spike đăng ký `prepend: true` + không gọi `next()` → handler của cost-meter **không được gọi lần nào**.
- spike đăng ký sau cost-meter → handler của cost-meter **được gọi**, nhưng `account` vẫn không chạy vì stream thiếu `usage`.

Hai lớp độc lập cùng dẫn tới im lặng: **không có `usage`** và **không chạy handler**.

### Tiêu chí 3 — `dsh-context` thấy step: **ĐẠT**

Projection `contextTimeline` sau lượt chạy:

```json
"requests": [
  { "seq": 16, "total": 12297, "turn": 1, "step": 1, "activeMs": 74 },
  { "seq": 21, "total": 12670, "turn": 1, "step": 2, "activeMs": 7 }
],
"totals": { "turns": 1, "steps": 2, "injects": 3, "compactions": 0 },
"surface": [ … { "seq": 18, "cat": "tool", "tokens": 357, "tool": "read" } … ]
```

Và `timing.toolCalls: 1`, `tools.read.calls: 1`, `model: "spike-model"`, `provider: "aivora-spike"`.

Nghĩa là: `dsh-context` dựng hàng step từ event `assistant/message` do agent loop append —
không phải từ `llm/stream`. Vì plugin chỉ thay stream, mọi thứ phía sau vẫn chạy như thật.
Danh tính hiển thị chính là route đã chọn, không phải model thật.

### Tiêu chí 4 — nhánh `next()` chạy y nguyên: **ĐẠT**

Bốn lần chạy, cùng overlay, chỉ khác cờ:

| Lần chạy | `enabled` | `plan` | exit | `tool_call` | stderr |
|---|---|---|---|---|---|
| `tool` | bật | `tool-then-text` | **0** | **1** | rỗng |
| `text` | bật | `text-only` | 0 | 0 | rỗng |
| `control` | bật | `passthrough` | **1** | 0 | `dsh: NO_ADAPTER: no adapter registered for provider "aivora-spike"` |
| `off` | **tắt** | `tool-then-text` | **1** | 0 | y hệt `control`; plugin log ghi `disabled` |

Khi plugin không can thiệp, nó gọi `next()`; chuỗi thật chạy tiếp và lộ ra đúng cái
phải lộ: không có adapter thì không có stream. Đó là bằng chứng nhánh mặc định không
bị plugin làm biến dạng — nếu plugin chặn nhầm, `control` và `off` cũng sẽ exit 0.

---

## 4. Hợp đồng đã xác lập (dùng cho L1)

```ts
'llm/stream'(
  this: LlmRuntime,
  options: GenerateOptions,
  next: () => AsyncIterable<StreamChunk>,
): AsyncIterable<StreamChunk>
```

Bốn điều kiện sống còn, mỗi cái đều dễ sai và đều đã trả giá trong spike:

1. **Listener phải đồng bộ.** Cordis gọi bằng `Reflect.apply` và dùng ngay giá trị trả về, không `await`. Khai báo `async` sẽ trả `Promise` và làm gãy cả pipeline.
2. **Không gọi `next()` = veto toàn bộ phần còn lại, kể cả adapter.** Đây là cơ chế chặn request mạng, và cũng là cơ chế khiến cost-meter mù.
3. **Chunk đi qua `AssistantStreamAccumulator` trước assembler.** Nó từ chối: `index` không phải số nguyên an toàn ≥ 0; `id` không phải string; key `name` **có mặt** mà không phải string; `argumentsDelta` không phải string; và bất kỳ `undefined`/`NaN`/`Infinity`/`-0` ở **bất kỳ key nào**. Gán `name: undefined` là hỏng; phải **bỏ hẳn key**.
   Bổ sung khi đo ở Đợt 3: `null` **không** bị từ chối ở mọi key — nó chỉ ném khi rơi vào `id`/`name`/`argumentsDelta`. Builder của L1 không bao giờ phát `null`, nhưng đừng dựa vào việc `null` là an toàn.
4. **`usage` và `finish` đều không bắt buộc.** Thiếu `finish` thì mặc định `{kind:'stop'}`. Nhưng `finish.kind === 'max-tokens'` sẽ **loại bỏ mọi block `tool-call`** — đừng dùng nó để kết thúc một stream có tool.

Thêm hai điều ảnh hưởng trực tiếp tới L1:

- **Không có kiểm tra nguồn gốc.** Không signature, không attestation. Cổng duy nhất là **vị trí**: block phải nằm trong message vừa lắp từ stream. Ghi thẳng `assistant/message` vào session **không** chạy tool. Vì vậy `llm/stream` là điểm chèn duy nhất vừa hiệu quả vừa không bị kiểm.
- **Không có trần step.** Agent loop lặp tới khi không còn tool-call. Một stream tổng hợp lặp tool-call vô hạn sẽ treo phiên. L1 **buộc** phải tự đặt trần.

---

## 5. Cách tái lập

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
.\spikes\synthetic-stream\run.ps1 -Tag tool -Plan tool-then-text
.\spikes\synthetic-stream\run.ps1 -Tag control -Plan passthrough
```

Mỗi lần chạy dùng `DSH_HOME` riêng trong `.agent/tmp/`, sinh overlay, chạy `dsh --profile headless`,
và lưu 9 file bằng chứng vào `.agent/tmp/evidence/<Tag>/` (overlay, stdout, stderr, exit code, log plugin, lệnh đã chạy).

Không cần API key, không cần mạng, không cần `pnpm`.

---

## 6. Kiểm chứng tự động

| Bộ | Số test | Ghi chú |
|---|---|---|
| `test/spikes/synthetic-stream.test.js` | 22 | 19 test thuần với ctx giả; 3 test chạy chunk qua `AssistantStreamAccumulator` + `BlockAssembler` **thật** |
| `test/spikes/cost-meter-silence.test.js` | 5 | đo cơ chế cost-meter + thứ tự waterfall trên `Context` thật |
| Toàn repo | **123** | pass hết khi có biến môi trường trỏ tới bản DSH đã cài; thiếu biến thì 8 test skip, không fail |

Ba test ở phần B và năm test cost-meter cần biến môi trường (`AIVORA_DSH_CORE`, `AIVORA_COST_METER_DIR`)
trỏ tới bản DSH và plugin đã cài. Trên CI các biến này vắng nên chúng **skip**, không giả vờ pass.

Guard CI: `npm run guards` → 4/4.

---

## 7. Những gì đã bị bác bỏ trong quá trình đo

Ghi lại để không ai lặp lại:

1. **"Ledger rỗng nên cost-meter im lặng"** — sai logic. Ledger rỗng cả khi có chi phí thật. Đã thay bằng phép đo cơ chế.
2. **"`cost: 0` chứng minh không bị tính tiền"** — không. Route không có trong bảng giá thì `cost` bằng 0 **kể cả khi có `usage`**. Đã thay.
3. **Bản đầu của `normalize()`** không ép `toolName`/`finalText` về string. Một key YAML để trống thành `null` → accumulator ném `TypeError` **bên trong vòng lặp agent**, nơi thông báo lỗi không chỉ về plugin. Đã sửa: ép về string trước khi dựng chunk.
4. **`callId` chỉ dùng `Date.now()`** — hai instance arm cùng một mili-giây sinh cùng id, và id là khoá ghép `tool/call` ↔ `tool/result`. Đã thêm hậu tố ngẫu nhiên.
5. **`ctx.on('dispose', …)` là code chết.** Cordis không phát event tên `dispose`. Đã kiểm bằng hai đường: grep toàn bộ cây cài đặt (không có chỗ nào `emit('dispose')`), và một probe mount thật vào `dsh --profile headless` — kết quả `armed` → `effect:dispose`, **không** có `event:dispose`. Cleanup phải đăng ký qua `ctx.effect`.
   Cái bẫy ở đây là một lần đo **trùng thời điểm với lúc code đang bị sửa** đã cho kết quả ngược lại; phải đo lại bằng probe độc lập mới ra sự thật. Đây là lý do §6 tách bạch "test cần biến môi trường" khỏi "test luôn chạy".

---

## 8. Giới hạn — đọc trước khi tin

- **Lệch phiên bản.** Hợp đồng đọc từ source `0.2.2-rc.3`; runtime đo bằng CLI `0.2.2-rc.1`. Các neo của hợp đồng (chuỗi `llm/stream`, ba thông báo lỗi của accumulator/assembler, `NO_ADAPTER`) đếm được **giống nhau ở cả hai bản**, nhưng đây là so chuỗi chứ không phải chạy rc.3. Một thay đổi hành vi không đổi thông báo lỗi sẽ không bị phát hiện.
- **Không bắt gói tin.** "Không gọi mạng" suy ra từ việc adapter không tồn tại và `next()` không được gọi, cộng với việc `DEEPSEEK_API_KEY` bị xoá. Chưa có phép đo ở tầng mạng.
- **Chưa đo với LLM thật.** Không có mạng và không có API key trong môi trường này, nên nhánh "provider thật + plugin chèn giữa" chưa được chạy. Đây là việc của Đợt 3.
- **Chỉ đo trên profile `headless`.** Profile `desktop` bị CLI chặn cứng, và không thể khởi động lại app đang chạy. Các plugin `dsh-cost-meter`/`dsh-context` được mount bằng đường dẫn tuyệt đối chứ không qua cơ chế bundle của profile, nên thứ tự mount có thể khác profile thật. Bù lại, tiêu chí 2 được đo thêm ở tầng cơ chế và tầng thứ tự waterfall, độc lập với profile.
- **`tool_result` không có trường `tool`.** Chỉ có `callId`, `status`, `result`. Ai ghép kết quả với tool phải đi qua `callId`.
- **Overlay do `run.ps1` sinh chỉ mount plugin spike**, không mount `dsh-cost-meter` và `dsh-context`. Tiêu chí 1 và 4 tái lập được ngay bằng `run.ps1`; tiêu chí 2 và 3 thì **không** — muốn tái lập phải tự thêm hai row đó vào overlay bằng đường dẫn tuyệt đối tới bản cài, như đã làm khi đo. Tiêu chí 2 còn một đường tái lập khác không cần profile: `test/spikes/cost-meter-silence.test.js`.
- **Không kiểm được** `dsh-cost-meter` có ghi đúng với LLM thật hay không — ngoài phạm vi spike.

---

## 9. Hệ quả cho Đợt 3

| Quyết định | Vì sao |
|---|---|
| Chặn `llm/stream` với `{ global: true, prepend: true }` | prepend để thành lớp ngoài cùng, trên cả `dsh-ptc-plus` và `dsh-cost-meter` |
| Không phát `usage` cho lượt do cerebellum phục vụ | đây là cơ chế khiến cost-meter không tính tiền cho lượt không tốn tiền |
| **Bắt buộc** tự đặt trần step | agent loop không có trần; stream lặp tool-call sẽ treo phiên |
| Đặt danh tính bằng route riêng, không sửa request | `agent/request` chặn đổi provider/model; phải chọn route trước pre-step |
| Không ghi thẳng `assistant/message` vào session | ghi thẳng thì tool **không** chạy — cổng là vị trí, không phải nội dung |
| Mọi chunk dựng từ object literal không có key `undefined` | accumulator từ chối `undefined` ở bất kỳ key nào |

Đợt 3 được mở khoá.
