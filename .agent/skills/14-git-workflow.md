# 14 — Quy trình nhánh và deploy (git workflow)

Hai lệnh cho một chức năng mới: **`/branch`** (bắt đầu) và **`/deploy`** (kết thúc). Luồng: `main → <loại>/<tên> → PR → main`. Merge vào `main` thì Vercel tự deploy, không có bước deploy thủ công. Nhánh `dev` không nằm trong luồng này.

## Chọn lệnh nào

| Bạn nói | Lệnh | Việc làm |
|---|---|---|
| "làm chức năng X", "sửa lỗi Y", "tách nhánh" | `/branch <mô tả>` | Tách nhánh từ `main` mới nhất, rồi làm việc theo vòng spec → test → code → docs |
| "xong rồi", "đưa lên", "deploy" | `/deploy` | Chạy mọi cổng như CI, push, mở PR, chờ CI xanh, merge, xác nhận Vercel |

## /branch

1. `git status`: cây làm việc phải sạch. Nếu còn thay đổi dở, hỏi: mang theo sang nhánh mới, commit, hay stash.
2. `git fetch origin`, chuyển sang `main`, `git pull --ff-only` (không được fast-forward thì dừng và báo).
3. Đặt tên `<loại>/<slug>`: loại là `feat`, `fix`, `refactor`, `docs`, `chore` hoặc `test`; slug là tiếng Anh, chữ thường, gạch nối, tối đa 40 ký tự (ví dụ `feat/wishlist-share`). Tên đã có thì hỏi, không ghi đè.
4. `git switch -c <tên>`. Chưa push (push nằm ở `/deploy`).
5. Làm việc theo `CLAUDE.md`: vòng spec → test → code → docs; commit nhỏ, một ý một commit, tiếng Anh, có dòng `Co-Authored-By`.

## /deploy

1. Phải đang ở nhánh chức năng (không phải `main`) và cây làm việc sạch; còn thay đổi hợp lệ thì commit trước, chỉ `git add` từng file thuộc việc này (không `git add -A`, loại `.env*`, token, file tạm).
2. Chạy **đúng những gì CI chạy**, theo thứ tự, dừng ở lỗi đầu tiên và sửa gốc rễ (không bỏ qua, không thêm `retry`, không `--no-verify`):
   `yarn i18n:check` · `yarn conventions:check` · `yarn docs:check` · `yarn quality:check` · `yarn docs:check --changed --base=origin/main` · `yarn quality:check --changed --base=origin/main` · `yarn typecheck` · `yarn lint` · `CI=1 yarn test:coverage` (nền, mất vài phút; không dùng `--retry`).
3. `git fetch origin`; nếu `main` đã đi xa hơn thì merge `origin/main` vào nhánh (không rebase nhánh đã push), chạy lại các cổng bị ảnh hưởng.
4. `git push -u origin <nhánh>` (không bao giờ `--force`, không bao giờ push thẳng vào `main`).
5. Mở PR: `gh pr create --base main --head <nhánh>`; mô tả gồm thay đổi, cổng đã chạy và kết quả, rủi ro. File mô tả viết vào scratchpad, không vào repo. PR đã có thì dùng lại.
6. Chờ CI: `gh pr checks <số> --watch`. Đỏ thì `gh run view <run-id> --log-failed`, đọc log thật rồi mới kết luận nguyên nhân, sửa gốc rễ, push lại; tối đa 3 vòng rồi dừng và báo. Lỗi hạ tầng (job bị huỷ, runner lỗi): `gh run rerun --failed` đúng một lần. **Job nằm `queued` (chưa có bước nào chạy) quá 15 phút**: xem `https://www.githubstatus.com`, rồi `gh run cancel <id>` và `gh run rerun <id>` đúng một lần; vẫn `queued` thêm 15 phút thì **dừng, không canh tiếp**: báo chủ repo kèm bằng chứng (cổng chạy ở máy, link run, trạng thái GitHub) để chủ repo quyết định; không merge khi CI chưa chạy, không `--admin`. Chờ CI luôn có giới hạn thời gian, không đợi vô hạn. **E2E đỏ vì site đích chưa có trang mới** (CI test bản đã deploy): ca e2e của trang mới phải tự bỏ qua khi đích trả 404 (mẫu ở `tests/platform/auth/login.e2e.ts`), không bỏ qua cả job. Test chập chờn thì cô lập test (chờ đúng việc test khởi động), không retry.
7. Không merge khi job nào của GitHub Actions chưa xanh. Xanh thì merge bằng merge commit: `gh pr merge <số> --merge --delete-branch` (không `--squash`, không `--admin`). Check Vercel Preview không chặn merge nhưng phải được báo trong báo cáo (đỏ thì nêu lý do).
8. Sau merge: `git switch main && git pull --ff-only`, xóa nhánh cục bộ, chờ CI trên `main` (`gh run watch`) và đọc trạng thái Vercel Production (`gh api repos/<owner>/<repo>/commits/<sha>/status`). CI hoặc Production đỏ trên `main` thì sửa tiếp bằng một nhánh mới, đây là việc ưu tiên số một.
9. Báo cáo bằng tiếng Việt: nhánh, PR, cổng đã chạy, CI, Vercel, việc còn lại, kết thúc bằng mục **"Vì sao"** ngắn.

`/deploy` là sự cho phép để commit, push, mở PR và merge khi mọi job xanh. Dừng lại hỏi khi: cổng đỏ không sửa được, xung đột khi merge `main` vào nhánh, CI đỏ sau 3 vòng, hoặc có việc không nằm trong luồng này (đẩy `main`, xóa nhánh người khác, `--admin`, `--force`, bật `E2E_ALLOW_WRITES`). Không bao giờ in token hay đọc `.env.*.local`.
