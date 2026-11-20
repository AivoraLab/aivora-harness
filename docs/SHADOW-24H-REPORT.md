# Mẫu báo cáo shadow 24h

**Trạng thái:** `<CHƯA CHẠY | ĐẠT | MỘT PHẦN | THẤT BẠI>`
**Ngày:** `<YYYY-MM-DD>`
**Người chạy:** `<tên>`

> Đây là **mẫu**. Không điền số liệu chưa chạy. Nếu chưa chạy, giữ nguyên trạng thái
> `CHƯA CHẠY` và ghi rõ lý do. Một báo cáo điền bằng suy đoán còn tệ hơn một báo cáo
> trống, vì nó làm người đọc tin vào một cổng chưa qua.

## 0. Bối cảnh

Cổng Đợt 3 (issue #8) cần **shadow chạy ≥ 24h**: ghi quyết định, không phát stream
tổng hợp, và sau đó không có lệch hành vi ngoài dự kiến.

### Shadow 24h KHÔNG chứng minh L0 quyết định đúng

Điều này phải nói trước, vì nó quyết định cách đọc báo cáo bên dưới.

Shadow chỉ ghi `would-serve` / `skip` và **tần suất**. Nó không biết tool mà L0
chọn có đúng không: `invalid-call` chỉ chặn tool-call **thiếu tham số**, không
chặn **chọn sai tool**. Một `would-serve` với tool sai vẫn ghi `would-serve`.

Đo được (issue #25, `main` @ `c155846`, 28 tình huống có đáp án):
**46.4% đúng**, và **9/24** lần chọn đúng tool bị cấm. Nếu chạy shadow hôm nay,
báo cáo sẽ có `would-serve` bình thường — trong khi gần hai phần ba quyết định là
sai.

Vì vậy, một báo cáo shadow sạch nghĩa đúng hai điều:

1. **Không rò rỉ**: `serve = 0` suốt cửa sổ.
2. **Tần suất như dự kiến**: L0 có thật sự được hỏi và có trả lời, không phải toàn
   `degraded`.

Nó **không** phải bằng chứng về độ đúng của quyết định. Độ đúng đo bằng bộ
benchmark có đáp án (issue #25), không đo bằng shadow.

Tại thời điểm viết mẫu này:

- 8 guard của L1 đã xong và có test riêng.
- **Không còn chặn về code.** Kênh chọn tool đã vào `main` ở #17 (đóng #15); kênh
  điền tham số đã vào `main` ở #20/#21.
- Shadow **chưa chạy**. Hai lý do:
  1. `cordis.patch.yml` để `enabledSessions: []` và `logPath: ''`. Đây là mặc định
     an toàn: không ghi file, không phục vụ session nào.
  2. Cửa sổ ≥ 24h **chưa được thực hiện**. Đây là việc của người vận hành trên một
     session thật; không agent nào chạy thay được.

### Bật `enforce` cần cả hai, không chỉ shadow

Điều kiện (issue #25), phải đủ **tất cả**:

- [ ] Shadow ≥ 24h **sạch**: `serve = 0`, có `would-serve` thật (không `degraded`).
- [ ] Benchmark redesign passes on the **full** fixed corpus: `servedExactAccuracy ≥ 95%`, `eligibleServed ≥ 10`, and **0 forbidden selections**. This 95% bar is this project's requirement, not an AGH threshold; it is not inferred from shadow.
- [ ] Vẫn giữ `maxInterventions = 3` và kill switch (`enabledSessions: []` là tắt
      ngay, không cần gỡ plugin).

Shadow sạch mà benchmark chưa đạt thì **không** bật. Benchmark đạt mà shadow có
`serve` thì cũng **không** bật — đó là rò rỉ.

Vì vậy mẫu này có hai phần: **cách chạy** (đã chuẩn bị) và **các mục phải điền sau
khi chạy thật**.

## 1. Bộ kit chạy shadow

The kit lives in the repo and runs with pushed files only:

| Part | Path | Job |
|---|---|---|
| Overlay generation | `tools/shadow/overlay.mjs` | One-session YAML; refuses `enforce` |
| Log report | `tools/shadow/report.mjs` | JSONL to `kind`/`reason` counts, ratio, table, markdown |
| Tests | `test/shadow/*.test.js` | Run on CI; no env |

`package.json` includes `tools` in `files`, so an installed bundle gets these files.

### Manual run

1. Create `spec.json` (schema below).
2. Generate the overlay:

   ```powershell
   node tools/shadow/overlay.mjs --spec .agent/tmp/shadow-24h/spec.json --out .agent/tmp/shadow-24h/overlay.yml
   ```

3. Paste the `- id: aivora-cerebellum` block into `$DSH_HOME/profiles/<profile>/cordis.patch.yml` (back it up first). For a CLI profile the launcher does not block, `dsh --profile <profile> --patch <overlay.yml>` is equivalent.
4. Work for at least 24h.
5. Remove the block (or stop the profile) and write `run.json` (schema below).
6. Report:

   ```powershell
   node tools/shadow/report.mjs --log .agent/tmp/shadow-24h/cerebellum.jsonl --run .agent/tmp/shadow-24h/run.json --min-hours 24 --md .agent/tmp/shadow-24h/report.md
   ```

`report.mjs` exit codes: `0` ok, `2` bad args, `3` cannot read input, `4` no `would-serve` with `--require-would-serve`, `5` cannot write `--md`, **`6` on a shadow leak** (always, independent of flags).

### `spec.json`

```json
{
  "sessionId": "<session-id>",
  "logPath": "<absolute-path>/cerebellum.jsonl",
  "mode": "shadow",
  "maxInterventions": 3,
  "budgetTokens": 24000,
  "timeoutMs": 15000
}
```

`plugin` is optional; when present, the overlay uses `- insert:` with an absolute path (for a scratch profile without the bundle).

### `run.json`

```json
{
  "sessionId": "<session-id>",
  "logPath": "<path>/cerebellum.jsonl",
  "startedAtUtc": "<YYYY-MM-DDTHH:mm:ssZ>",
  "endedAtUtc": "<YYYY-MM-DDTHH:mm:ssZ>"
}
```

`report.mjs` reads only `startedAtUtc` and `endedAtUtc`; `--min-hours` comes from the CLI. Without `run.json` the verdict is incomplete and section 7 says what is missing.

The bundle defaults do not change: `enabledSessions: []` + `logPath: ''` stay. Profile `desktop` has `patchReload: live`, so the override takes effect without restarting the app; if the log never shows `armed`, check the app.

## 2. Cửa sổ quan sát

| Trường | Giá trị |
|---|---|
| Session id | `<session-id>` |
| Bắt đầu (UTC) | `<YYYY-MM-DDTHH:mm:ssZ>` |
| Kết thúc (UTC) | `<YYYY-MM-DDTHH:mm:ssZ>` |
| Thời lượng | `<n>` giờ (yêu cầu ≥ 24) |
| Log | `<đường-dẫn-đến-cerebellum.jsonl>` |
| Mode | `shadow` (không được là `enforce`) |
| Profile | `<desktop | web | ...>` |

## 3. Đếm theo `kind`

`kind` là tên trong báo cáo; trường thật trong log là `event`. Script đọc cả hai.

| kind | count |
|---|---:|
| `armed` | `<n>` |
| `would-serve` | `<n>` |
| `skip` | `<n>` |
| `serve` | `<n>` (phải là 0) |
| `dispose` | `<n>` |
| `error` | `<n>` |

## 4. Đếm theo `kind` / `reason`

| kind | reason | count |
|---|---|---:|
| `skip` | `invalid-call` | `<n>` |
| `skip` | `not-enabled` | `<n>` |
| `skip` | `route` | `<n>` |
| `skip` | `budget` | `<n>` |
| `skip` | `degraded` | `<n>` |
| `skip` | `unavailable` | `<n>` |
| `skip` | `ptc` | `<n>` |
| `skip` | `no-agent` | `<n>` |
| `skip` | `not-conversation` | `<n>` |
| `would-serve` | `(none)` | `<n>` |

## 5. Tỉ lệ `would-serve` / `skip`

| chi so | gia tri |
|---|---:|
| `would-serve` | `<n>` |
| `skip` (tong) | `<n>` |
| `skip` `not-enabled` (loai khoi mau so) | `<n>` |
| quyet dinh (`would-serve` + `skip` - `not-enabled`) | `<n>` |
| ti le `would-serve` | `<n>%` |
| `serve` (khong duoc phep o shadow) | `<n>` |

The ratio counts decisions only. `not-enabled` is excluded because the listener is
`global: true`: every other session writes it, and it is not a decision of the
enabled session. Without this exclusion, a profile with many sessions dilutes the
ratio toward zero even when the enabled session is served correctly.

## 6. Theo session

| sessionId | total | would-serve | skip | messageCount |
|---|---:|---:|---:|---:|
| `<session-id>` | `<n>` | `<n>` | `<n>` | `<n>` |

Bảng liệt kê **mọi** `sessionId` có trong log, không chỉ session được bật. Vì
listener là `global: true`, các session khác cũng ghi `skip: not-enabled`, nên
**nhiều dòng là bình thường** — không phải dấu hiệu lớp phủ bắt nhầm session.

Thứ cần kiểm là dòng của session trong `spec.json`/`run.json`: nó phải có quyết
định, tức `would-serve` hoặc `skip` với reason khác `not-enabled`. Một session chỉ
có `skip: not-enabled` là session **không** được bật, không phải session đang chạy
shadow.

Nếu **hai** session đều có quyết định, đó mới là lớp phủ bắt nhầm session: lớp phủ
chỉ bật đúng một id.

## 7. Tín hiệu bất thường

- `serve` > 0: **dừng lại**. Shadow không được phát stream tổng hợp. Kiểm tra
  `mode` và việc plugin có bị mount hai lần hay không.
- `error` > 0: đọc `detail` trong log; lỗi ghi log không được làm gãy turn, nhưng
  lỗi trong `step` thì phải xem.
- Dòng không đọc được: log bị cắt giữa dòng hoặc ghi đè; ghi lại số dòng.
- `not-enabled` > 0 **một mình không phải lỗi**: đó là các session khác ghi qua
  listener `global`. Chỉ báo sai session id khi **mọi** `skip` đều là `not-enabled`
  và `decisions` = 0 — lúc đó verdict là `NOT-ENABLED`.
- `invalid-call` > 0 và `would-serve` = 0: guard đã pass nhưng tool-call thiếu tham
  số bắt buộc nên không thực thi được; verdict là `BLOCKED`. Với log ghi trước #17
  đây là trạng thái bình thường vì chưa có kênh chọn tool. Với log ghi sau #20/#21,
  đây là chỗ phải xem: transcript không có dữ liệu để điền tham số.

## 8. Kết luận

`<Một câu: shadow có đạt 24h không, có bao nhiêu would-serve, có serve không, và
hành vi ngoài dự kiến là gì.>`

## 9. Còn thiếu để đóng cổng shadow 24h

- [x] Kênh chọn tool đã xong (#15 → #17) và kênh tham số đã xong (#20/#21).
- [ ] Shadow đã chạy ≥ 24h trên đúng một session.
- [ ] `serve` = 0 trong toàn bộ cửa sổ.
- [ ] Có ít nhất một `would-serve` (nếu không, shadow chưa chứng minh được gì).
- [ ] Không có lệch hành vi ngoài dự kiến.
- [ ] Removed the block from the profile patch (or stopped the profile).
- [ ] `report.mjs` exit 0 (not 6).
- [ ] Báo cáo đã đăng vào issue #8 (và #4 nếu là báo cáo đợt).

## 10. Ví dụ cách điền (số liệu giả, không phải bằng chứng)

> Phần này chỉ minh hoạ định dạng. Các số dưới đây là giả; không được trích dẫn.

| kind | count |
|---|---:|
| `armed` | 1 |
| `would-serve` | 37 |
| `skip` | 63 |
| `serve` | 0 |
| `dispose` | 1 |

Tỉ lệ `would-serve` = 37 / 100 = 37.0%. Kết luận giả: “Đạt 24h, 37 lần would-serve,
không có serve; chưa thấy lệch hành vi.”
