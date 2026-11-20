# Working on aivora-harness

Hợp đồng làm việc cho agent. Đọc hết file này trước khi sửa bất cứ thứ gì.

Repo này là một bundle plugin cho DeepSeek Harness, viết bằng **ESM JavaScript thuần** — không build step, không dependency, không TypeScript.

---

## 0. Đọc trước khi làm

```bash
gh issue list --state open          # kế hoạch đợt và nhật ký tiến độ
git log --oneline -5
git status --short
```

Đọc thêm `README.md` và `docs/DETAIL.md`. Nếu đợt bạn định làm đang bị khoá bởi một cổng chưa qua, **đừng nhảy cóc** — hãy làm cổng đó trước hoặc báo lại.

Trước khi mở một đợt mới, đọc **`docs/PLAYBOOK.md`**. File đó ràng buộc *cách* làm: chia agent thế nào, prompt ra sao, kỷ luật bằng chứng, và những cạm bẫy đã thật sự gây lỗi. Hai file bổ sung nhau, **không file nào đầy đủ một mình**: §4 dưới đây là bản ngắn để quét nhanh, playbook đi sâu hơn ở một số mục — nhưng riêng `git push`/`gh pr merge` thì §4 ở đây có lệnh mẫu đầy đủ hơn.

---

## 1. Mô hình đợt và cổng

| Đợt | Nội dung | Cổng để qua |
|---|---|---|
| 0 | Test harness | `npm test` pass |
| 1 | L0 `aivoraJev` đóng gói | Bundle cài được, service `active` |
| 1.5 | Review + CI | 4 guard pass, CI xanh |
| **2** | **P0 spike** | **4/4 tiêu chí trong issue #1** |
| 3 | L1 cerebellum | 8 guard + shadow mode |
| 4 | L2 gate + progress | Test với IM và `create_skill` |
| 5 | UI, i18n, memory | Context Events đúng producer |
| 6 | Harden + phát hành | Cổng push rỗng |

**Quy tắc cứng:** Đợt 2 phải xong trước Đợt 3. Nếu `llm/stream` không nhận stream tổng hợp, toàn bộ L1 phải đổi hướng sang thay `AgentFactory` và công sức tăng 3–5×. Viết L1 trước khi spike xong là đánh cược.

---

## 2. Vòng làm việc bắt buộc

1. **Nhánh mới** từ `main`: `git checkout -b <fix|feat|ci>/<slug>`. Không bao giờ commit thẳng lên `main`.
2. **Viết thay đổi nhỏ nhất** giải quyết đúng vấn đề. Không gộp việc không liên quan.
3. **Viết test cùng lúc** với code. Test phải fail trước khi sửa và pass sau khi sửa — nếu không chứng minh được điều đó, test chưa có giá trị.
4. **Chạy kiểm tra cục bộ:**
   ```bash
   npm test        # toàn bộ test
   npm run guards  # 4 guard
   ```
5. **Commit** theo conventional commits: `fix(l0): ...`, `feat(l1): ...`, `ci: ...`. Thân commit giải thích **vì sao**, không chỉ **cái gì**.
6. **Push và mở PR** (`gh pr create`). PR body nêu bối cảnh, thay đổi, bằng chứng kiểm chứng.
7. **Review độc lập.** Spawn một agent reviewer với PR đó. Agent này **chỉ đọc**: không sửa file, không commit, không merge. Prompt phải nêu rõ 4 điều: (a) đường dẫn repo và nhánh, (b) PR claims gì, (c) phải kiểm chứng bằng code chứ không tin mô tả, (d) phải chạy test và báo số liệu thật.
8. **Đóng các phát hiện.** Sửa, thêm test hồi quy, push lại. Lặp tới khi reviewer không còn phát hiện có ý nghĩa.
9. **Merge chỉ khi:** CI xanh **và** các phát hiện đã đóng. Dùng API merge (xem mục 4).
10. **Báo cáo tiến độ** vào issue nhật ký (mục 3). Đây là bước bắt buộc, không phải tuỳ chọn.

---

## 3. Báo cáo tiến độ — bắt buộc

Issue nhật ký: **#4** (`.agent` không push, nên issue là nguồn sự thật duy nhất về tiến độ).

Sau khi xong một đợt, hoặc một mảng việc có ý nghĩa, thêm **một comment**:

```bash
# ghi ra file trước để tránh lỗi quoting
gh issue comment 4 --body-file <file>
```

Mẫu:

```markdown
## Đợt <N> — XONG

**Commit:** <sha ngắn> (PR #<n> nếu có)
**Thời điểm:** <YYYY-MM-DD>

### Đã làm
- <việc cụ thể>

### Bằng chứng
<lệnh đã chạy + kết quả thật: số test, số guard, trạng thái CI>

### Quyết định đã thay đổi
- <điều gì đổi so với kế hoạch, vì sao>

### Còn nợ / rủi ro
- <việc chưa làm, hoặc chưa kiểm chứng được>

### Bước kế
- <việc tiếp theo>
```

Quy tắc:
- **Một đợt một comment.** Không gộp.
- **Chỉ ghi điều đã kiểm chứng.** Chưa chạy được thì nói rõ là chưa.
- **Thất bại cũng phải báo.** Im lặng là lỗi.
- Trạng thái hợp lệ: `XONG`, `MỘT PHẦN`, `THẤT BẠI`, `BỊ CHẶN`.

---

## 4. Môi trường và cạm bẫy

Những điều dưới đây đã thực sự gây lỗi trong dự án này. Đừng phát hiện lại.

**Sandbox `workspace-write`.** Chỉ ghi được trong thư mục dự án. Ghi ra ngoài bị từ chối — biểu hiện dễ nhầm là lỗi ứng dụng.

**`pnpm` hỏng khi gọi từ shell** (`unable to open database file`, vì sandbox chặn ghi store). Nhưng `plugin_manager install_bundle` **chạy được** — nó thực thi ngoài sandbox. Đừng cố sửa pnpm; dùng `plugin_manager`.

**`node --test` cần `--test-isolation=none` ở máy local.** Mặc định nó spawn tiến trình con và bị `EPERM`. Trên CI thì ngược lại: dùng isolation thật. Vì thế có hai script: `npm test` (local) và `npm run test:ci`.

**`git push` lỗi `schannel: SEC_E_NO_CREDENTIALS`.** Cách đúng: đổi backend TLS sang OpenSSL và truyền token qua **biến môi trường** `GIT_CONFIG_*`, không ghi vào `.git/config`:

```bash
git -c http.sslBackend=openssl push
# cộng http.extraHeader: "AUTHORIZATION: basic <base64(x-access-token:TOKEN)>" qua GIT_CONFIG_KEY_*/VALUE_*
```

**`gh pr merge` cũng lỗi** vì nó gọi git nội bộ. Dùng API:

```bash
gh api -X PUT repos/AivoraLab/aivora-harness/pulls/<n>/merge \
  -f merge_method=squash -f commit_title="<title> (#<n>)"
```

**Bundle được symlink vào profile**, nên file nguồn có thể bị khoá trong tích tắc khi ghi. Gặp `EIO`/`Win32 1175` thì thử lại một lần.

**L0 (TypeSafe) gọi được — dòng cũ ghi "không có mạng" đã sai.** Kiểm ngày
2026-11-20: `api.typesafe.ai` phân giải và trả lời; `POST /v1/systemone` không
khoá trả `403 Must supply an API key`, có khoá trả `200`. Khoá nằm ở user env
`TYPESAFE_API_KEY` (không nằm trong `.dsh/.credentials.yaml`).

Vì vậy: test **vẫn** phải dùng `fetchImpl` giả (không phụ thuộc mạng, không
phụ thuộc khoá, chạy được trên CI), nhưng có thể kiểm chứng hợp đồng wire
**bằng tay** với L0 thật. Đừng thêm test tự gọi mạng: CI không có khoá.

**Không spawn được tiến trình con từ Node.** `execFileSync('git')` trả `EPERM`, nên guard `load` dùng `import()` thay `node --check`, và không có script Node nào **trông cậy được** vào việc gọi `gh`/`git` — phải gọi ở shell. Guard `hygiene` có gọi `git` nhưng bắt buộc phải có nhánh dự phòng cho trường hợp đó.

---

## 5. Ranh giới cứng

- **Không bao giờ commit:** `agnes-harness/`, `RESEARCH-AGNES-TO-DSH.md`, `PLUGIN-INTEGRATION-MAP.md`, `*.html`, `.agent/`, `telemetry.jsonl`. Đây là yêu cầu gốc của dự án. `git add -f` cũng bị guard `hygiene` chặn ở CI.
- **Không sửa `.gitignore` để cho tài liệu bị cấm lọt qua.** Nếu cần thêm loại tài liệu mới, thêm vào danh sách chặn. Đã có một ngoại lệ được chấp nhận (Đợt 2): `/spikes/` được thu hẹp thành `/spikes/*` cộng `!/spikes/synthetic-stream/` để đúng một spike vào repo. Ngoại lệ đó hợp lệ vì nó **không** mở đường cho tài liệu bị cấm, và guard `hygiene` đã được làm chặt hơn **trong cùng PR**. Mọi thay đổi `.gitignore` khác phải kèm việc làm chặt guard tương ứng, nếu không thì bị coi là làm yếu hàng rào.
- **Không làm yếu guard để CI xanh.** Sửa nguyên nhân, không sửa thước đo.
- **Không import `@deepseek-ai/*`.** Profile chỉ có ba gói host; import gói khác sẽ làm bundle gãy lúc cài. Chỉ dùng `ctx` được truyền vào và thư viện chuẩn Node.
- **Không thêm dependency hay build step.** Bundle phải cài được bằng đường dẫn thư mục mà không cần cài gì.
- **Không push thẳng `main`.** Luôn qua PR.

---

## 6. Định nghĩa hoàn thành

Một việc chỉ được coi là xong khi **tất cả** đúng:

- [ ] `npm test` pass
- [ ] `npm run guards` pass
- [ ] CI xanh trên ubuntu **và** windows
- [ ] PR đã được một agent độc lập review
- [ ] Các phát hiện của review đã đóng hoặc được ghi nhận có lý do
- [ ] Đã merge
- [ ] Đã báo cáo vào issue #4

---

## 7. Nơi lưu tài liệu

| Loại | Ở đâu | Có push? |
|---|---|---|
| Hướng dẫn agent | `AGENTS.md` (file này) | Có |
| Phương pháp làm việc | `docs/PLAYBOOK.md` | Có |
| Hướng dẫn người dùng | `README.md`, `docs/DETAIL.md` | Có |
| Kế hoạch đợt, báo cáo tiến độ | `.agent/report/` | **Không** |
| Nghiên cứu nội bộ | `docs/RESEARCH-*.md`, `docs/PLUGIN-*.md` | **Không** |
| Bản tham chiếu | `agnes-harness/` | **Không** |
| Tiến độ dài hạn | Issue #4 | Có |

Khi tài liệu và code lệch nhau, **sửa code hoặc sửa tài liệu** — đừng để lệch. Guard `docs-sync` sẽ bắt ở CI.
