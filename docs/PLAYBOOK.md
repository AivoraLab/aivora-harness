# Playbook — cách làm một "đợt" trong repo này

Tài liệu này ràng buộc. `AGENTS.md` nói **làm gì**; file này nói **làm thế nào** để
một đợt được coi là xong mà không phải làm lại.

Nó được viết từ Đợt 2 (P0 spike), gồm cả những lần đo sai và những kết luận phải
rút lại. Đọc hết trước khi mở một đợt mới.

---

## 0. Nguyên tắc gốc

1. **Đo trước khi viết.** Một giả thuyết kiến trúc chưa đo thì chưa được dùng làm
   nền cho mã sản phẩm.
2. **Bằng chứng phải phân biệt được.** Một quan sát mà giả thuyết sai cũng cho ra
   kết quả y hệt thì không phải bằng chứng. Xem §4.
3. **Người đo không phải người duy nhất tin.** Sau khi tự đo xong, thuê một agent
   khác tái lập từ đầu và **bảo nó bác bỏ**.
4. **Thất bại phải được ghi.** Mọi kết luận bị rút lại đều vào biên bản, kèm lý do.
   Im lặng về một lần đo sai là lỗi, không phải gọn gàng.
5. **Không làm yếu thước đo để xanh.** Sửa nguyên nhân, không sửa guard.

---

## 1. Cấu trúc một đợt — 5 pha

| Pha | Việc | Ai làm |
|---|---|---|
| 1. Chốt cổng | Viết rõ đợt này trả lời **một** câu hỏi gì; nếu câu trả lời là "không" thì kiến trúc đổi thế nào | Bạn, một mình |
| 2. Recon song song | Mỗi agent đọc **một** hệ con, ghi một file phát hiện | 4–6 agent, cùng lúc |
| 3. Đọc lại điểm quyết định | Tự đọc phần xương sống, không giao | Bạn |
| 4. Dựng + đo | Code chính bạn viết; test/harness/cơ chế thì giao | Bạn + 2–3 agent |
| 5. Bác bỏ + review | Một agent tái lập từ đầu; một reviewer đột biến code | 2 agent, hai vòng |

Pha 1 không được bỏ. Nếu bạn không viết được câu "nếu câu trả lời là không thì X
đổi thành Y", thì đợt đó chưa đủ rõ để làm.

---

## 2. Cách gọi agent recon

Đợt 2 dùng 6 agent cho 6 hệ con. Con số không quan trọng; điều quan trọng là
**mỗi agent sở hữu đúng một vùng** và **ghi ra đúng một file**.

### Vì sao phải chia

Sáu báo cáo Đợt 2 nặng 35–56 KB mỗi cái. Một agent ôm cả sáu sẽ cạn context giữa
đường và bắt đầu tóm tắt bằng phỏng đoán thay vì trích dẫn. Chia nhỏ không phải
để nhanh — để **mỗi báo cáo còn đủ chỗ trích code**.

### Mẫu prompt recon

```
Bạn là agent recon CHỈ ĐỌC cho dự án <tên>.

## Nhiệm vụ
Xác định chính xác <một câu hỏi hẹp>.

## Nguồn
<đường dẫn chính xác tới thư mục/file nguồn>

## Câu hỏi phải trả lời
1. <câu hỏi cụ thể, trả lời được bằng code>
...
8. <câu hỏi về trường hợp biên hoặc lỗi>

## Ràng buộc
- CHỈ ĐỌC source. Được ghi đúng một file: <đường dẫn file kết quả>.
- Mọi khẳng định phải kèm trích code nguyên văn và `file:dòng`.
- Không xác định được thì ghi `KHÔNG XÁC ĐỊNH ĐƯỢC` + lý do. KHÔNG BỊA.
  Một câu "không biết" có giá trị hơn một câu sai.
- Dùng grep để định vị trước, read với offset/limit sau. Đừng đọc cả file lớn.

## Trả về
Tóm tắt ≤ 40 dòng: (a)... (b)... (c)... và đường dẫn file kết quả.
```

### Bốn luật bắt buộc trong prompt recon

1. **Nêu rõ "chỉ đọc" và giới hạn file được ghi.** Không có luật này, agent sẽ
   "tiện tay" sửa thứ khác.
2. **Bắt trích `file:dòng`.** Đây là thứ khiến báo cáo kiểm chứng được thay vì
   nghe hợp lý.
3. **Cho phép nói "không biết".** Nếu không, agent sẽ lấp chỗ trống bằng suy đoán
   nghe rất tự tin. Đợt 2 có 4/6 báo cáo **có** mục "KHÔNG XÁC ĐỊNH ĐƯỢC" (chỉ
   2/6 đặt nó ở cuối) — đó là dấu hiệu tốt, không phải báo cáo thiếu.
4. **Giới hạn độ dài trả về, nhưng cho ghi file dài.** Trả về ngắn để không ngốn
   context của bạn; file dài để giữ chi tiết khi cần tra.

### Điều phải tự làm, không giao

Đọc lại **phần xương sống** của vấn đề bằng mắt mình. Đợt 2: tôi tự đọc
`assembler.ts` (208 dòng) và chỗ dispatch waterfall trước khi tin bất kỳ báo cáo
nào. Không phát hiện sai lệch nào — nhưng nhờ vậy tôi đủ hiểu để đánh giá sáu báo
cáo kia, và để nhận ra báo cáo nào đang suy đoán.

---

## 3. Cách gọi agent dựng và đo

### Việc gì giữ lại, việc gì giao

| Giữ lại | Giao |
|---|---|
| Code ở điểm quyết định (plugin chặn seam) | Test cho code đó |
| Quyết định cấu hình/API | Harness chạy thực nghiệm |
| Đọc và phán đoán báo cáo | Đo cơ chế ở tầng thấp |
| Viết biên bản | Đột biến code để kiểm test |

Lý do: code ở điểm quyết định có **quan hệ ràng buộc chặt** với config, harness và
test. Giao nó cho một agent trong khi bạn viết harness song song là mời lệch
contract. Đợt 2 giao test và harness **sau khi** plugin đã chạy được.

### Prompt cho agent đo phải nêu kỳ vọng cụ thể

Đừng viết "hãy kiểm tra hoạt động". Viết ra **kết quả nào thì coi là đúng**:

```
## Điều cần đạt
- Ít nhất một lần chạy trong đó stdout có `tool_call` tên `read` VÀ
  `tool_result` với `status: completed`, mà không có request mạng nào.
- Chạy thêm một lần đối chứng với cờ tắt, và hành vi phải KHÁC đi.
```

Không có dòng thứ hai thì agent sẽ dừng ở lần chạy thành công đầu tiên và không
bao giờ phát hiện rằng plugin có thể đang chặn nhầm.

---

## 4. Kỷ luật bằng chứng — phần quan trọng nhất

Đợt 2 có **ba tầng bằng chứng**, và tầng yếu nhất suýt được dùng để merge.

### Ba tầng

| Tầng | Là gì | Sức mạnh |
|---|---|---|
| Quan sát | Đọc file sinh ra, log, ledger, projection | **Yếu** — thường bị nhiều nguyên nhân cùng giải thích |
| Cơ chế | Gọi thẳng handler thật của bên thứ ba với hai đầu vào khác nhau đúng một biến | **Mạnh** — chỉ ra được nguyên nhân |
| Thứ tự | Dựng context/khung thật rồi kiểm thứ tự thực thi | **Mạnh** — chỉ ra được cơ chế |

### Phép thử bắt buộc

Trước khi ghi "ĐẠT", trả lời được câu này:

> Nếu giả thuyết của tôi **sai**, thì kết quả quan sát sẽ **khác đi ở đâu**?

Nếu câu trả lời là "không khác gì", đó không phải bằng chứng.

### Ba cái bẫy đã thật sự mắc

**Bẫy 1 — bằng chứng luôn đúng.**
Đợt 2: "ledger rỗng ⇒ cost-meter không ghi". Kiểm toán viên chạy model **có giá**
với 100k/50k token thật, chi phí vào projection đúng `0.09`, mà ledger **vẫn
rỗng**. Vậy ledger rỗng không phân biệt được "bị chặn" với "không bao giờ ghi".
Bằng chứng này vô giá trị.

**Bẫy 2 — bằng chứng bị nhiều nguyên nhân cùng giải thích.**
"Cột cost bằng 0 ⇒ không bị tính tiền." Route không có trong bảng giá thì cost
bằng 0 **kể cả khi có `usage`**. Quan sát đó đúng với cả hai giả thuyết.

**Bẫy 3 — đo trong lúc file đang bị sửa.**
Một lần chạy rơi đúng khoảng một agent khác đang sửa file, cho kết quả **ngược
lại** với sự thật, và tôi suýt tin nó hơn reviewer. Luật rút ra: khi hai nguồn
mâu thuẫn, **làm một probe tối giản độc lập**, đừng chọn bên nào nghe hợp lý hơn.

### Đối chứng dương là bắt buộc

Mọi phép đo "X không xảy ra" phải kèm một phép đo "X có xảy ra khi tôi cố tình
làm nó xảy ra". Đợt 2 có `positive-control.js` — cùng chặn seam, nhưng phát thêm
đúng một chunk. Nhờ nó mới chứng minh được sự im lặng là do thiết kế, không do
thành phần kia hỏng.

**Đã trả (issue #13):** đối chứng dương **cho tuyên bố cost-meter** đã có bản chạy
trên CI. `test/cerebellum/cost-meter-silence-ci.test.js` không cần biến môi trường
nào và không `skip`; nó khẳng định hai **điều kiện cần** — không một chunk `usage`
nào trong mọi nhánh và mọi `Route`, và khi can thiệp thì không gọi `next()` với
listener đăng ký `prepend: true` — rồi ghi rõ ngay đầu tệp rằng đó là điều kiện
**cần**, không phải chứng minh trực tiếp. Tệp đó đỏ khi thêm một chunk `usage` vào
`buildChunks` (6 test đỏ) và đỏ khi bỏ `prepend: true` (đếm được cost-meter chạy 1
lần thay vì 0). Test cần biến môi trường vẫn giữ nguyên, và vẫn là chứng minh trực
tiếp ở máy có cài plugin. (Các đối chứng dương khác trong
`test/spikes/synthetic-stream.test.js` thì không cần env, nên chúng chạy trên CI.)

---

## 5. Cách gọi reviewer

Reviewer phải **độc lập và có răng**. Prompt cần bốn thứ:

1. **Đường dẫn repo + nhánh**, để nó tự `git diff`.
2. **Danh sách tuyên bố phải kiểm**, mỗi cái kết luận ĐÚNG / SAI / KHÔNG KIỂM
   CHỨNG ĐƯỢC.
3. **Bắt đột biến code** để chứng minh test có răng. Cách làm an toàn: copy file ra
   thư mục nháp, sửa bản copy, chạy test; **cấm sửa file gốc**. Nếu test hard-code
   đường dẫn tới file gốc thì reviewer phải nói rõ "không đột biến được" thay vì
   bỏ qua.
4. **Bắt nêu số liệu tự chạy**, không được nhắc lại số trong mô tả PR.

### Vòng hai

Sau khi sửa, gọi lại **đúng reviewer đó** với danh sách phát hiện. Nó phải kiểm
từng cái đã đóng chưa **và** tìm lỗi do chính bản sửa sinh ra. Đợt 2 vòng hai tìm
thêm 4 nit, trong đó có một lỗi thật (script xoá biến môi trường của shell cha
trước khi phần validate có thể ném).

### Reviewer có thể sai

Đợt 2 reviewer kết luận "`ctx.on('dispose')` là code chết" và **đúng**. Nhưng
cũng chính vòng đó có một phát hiện chỉ đúng một phần. Luật: mỗi phát hiện phải
được **kiểm lại độc lập** trước khi sửa — không sửa mù, không bỏ qua mù.

---

## 6. Cạm bẫy môi trường và công cụ

Các bẫy về *bằng chứng* nằm ở §4; mục này chỉ ghi bẫy *môi trường, công cụ và
guard*. Phần môi trường trùng với `AGENTS.md` §4 là có chủ ý, và **không bên nào
đầy đủ hơn bên nào**: `AGENTS.md` §4 có lệnh mẫu cho `git push`/`gh pr merge` và
hai mục chỉ có ở đó (`pnpm` hỏng, không có mạng/API key); mục này đi sâu hơn ở
nhánh filesystem của guard và ở các bẫy test.

**Môi trường**

- Sandbox chỉ cho ghi trong repo. Ghi ra ngoài bị từ chối, và biểu hiện dễ nhầm là
  lỗi ứng dụng.
- `node --test` cần `--test-isolation=none` ở máy local; trên CI thì ngược lại.
  Vì thế có hai script: `npm test` và `npm run test:ci`.
- Trong sandbox này Node **không** spawn được tiến trình con — `execFileSync('git')`
  trả `EPERM`. Vì vậy mọi công cụ cần gọi `git`/`gh` phải có nhánh dự phòng, và
  driver nên viết bằng PowerShell. Đừng dựa vào việc Node gọi được `git`.
- `git push` lỗi `schannel: SEC_E_NO_CREDENTIALS`. Đổi backend TLS sang OpenSSL và
  truyền token qua biến môi trường `GIT_CONFIG_*`, không ghi vào `.git/config`.
- `gh pr merge` cũng lỗi vì nó gọi git nội bộ. Dùng API.
- Lệnh PowerShell dài một dòng hay bị hỏng ký tự. **Viết ra file `.ps1` rồi chạy.**
- File ghi có thể lỗi `EIO`/`Win32 1175` khi nguồn đang bị symlink. Thử lại một lần.
- Sau mỗi lần ghi file, chạy `node --check` và quét ký tự lạ. Garbage token đã
  xuất hiện nhiều lần trong dự án này.

**Guard**

- Trên CI guard quét **file trong git**; file bị ignore vẫn nằm trên đĩa là trạng
  thái đúng, không phải vi phạm. Ở máy này `git` không chạy được từ Node,
  nên guard rơi vào nhánh filesystem — và nhánh đó **không được** bỏ qua chính
  những thư mục nó phải kiểm. Đây từng là một lỗ thật.
- Guard phải so **từng đoạn đường dẫn**, không chỉ tên file — nếu chỉ so tên file
  thì một thư mục bị cấm lồng sâu sẽ lọt.
- Hạn chế đã biết, chưa sửa: trong nhánh filesystem, guard so `.gitignore` theo
  gốc, nên một file như `spikes/x/telemetry.jsonl` tuy đã bị ignore vẫn bị báo.

**Test**

- Test xanh không chứng minh test có răng. Chỉ đột biến mới chứng minh.
- Đừng để test bóp méo code sản phẩm. Nếu code phải thêm `if (typeof x ===
  'function')` chỉ để một ctx giả không vỡ, thì **sửa ctx giả**, không sửa code.
- Test khẳng định một bug đang tồn tại là bug của test. Đợt 2 có một test cũ khẳng
  định `ctx.handlers.has('dispose')` — nó chứng minh đúng cái code chết đó.

---

## 7. Checklist bắt buộc trước khi merge

- [ ] Câu hỏi cổng của đợt được trả lời, và câu trả lời có **bằng chứng ở tầng cơ chế hoặc tầng thứ tự**, không chỉ tầng quan sát
- [ ] Có **đối chứng dương** cho mọi tuyên bố "X không xảy ra", và đối chứng đó **chạy được trên CI** (không phụ thuộc biến môi trường)
- [ ] Mọi ràng buộc quan trọng có ít nhất một test **không** cần biến môi trường
- [ ] Một agent **độc lập** đã tái lập từ đầu và báo ĐÚNG/SAI từng tuyên bố
- [ ] Reviewer đã **đột biến** code và test đỏ lên
- [ ] Reviewer vòng hai xác nhận các phát hiện đã đóng, và không có hồi quy
- [ ] Mọi thay đổi **sau** vòng hai đã qua thêm một vòng nữa, hoặc lý do bỏ qua đã ghi vào biên bản
- [ ] `npm test` **0 fail** ở cả hai chế độ, và **0 skip** ở chế độ có biến môi trường
- [ ] `npm run guards` 4/4
- [ ] CI xanh trên ubuntu **và** windows
- [ ] Sau mọi lần merge, CI trên `main` đã xanh lại **trước khi** merge PR tiếp theo
- [ ] Nếu có thu hẹp phạm vi một luật `.gitignore`, guard tương ứng đã được làm chặt **trong cùng PR**
- [ ] Mọi kết luận bị rút lại đã ghi vào biên bản, kèm lý do
- [ ] Giới hạn đã ghi rõ: cái gì **chưa** kiểm được
- [ ] Báo cáo đã đăng vào issue nhật ký

### 7.1. Thứ tự merge

Đây là luật, không phải lời khuyên: merge xong một PR thì phải đợi CI trên
`main` xanh lại rồi mới merge PR tiếp theo.

| `main` | Kết quả CI |
|---|---|
| `50933d7` (sau PR #16) | **success** |
| `d7cb03b` (sau PR #17) | **failure** |
| `4979d22` (sau PR #20) | **success** |

`MERGEABLE` chỉ nghĩa là hai nhánh không xung đạt, không chạy lại test trên
kết quả **sau** merge. Mọi PR xanh trên base của nó không chứng minh được
`main` xanh sau khi merge.

---

## 8. Nhật ký Đợt 2 như ví dụ áp dụng

| # | Agent | Việc | Kết quả |
|---|---|---|---|
| 1–6 | recon | 6 hệ con của DSH, mỗi agent một vùng | 6 báo cáo 35–56 KB; phần lớn khẳng định có `file:dòng`, nhưng vẫn có câu không trích nguồn |
| 7 | test | bộ test cho plugin, gồm chạy chunk qua accumulator + assembler **thật** | tìm ra 1 bug config |
| 8 | harness | `run.ps1` + `overlay.mjs`, 4 thí nghiệm | phát hiện cách chạy headless không cần cài gì |
| 9 | cơ chế | test đo thẳng handler của cost-meter + thứ tự waterfall | bằng chứng thật cho tiêu chí 2 |
| 10 | **kiểm toán** | tái lập từ đầu, bảo nó bác bỏ | **bác bỏ bằng chứng đầu tiên của tôi** |
| 11 | reviewer v1 | 7 phát hiện, có đột biến | 2 lỗ hổng test + 1 bug thật |
| 12 | fix (a) | sửa `index.js`, `run.ps1`, `src/jev`, guard, test | 6/7 phát hiện đóng (#5 đóng một phần) |
| 13 | fix (b) | sửa 3 trong 4 nit của vòng hai | biến môi trường shell cha, comment, số liệu PR |
| 11 | reviewer v2 | cùng reviewer, xác nhận đóng + tìm hồi quy | 4 nit, không hồi quy |

Ô "12" và "13" là hai đợt sửa nối tiếp trên cùng nhánh; reviewer v2 giữ nguyên số
11 vì là cùng một agent được gọi lại.

**Một chỗ Đợt 2 đã vi phạm chính playbook này:** sau vòng hai, tôi sửa 3 nit rồi
merge luôn mà **không gọi lại reviewer lần thứ ba**. `822cdb5` chạm vào `run.ps1`
và `src/jev/index.js` — đúng phần mà checklist §7 đòi phải được reviewer xác
nhận. Ba nit đó đã được reviewer **nêu**, nhưng **bản sửa** thì chưa ai kiểm độc
lập — đúng chỗ §0.3 nói là không được phép. Quy trình sai, và nó chỉ được phát
hiện vì chính reviewer đọc lại tài liệu này. Luật bổ sung: **mọi thay đổi sau
vòng hai đều phải qua một vòng nữa; nếu bỏ qua, ghi lý do vào biên bản.**

Điều đáng chú ý thứ hai: **agent số 10 mới là người cứu kết quả.** Không có nó, tôi
đã merge một bằng chứng luôn đúng. Chi phí của nó là một lần gọi; giá trị là toàn
bộ tiêu chí 2.

**Một lần vi phạm khác, lần này của lead:** `main` đã từng đỏ vì merge sai
thứ tự. `main` @ `50933d7` xanh, `d7cb03b` đỏ, và chỉ được sửa ở `4979d22`.
Nguyên nhân: #17 đổi hợp đồng `src/cerebellum/route.js`, #16 viết test theo
hợp đồng trước đó; mọi PR xanh trên base của nó. Từ nay, sau mọi lần merge
phải đợi CI trên `main` xanh lại (mục §7.1).

---

## 9. Một đợt tốt trông như thế nào

- Câu hỏi cổng trả lời được bằng **một câu**, và câu đó thay đổi quyết định của
  đợt sau.
- Có ít nhất một kết luận **bị rút lại** và được ghi lại. Một đợt không có phát
  hiện nào đáng ngờ thường là đợt đo chưa đủ sâu.
- Người đọc biên bản biết chính xác **cái gì chưa được kiểm**.
- Agent sau đọc biên bản là dựng lại được, không cần hỏi lại.
