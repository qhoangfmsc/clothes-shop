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

1. Phải đang ở nhánh chức năng (không phải `main`) và cây làm việc sạch; còn thay đổi hợp lệ thì commit trước.
2. Chạy **đúng những gì CI chạy**, theo thứ tự, dừng ở lỗi đầu tiên và sửa gốc rễ (không bỏ qua, không thêm `retry`):
   `yarn i18n:check` · `yarn conventions:check` · `yarn docs:check` · `yarn quality:check` · `yarn docs:check --changed --base=origin/main` · `yarn quality:check --changed --base=origin/main` · `yarn typecheck` · `yarn lint` · `CI=1 yarn test:coverage` (nền, mất vài phút; không dùng `--retry`).
3. `git fetch origin`; nếu `main` đã đi xa hơn thì rebase hoặc merge `main` vào nhánh, chạy lại cổng bị ảnh hưởng.
4. `git push -u origin <nhánh>` (không bao giờ `--force`).
5. Mở PR vào `main`: có `gh` thì dùng `gh pr create`; không có thì đưa đường dẫn `https://github.com/qhoangfmsc/clothes-shop/compare/main...<nhánh>?expand=1` kèm tiêu đề và mô tả đã soạn sẵn (tóm tắt thay đổi, cổng đã chạy, kết quả).
6. Chờ CI của PR: lấy kết quả từ `https://api.github.com/repos/qhoangfmsc/clothes-shop/actions/runs?head_sha=<sha>` (repo công khai, không cần token). Đỏ thì đọc annotation của job, sửa, push lại; không merge khi đỏ.
7. CI xanh thì merge PR bằng merge commit (như PR #1): `gh pr merge --merge` nếu có `gh`; không có thì nhờ bạn bấm Merge và đợi bạn báo. Không bao giờ push thẳng vào `main`.
8. Sau merge: `git switch main && git pull --ff-only`, kiểm tra lần chạy CI trên `main` và trạng thái commit (`.../commits/<sha>/status`, Vercel báo ở đây); xóa nhánh cục bộ (`git branch -d`) và nhánh trên remote.
9. Báo cáo bằng tiếng Việt: nhánh, PR, cổng đã chạy, CI, Vercel, việc còn lại, kết thúc bằng mục **"Vì sao"** ngắn.

`/deploy` là sự cho phép để push nhánh, mở PR và merge khi mọi cổng xanh. Dừng lại hỏi khi: cổng đỏ không sửa được, xung đột khi rebase, CI đỏ sau hai lần sửa, hoặc có việc không nằm trong luồng này (đẩy `main`, xóa nhánh người khác, bật `E2E_ALLOW_WRITES`). Không bao giờ in token hay đọc `.env.*.local`.
