# Mẫu báo cáo shadow 24h

**Trạng thái:** `<BỊ CHẶN #15 | CHƯA CHẠY | ĐẠT | MỘT PHẦN | THẤT BẠI>`
**Ngày:** `<YYYY-MM-DD>`
**Người chạy:** `<tên>`

> Đây là **mẫu**. Không điền số liệu chưa chạy. Nếu chưa chạy, giữ nguyên trạng thái
> `CHƯA CHẠY` và ghi rõ lý do. Một báo cáo điền bằng suy đoán còn tệ hơn một báo cáo
> trống, vì nó làm người đọc tin vào một cổng chưa qua.

## 0. Bối cảnh

Cổng Đợt 3 (issue #8) cần **shadow chạy ≥ 24h**: ghi quyết định, không phát stream
tổng hợp, và sau đó không có lệch hành vi ngoài dự kiến.

Tại thời điểm viết mẫu này:

- 8 guard của L1 đã xong và có test riêng.
- Shadow **chưa chạy**. Hai lý do, cả hai đều là chủ ý:
  1. `cordis.patch.yml` để `enabledSessions: []` và `logPath: ''`. Đây là mặc định
     an toàn: không ghi file, không phục vụ session nào.
  2. Issue #15: `compile.js` chưa có kênh để L0 nói tên tool. Mọi bước vì vậy rơi
     vào `skip: invalid-call`, nên một lần chạy 24h lúc này sẽ chỉ chứng minh được
     rằng L1 chưa phục vụ được bước nào.

Vì vậy mẫu này có hai phần: **cách chạy** (đã chuẩn bị) và **các mục phải điền sau
khi chạy thật**.

## 1. Bộ kit chạy shadow

Bộ kit được tách làm hai, có chủ ý:

| Phần | Địa điểm | Có push? | Vì sao |
|---|---|---|---|
| Sinh overlay | `tools/shadow/overlay.mjs` | Có | Thuần, test được, không chứa đường dẫn máy |
| Tổng hợp log | `tools/shadow/report.mjs` | Có | Thuần, test được trên CI |
| Test | `test/shadow/*.test.js` | Có | Chạy trên CI, không cần biến môi trường |
| Runner | `.agent/tmp/shadow-24h/run-shadow.ps1` | **Không** | Sửa profile patch và chứa đường dẫn máy |

Runner có các action:

```powershell
# Tự kiểm tra kit, không chạm profile
.agent/tmp/shadow-24h/run-shadow.ps1 -Action Verify

# Chưa biết session id: đặt probe, làm việc vài phút, xem id trong log
.agent/tmp/shadow-24h/run-shadow.ps1 -Action Apply -Discover
.agent/tmp/shadow-24h/run-shadow.ps1 -Action Status

# Bật shadow cho đúng một session
.agent/tmp/shadow-24h/run-shadow.ps1 -Action Apply -SessionId <session-id>

# Làm việc ≥ 24h, rồi đóng cửa sổ quan sát
.agent/tmp/shadow-24h/run-shadow.ps1 -Action Revert
.agent/tmp/shadow-24h/run-shadow.ps1 -Action Report -Markdown
```

Runner ghi một lớp phủ vào `$DSH_HOME/profiles/<profile>/cordis.patch.yml`, có
backup trước mỗi lần sửa. Nó **không** sửa `cordis.patch.yml` của bundle: mặc định
`enabledSessions: []` + `logPath: ''` vẫn còn nguyên. Profile `desktop` có
`patchReload: live`, nên lớp phủ có hiệu lực mà không cần khởi động lại app; nếu log
không thấy `armed`, runner cảnh báo.

`-Action Apply` từ chối nếu đã có `run.json`; dùng `-Force` để ghi đè (log cũ được
đổi tên, không bị xoá).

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

| Chỉ số | Giá trị |
|---|---:|
| `would-serve` | `<n>` |
| `skip` | `<n>` |
| Quyết định (`would-serve` + `skip`) | `<n>` |
| Tỉ lệ `would-serve` | `<n>%` |
| `serve` (không được phép ở shadow) | `<n>` |

Tỉ lệ chỉ tính trên hai loại quyết định. `armed`, `dispose` và `error` không nằm
trong mẫu số; nếu tính cả chúng, con số sẽ bị pha loãng bởi vòng đời plugin.

## 6. Theo session

| sessionId | total | would-serve | skip | messageCount |
|---|---:|---:|---:|---:|
| `<session-id>` | `<n>` | `<n>` | `<n>` | `<n>` |

Nếu bảng này có nhiều hơn một session, lớp phủ đã bắt nhầm session. Kiểm tra lại
`enabledSessions` và `run.json`.

## 7. Tín hiệu bất thường

- `serve` > 0: **dừng lại**. Shadow không được phát stream tổng hợp. Kiểm tra
  `mode` và việc plugin có bị mount hai lần hay không.
- `error` > 0: đọc `detail` trong log; lỗi ghi log không được làm gãy turn, nhưng
  lỗi trong `step` thì phải xem.
- Dòng không đọc được: log bị cắt giữa dòng hoặc ghi đè; ghi lại số dòng.
- `not-enabled` > 0: session id trong lớp phủ không khớp session đang chạy.
- `invalid-call` > 0 và `would-serve` = 0: đúng trạng thái bị #15 chặn.

## 8. Kết luận

`<Một câu: shadow có đạt 24h không, có bao nhiêu would-serve, có serve không, và
hành vi ngoài dự kiến là gì.>`

## 9. Còn thiếu để đóng cổng shadow 24h

- [ ] #15 đã xong: `compile.js` phát `criteria` và `route.js` đọc được tool choice.
- [ ] Shadow đã chạy ≥ 24h trên đúng một session.
- [ ] `serve` = 0 trong toàn bộ cửa sổ.
- [ ] Có ít nhất một `would-serve` (nếu không, shadow chưa chứng minh được gì).
- [ ] Không có lệch hành vi ngoài dự kiến.
- [ ] Đã `-Action Revert`; profile patch trở lại không có lớp phủ.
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
