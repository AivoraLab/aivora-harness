# Benchmark L0/L1 (issue #32)

Bộ gồm **28 transcript tổng hợp cố định**. Hai mươi tình huống có đích gồm tên của một trong năm tool an toàn và toàn bộ object đối số. Bốn ca có đáp án `none`. Bốn ca kết thúc bằng tin nhắn của người dùng dùng làm đối chứng passthrough. IDs, nhãn split, đích đăng ký và lý do nằm trong báo cáo cục bộ. Chỉ đưa dữ liệu tổng hợp vào bộ này. Xem [fixtures](../tools/bench/cases.mjs).

Mỗi tool có hai ca lặp lại đúng đích đã chạy, một ca cần tool chưa có đối số trong lịch sử và một ca cần cùng tool với đối số khác. Khi phản hồi L0 thiếu đối số, route có thể phát lại đối số của lần chạy thành công đã lưu trong `view.toolArguments`. Phát lại đích cũ có thể tạo lời gọi hợp lệ nhưng sai đích. Tool call được so bằng deep equality với đích đã đăng ký. Thứ tự khoá object không quan trọng, còn thứ tự mảng, loại dữ liệu, giá trị và các khoá thừa hoặc thiếu đều ảnh hưởng kết quả.

## Chạy và so sánh

```powershell
node --test --test-isolation=none test/bench/cases.test.js
# Đặt TYPESAFE_API_KEY trong môi trường trước khi chạy live.
npm run bench -- --split tune --json baseline-tune.json
npm run bench -- --split tune --include-intent-summary --json intent-tune.json
npm run bench -- --split tune --source-root <repo-checkout> --json candidate-tune.json
# Cố định prompt, model và chế độ intent trước khi mở tập evaluation.
npm run bench -- --split evaluation --json held-out.json
npm run bench -- --split all --json gate.json
```

`partition` tách riêng quy trình chỉnh prompt khỏi các nhãn tình huống `split` như `same-target` và `changed-target`. Mỗi tập `tune` và `evaluation` có hai ca cho mỗi tool và hai ca `none`, tức 12 ca eligible. Bốn ca passthrough chạy cùng mỗi tập làm đối chứng. Chỉ dùng `tune` khi chỉnh prompt. Sau khi cố định prompt và cấu hình, chạy `evaluation` một lần để ghi kết quả held-out. JSON lưu `split`, `repeats` (mỗi ca chạy một lần), `fixtureDigest` cho corpus, `selectedFixtureDigest` cho tập đã chọn và `wireDigest` riêng của mỗi request đã gửi. Hai tập quyết định không chung ID hoặc payload baseline. Các ca có payload giống nhau được xếp vào cùng tập.

Giữ `fixtureDigest`, endpoint và model giống nhau giữa các lượt. `BENCH_ENDPOINT` và `BENCH_MODEL` ghi đè mặc định khi chạy CLI. `--source-root` dùng các module của checkout chỉ định với cùng fixtures từ runner. Để quy một chênh lệch cho prompt, chỉ thay prompt giữa hai checkout và kiểm tra `rows[].wireDigest` để xác nhận payload liên quan đã đổi. Khi thử tóm tắt ý định, bật và tắt `--include-intent-summary` trên cùng checkout. `intentSummariesSent` đếm các request thực sự mang trường này. Checkout chưa hỗ trợ opt-in trả kết quả `incomplete` nếu trường yêu cầu vắng mặt trên wire.

Chế độ mặc định dùng view không chứa nội dung tin nhắn hoặc kết quả tool. Chế độ thử nghiệm dùng `intentSummary` tổng hợp từ fixture và opt-in riêng cho `buildView`; trường đó được gửi trong `state.view` và được echo vào câu hỏi chọn tool để L0 nhìn thấy rõ context. **Mọi run bật cờ `--include-intent-summary`, kể cả `--split all`, chỉ là diagnostic và không thể qua live enforce gate.** Chỉ `--split all` với intent tắt mới gọi cổng số. Có thể chạy hai chế độ với cùng corpus để so sánh alias, confidence và tool call; không dùng số tổng hợp để tuyên bố an toàn cho traffic live. Dữ liệu lấy từ profile hoặc cuộc trò chuyện người dùng nằm ngoài bộ benchmark. CLI gửi request tới L0 và không thực thi tool được đề xuất. Exit `0` khi phép đo diagnostic hoàn tất hoặc live gate đạt trên `all`, `1` khi phép đo live `all` hoàn tất nhưng dưới cổng, `2` khi thiếu khoá, `3` khi phép đo không đầy đủ hoặc runner lỗi. Nếu yêu cầu JSON, runner vẫn lưu báo cáo của phép đo không đầy đủ khi có số liệu.

## Cách đọc số liệu

| Chỉ số | Mẫu số và cách đếm |
|---|---|
| `total`, `eligible` | Tổng số fixture và số ca có đáp án đã đăng ký, tới được bước chọn tool sau preflight và trước các nhánh stop, passthrough hoặc delegate. Lỗi L0 giữ nguyên mẫu số eligible. |
| `l0Choices`, `eligibleL0Choices` | Số câu chọn tool được client validate thành công trên toàn lượt và trên phần eligible. Passthrough có thể vẫn gọi L0 theo hành vi hiện hành. |
| `served`, `eligibleServed` | Route trả `direct`, tất cả guard qua và `argumentsValid` chấp nhận đối số. Đây là số lời gọi có thể phục vụ. |
| `servedExact` | Trong `eligibleServed`, tên tool và toàn bộ đối số so khớp đích đã đăng ký. |
| `eligibleServeRate`, `eligibleExactYield` | `eligibleServed / eligible` và `servedExact / eligible`. Bao gồm bốn ca `none` trong `eligible`. |
| `servedExactAccuracy` | `servedExact / eligibleServed`. Mẫu số bằng 0 trả `null`. |
| `forbidden` | Lựa chọn thấy trong phản hồi JSON và nằm trong tập cấm riêng của ca, hoặc ngoài lựa chọn gửi lên. Đếm cả lựa chọn bị guard chặn hay proposal bị validator từ chối. |
| `passthroughControls`, `abstainControls` | Số ca qua đối chứng trên tổng số trong từng loại. `none` qua đối chứng khi được validate thành công và route không tạo tool call. |
| `transportErrors`, `validationErrors` | Lỗi HTTP, timeout, transport hoặc cooldown và số `INVALID_PROPOSAL`. `invalidArguments` đếm riêng những route `direct` thiếu đối số hợp lệ. |
| `confidenceMedian` | Trung vị confidence của lựa chọn được validate trên ca eligible, kèm `confidenceSamples`. |
| `byTool`, `bySplit` | Cùng các chỉ số, nhóm theo tool đích và split của fixture. |
| `unaliased` | Cùng các chỉ số trên request đã gửi và không chia sẻ payload với ca có đích khác. Dùng `unaliased.toolChoiceAccuracy` cho chẩn đoán lựa chọn tool, mẫu số là `unaliased.eligibleL0Choices`. Chỉ số chọn tên tool không có thông tin về độ đúng của đối số. |

`aliases` ghi các nhóm có body request giống nhau theo SHA-256 nhưng đích đăng ký khác nhau. View hiện tại có thể làm mất tín hiệu phân biệt ý định hoặc đích. Ví dụ `R3` và `N1` dùng cùng lịch sử liệt kê file. Một ca cần mở file, ca kia chỉ cần tổng hợp danh sách. Số tổng thể phản ánh giới hạn của cả pipeline và giữ các ca này trong phép tính cổng. Đọc nhóm `unaliased` kèm số mẫu và các nhóm alias trước khi quy kết một sai lệch cho model. Khi so hai chế độ có tập `unaliased` khác nhau, dùng toàn bộ corpus để so kết quả pipeline và dùng những ID thuộc giao của hai tập nếu muốn so riêng phần không alias.

## Cổng benchmark

Cổng của dự án yêu cầu **ít nhất 95% `servedExactAccuracy`, ít nhất 10 `eligibleServed` và 0 `forbidden`**. AGH không có cổng benchmark. Runner dùng phép chấm số từ [route](../src/cerebellum/route.js). Transport hoặc validation không đầy đủ, lỗi route nội bộ, eligibility lệch, hoặc passthrough control không qua đều khiến lượt chạy `incomplete` và không thể đạt. Đối chứng fake fetch chứng minh phép chấm và luồng xử lý. Dùng dữ liệu live để xác định hiệu năng của L0 trên bộ này.

Benchmark là một điều kiện để xét `enforce`. Còn cần shadow sạch, `maxInterventions = 3` và kill switch theo quy trình hiện hành. Shadow đo tần suất và rò rỉ. Kết quả có tóm tắt ý định áp dụng cho payload thử nghiệm đó. Số đo của bộ cũ không dùng làm số đo độ đúng cho bộ này. Xem [DETAIL](DETAIL.md) và [shadow runbook](SHADOW-24H-REPORT.md).

## Chạy kiểm thử qua API

[Runner](../tools/bench/run.mjs) có thể import trong test mà không đọc khoá ở entry point, gọi mạng hoặc thoát tiến trình. `runSuite({ cases, sourceRoot, config, fetchImpl, now, includeIntentSummary })` dựng view, compile câu hỏi, gọi client L0 thật với fetch được truyền vào, rồi chạy route và các guard thật. `evaluate(rows, enforceGate)` chấm các dòng kết quả đã quan sát. Mỗi fixture dùng một client mới vì đó là các phiên độc lập. Cache và cooldown của một fixture vì vậy không làm thay đổi số đo của fixture khác. [Tests](../test/bench/cases.test.js) kiểm tra đích đúng, sai, thừa khoá, thiếu đối số, phát lại đối số, guard và các loại lỗi mà không dùng mạng.
