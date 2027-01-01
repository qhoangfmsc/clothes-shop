# Auth (đăng nhập, phiên, phân quyền)

> **Nhóm:** Platform · **Cập nhật:** 2027-01-01
> **Code:** `src/contexts/auth-context.tsx` · `src/lib/auth-api.ts` · `src/lib/session.ts` · `src/lib/two-factor.ts` · `src/hooks/use-now.ts` · `src/lib/admin-events.ts` · `src/lib/permissions.ts` · `src/hooks/use-api-auth.ts` · `src/hooks/use-auth-action.ts` · `src/app/[locale]/(auth)/login/` · `src/app/[locale]/(auth)/app-login/` · `src/app/[locale]/unauthorized/` · các component `RoleGuard`, `SignOutButton`, `LoginPromptModal`, `UnauthenticatedState`, `SystemPasswordPrompt`, `AdminPasswordGate` trong `src/app/[locale]/_components/`

## 1. Tóm tắt module

Module chịu trách nhiệm cho toàn bộ vòng đời danh tính của người dùng: đăng nhập bằng Google, giữ phiên bằng access/refresh token trong `localStorage`, tự refresh khi hết hạn, và kiểm soát quyền (role + permission) ở phía giao diện. Ngoài ra có thêm một lớp "mật khẩu hệ thống" chặn khu vực admin (speed bump phía FE).

Backend là nguồn sự thật của phiên và quyền. FE chỉ giữ token, hỏi `/api/auth/me` để biết user là ai, và ẩn/hiện UI theo quyền nhận về.

## 2. Phục vụ gì / việc cần làm

- Cho khách đăng nhập bằng tài khoản Google (không có đăng ký bằng email/mật khẩu).
- Giữ người dùng đăng nhập qua các lần tải trang; tự gia hạn token khi BE trả 401.
- Chặn các trang riêng tư (`/cart`, `/checkout`, `/account`, `/orders`, `/wishlist`) với khách chưa đăng nhập.
- Chặn các hành động cần đăng nhập ở trang công khai (thêm vào giỏ, thêm wishlist) bằng popup đăng nhập, rồi chạy tiếp hành động sau khi đăng nhập xong.
- Chặn khu vực `/admin` theo role/permission, cộng thêm mật khẩu hệ thống có TTL 15 phút.
- Cho admin đăng nhập 2 bước: sau Google phải nhập mã 6 số gửi qua email (xem 4.12).
- Cho app admin (Electron, repo riêng) đăng nhập bằng trình duyệt: trang `/app-login` đưa refresh token về `http://127.0.0.1:<port>/callback` (xem 4.11).

## 3. Submodule & chức năng hiện có

| Submodule | Chức năng | File chính |
|---|---|---|
| Phiên đăng nhập | `AuthProvider` + `useAuth()`: `user`, `isLoading`, `isAuthenticated`, `login`, `logout`, `refresh` | `src/contexts/auth-context.tsx` |
| Nút đăng xuất | `SignOutButton` (`variant` `profile` | `drawer`): hỏi xác nhận (`useConfirm`, `danger`) rồi `logout()`, sau đó gọi `onSignedOut`; hủy thì không làm gì. Dùng ở `ProfileHeader` của trang Account và ở burger menu | `_components/SignOutButton.tsx` |
| Trang đăng nhập | Trang `/login` (Google + checkbox đồng ý điều khoản) | `(auth)/login/LoginContent.tsx`, `_components/GoogleSignInButton.tsx` |
| Đăng nhập 2 bước (admin) | Màn nhập mã 6 số gửi qua email: đếm ngược, gửi lại, tải lại vẫn giữ; quy tắc thuần và gọi API | `(auth)/login/_components/TwoFactorStep.tsx`, `src/lib/two-factor.ts` |
| Đăng nhập cho app admin | Trang `/app-login?port=&state=`: Google (và mã 6 số), claim `state` ở BE rồi chuyển trình duyệt về `http://127.0.0.1:<port>/callback#refreshToken=…&state=…` | `(auth)/app-login/AppLoginContent.tsx`, `_common/callback.ts`, `_common/claim.ts`, `page.tsx` |
| Popup đăng nhập | Modal có thể đóng, mở bằng `useLoginPrompt()` hoặc `requireAuth()`; chạy callback sau khi đăng nhập | `_components/LoginPromptModal.tsx`, `src/hooks/use-auth-action.ts` |
| Chặn trang riêng tư | Modal không thể đóng, hiện trên trang private khi chưa đăng nhập | `_components/UnauthenticatedState.tsx` |
| Phiên | Lưu/đọc/xóa token, refresh có dedupe, hết phiên, vòng 401 → refresh → thử lại (`requestWithSession`) | `src/lib/session.ts` |
| HTTP client có token | `authApi` (cho thunk/SWR), `useApiAuth().apiFetch` (hook), `apiFetchStandalone` (thunk, có refresh như hai client kia) | `src/lib/auth-api.ts`, `src/hooks/use-api-auth.ts` |
| Permission | Hằng số role/permission, helper kiểm tra | `src/lib/permissions.ts` |
| Guard UI | `RoleGuard` (ẩn/hiện theo role/permission), `AdminGuard` (cả khu admin) | `_components/RoleGuard.tsx` |
| Mật khẩu hệ thống | Prompt nhập mật khẩu (Promise<boolean>), cổng vào admin, TTL 15 phút | `_components/SystemPasswordPrompt.tsx`, `AdminPasswordGate.tsx`, `src/lib/system-password*.ts` |
| Trang không có quyền | `/unauthorized` hiển thị role hiện tại và nút quay lại/đăng nhập | `unauthorized/UnauthorizedContent.tsx` |

## 4. Chi tiết

### 4.1 Đăng nhập Google

- `GoogleOAuthProvider` được bọc trong `Providers` (`clientId` = `NEXT_PUBLIC_GOOGLE_CLIENT_ID`).
- `GoogleSignInButton` dùng `useGoogleLogin({ flow: "auth-code" })`. Mã `code` Google trả về được gửi sang BE bằng `login(code)` → `POST /api/auth/google` với body `{ idToken: <code> }` (tên field là `idToken` nhưng giá trị là authorization code; BE tự đổi).
- Nút Google **bị khóa cho tới khi tick checkbox** đồng ý Điều khoản + Chính sách bảo mật (link mở tab mới `/terms`, `/privacy`). Checkbox không được nhớ: mỗi lần đăng nhập phải tick lại. Riêng `/app-login` (4.11) truyền `requireConsent={false}` (không checkbox, nút sẵn sàng ngay), `selectAccount` (luôn hiện bảng chọn tài khoản, không `login_hint`) và `onSignedIn` (nhận user vừa đăng nhập); cả ba mặc định giữ hành vi cũ. `login()` của `AuthProvider` trả về user vừa đăng nhập.
- **Nhớ tài khoản gần nhất:** sau khi đăng nhập thành công, `login()` ghi email vào `localStorage` khóa `clothes_shop_last_google_email`; khóa này **không bị xóa khi `logout()`** hay khi phiên hết hạn. `GoogleSignInButton` đọc nó một lần ở lần render đầu (`readLastGoogleEmail()` — thư viện chỉ truyền tùy chọn cho Google lúc tạo client) và truyền làm `hint` (`login_hint`) cho `useGoogleLogin`, nên popup Google chọn sẵn tài khoản đó thay vì hiện danh sách tài khoản. Chưa có lịch sử (hoặc storage bị chặn) thì không có `hint`, Google hiện như mặc định.
- Thành công: `login(code)` trả `{ status: "signedIn", user }` sau khi lưu `accessToken` + `refreshToken` vào `localStorage` và `setUser(data.user)`. Với admin BE không trả token mà trả một thử thách mã email, `login` trả `{ status: "mfa", challenge }` và chưa lưu gì (xem 4.12). Điều hướng sau đăng nhập chỉ xảy ra khi `GoogleSignInButton` nhận `redirectAfterLogin` (chỉ trang `/login` truyền): `router.push(readLastPage() ?? "/")`. Popup đăng nhập và modal chặn trang private không truyền, nên người dùng ở nguyên trang đang xem. Lỗi: hiển thị qua `useErrorMessage()` (fallback `auth.login.google.failed`); đóng popup Google → `auth.login.google.cancelled`.
- Trang `/login` có `robots: noindex`.

### 4.2 Lưu trữ token & khởi tạo phiên

- Khóa `localStorage`: `clothes_shop_access_token`, `clothes_shop_refresh_token` (hai khóa này do `src/lib/session.ts` sở hữu, mọi nơi khác đi qua các hàm của nó), `clothes_shop_last_google_email` (chỉ là gợi ý cho popup Google, xem 4.1) và `clothes_shop_last_page`.
- **Trang cuối cùng:** `LastPageTracker` (render bên trong `AuthProvider`, không ảnh hưởng consumer của `useAuth()`) ghi `pathname + window.location.search` (không có tiền tố ngôn ngữ, lấy từ `usePathname` của `@/src/i18n/navigation`) vào `clothes_shop_last_page` mỗi khi `pathname` đổi; thay đổi chỉ ở query không được ghi lại. `/login`, `/unauthorized` và `/app-login` (cùng đường dẫn con) không bao giờ được ghi; `readLastPage()` chỉ trả đường dẫn bắt đầu bằng một dấu `/` (không phải `//`) và không thuộc hai trang đó. Khóa này không bị xóa khi `logout()`, khi phiên hết hạn hay sau khi đăng nhập, nên dù đăng xuất tay (kể cả `handleLogout` của admin → `/login`), hết phiên hay bấm link "Đăng nhập", đăng nhập lại ở `/login` sẽ quay về đúng trang đó. Chưa có trang nào được ghi (hoặc storage bị chặn) thì về `/`.
- Khi mount, `AuthProvider`: nếu có access token → `GET /api/auth/me` (`data.user`). Thất bại → thử `POST /api/auth/refresh` với refresh token (nhận `accessToken` + `user`). Vẫn thất bại → xóa cả hai token. Trong lúc đó `isLoading = true`.
- `logout()` lấy access và refresh token, xóa token + `user` ngay (không xóa email gần nhất), rồi gọi `revokeSessionOnServer(access, refresh)` không chờ kết quả. Admin layout gọi `logout()` rồi `router.replace("/login")`.
- Refresh thất bại giữa phiên (ở `authApi` hoặc `useApiAuth`, tức trong `requestWithSession`, kể cả khi không còn refresh token): `expireSession()` xóa token và phát `window` event `auth:session-expired` (`SESSION_EXPIRED_EVENT`); `AuthProvider` lắng nghe và `setUser(null)`, nên UI quay về trạng thái chưa đăng nhập. `apiFetchStandalone` không refresh nên không phát event này.
- Token do BE cấp có claim `type` (access/refresh). FE gửi access token ở header `Authorization` và chỉ gửi refresh token tới `/api/auth/refresh`; dùng lẫn loại sẽ nhận 401. Token cũ (không có `type`) bị từ chối cả hai loại, nên phiên cũ rơi vào nhánh refresh thất bại → xóa token → chưa đăng nhập.
- `AuthUser`: `id, email, name, image, provider, providerId, role, status, permissions?: string[], createdAt, updatedAt`.

### 4.3 Phiên và ba cách gọi API có token

`src/lib/session.ts` là nơi duy nhất sở hữu phiên (TypeScript thuần: không React, không `"use client"`), nên gọi được từ thunk, hook và test:

| Thành phần | Việc |
|---|---|
| `getAccessToken`, `getRefreshToken`, `saveAccessToken`, `saveTokens`, `clearTokens` | Đọc/ghi/xóa hai token trong `localStorage`; đọc trả `null` khi không có `window` (server) |
| `refreshAccessToken()` | `POST /api/auth/refresh` body `{ refreshToken }`. Không có refresh token → `null` (không xóa gì). BE từ chối (`!res.ok`) hoặc lỗi mạng → xóa cả hai token, trả `null`. Thành công → lưu access token mới, trả token đó. Các lần gọi chồng nhau dùng chung một request (promise ở mức module), cho mọi client và mọi instance hook. BE chỉ trả access token mới và không xoay vòng refresh token (access sống 1 ngày, refresh 30 ngày), nên lần refresh thừa không đăng xuất ai; dùng chung chỉ để bớt request |
| `requestWithSession(send, { authenticated })` | Gọi `send(token)` với access token đang lưu. Gặp 401 và `authenticated` (mặc định `true`) → refresh một lần rồi gọi lại `send` đúng một lần với token mới; không refresh được, hoặc thử lại vẫn 401 → `expireSession()` rồi ném `ApiError("", 401)` (refresh bị BE từ chối bằng 401 / 2202, tức token admin cũ thiếu claim 2FA, cũng rơi vào đây). `authenticated: false` thì `send(null)` và không bao giờ refresh. Phản hồi khác trả nguyên cho client tự đọc |
| `revokeSessionOnServer(access, refresh)` | `POST /api/auth/logout` bằng `Bearer <access>` (BE thu hồi mọi token của user, mọi thiết bị; trả 200 `{ success: true }`), `keepalive: true` để sống sót khi trang chuyển đi. Gặp 401 và có refresh token → `POST /api/auth/refresh` với refresh token đã giữ rồi gọi lại đúng một lần. Không đọc hay ghi `localStorage`, không phát `auth:session-expired`; mọi lỗi (mất mạng, BE từ chối, không có token) bị nuốt |
| `expireSession()`, `SESSION_EXPIRED_EVENT` | Xóa token và phát event `auth:session-expired` trên `window` |

| Client | Dùng ở | Refresh 401 | Ghi chú |
|---|---|---|---|
| `authApi` (`get/post/put/patch/delete`) | Redux thunk admin, SWR admin, `useAdminAnalytics` | Có, qua `requestWithSession` | JSON; không map URL media; trả `res.json()` nguyên |
| `useApiAuth().apiFetch(path, { method, body, headers, public, raw })` | Account, Checkout, Orders, Order detail, đánh giá của khách | Có, qua `requestWithSession`; `public: true` bỏ qua header Authorization và không refresh; `body` là `FormData` thì gửi nguyên (không `Content-Type`, không `JSON.stringify`) | Kết quả đi qua `mapMediaUrls`, trừ khi `raw: true` (giữ URL gốc của BE, cho form gửi lại URL như ảnh đánh giá). Hàm `apiFetch` giữ nguyên danh tính giữa các lần render |
| `apiFetchStandalone` | Thunk của giỏ hàng và wishlist | Có, qua `requestWithSession` | Luôn gửi JSON (bỏ qua `public`, `raw` và `FormData`); refresh thất bại thì xóa token và phát event hết phiên; kết quả đi qua `mapMediaUrls` |

`authApi` còn phát `notifyAdminMutation()` (`src/lib/admin-events.ts`, pub/sub tối giản: `onAdminMutation(listener)` trả hàm hủy) sau mỗi request ghi (`POST`/`PUT`/`PATCH`/`DELETE`) thành công tới đường dẫn `/api/admin/…`; nơi nào phụ thuộc dữ liệu đó (hiện là badge "việc cần xử lý" của [admin-shell](../admin/admin-shell.md)) đăng ký để tự làm mới.

Cả ba ném `ApiError(message, status, errorCode)` khi `!res.ok`, dựng bằng `toApiError(res)` (xem [data-layer](./data-layer.md)). `uploadMediaFile` (upload ảnh) tự dùng `fetch` với `getAccessToken()` của `session.ts` và **không** có refresh. `AuthProvider` tự gọi `/api/auth/me`, `/api/auth/refresh` và `/api/auth/google` (cần `user` trong phản hồi) nhưng đọc/ghi/xóa token qua các hàm của `session.ts`.

### 4.4 Phân quyền

- `ROLES`: `admin`, `user`.
- 28 permission dạng chuỗi, mỗi cái có mã số khớp BE: `PRODUCT_CREATE/UPDATE/DELETE` (6000–6002) và `PRODUCT_VIEW` (6003), `CATEGORY_*` (7000–7002) và `CATEGORY_VIEW` (7003), `COLLECTION_*` (8000–8002) và `COLLECTION_VIEW` (8003), `ORDER_ADMIN_VIEW` (9000), `ORDER_ADMIN_UPDATE_STATUS` (9001), `USER_ADMIN_VIEW` (10000), `USER_ADMIN_UPDATE` (10001), `SITE_CONFIG_VIEW/UPSERT/DELETE` (11000–11002), `PAYMENT_ADMIN_VIEW` (14000), `PAYMENT_ADMIN_CONFIRM` (14001), `PAYMENT_ADMIN_REFUND` (14002), `PAYMENT_ADMIN_CREATE_QR` (14003; role `admin` có đủ), `RETURN_ADMIN_VIEW` (16000), `RETURN_ADMIN_PROCESS` (16001), `REVIEW_ADMIN_VIEW` (18000), `REVIEW_ADMIN_MODERATE` (18001), `REVIEW_ADMIN_REPLY` (18002). Quyền của khách (`RETURN_CREATE` 15000, `RETURN_VIEW` 15001; `REVIEW_CREATE` 17000, `REVIEW_VIEW` 17001, `REVIEW_VOTE` 17002) do BE cấp mặc định và FE không kiểm tra, cũng không đưa vào `PERMISSIONS` vì `canAccessAdmin` quét toàn bộ `PERMISSIONS` và sẽ cho khách vào admin.
- `ROLE_PERMISSIONS`: `admin` có đủ 28; `user` không có quyền nào.
- `hasPermission(user, p)`: nếu `user.permissions` có phần tử thì **chỉ** xét danh sách đó (ghi đè role); ngược lại xét theo role.
- `canAccessAdmin(user)`: chỉ role `admin` (BE chặn role khác ở mọi route admin bằng 403 / 9001). Permission chỉ quyết định mục nào của khu admin hiện ra.
- Helper khác: `hasRole`, `hasAllPermissions`, `hasAnyPermission`, `getUserPermissions`, `permissionsToCodes`, `codesToPermissions`, `PERMISSION_LABELS`, `PERMISSION_GROUPS`, `getRoleLabel`.
- Hiện trạng: `PERMISSION_LABELS`, `PERMISSION_GROUPS`, `permissionsToCodes`, `codesToPermissions`, `getRoleLabel`, `getUserPermissions`, `hasRole` có định nghĩa nhưng chưa có nơi nào trong `src/` gọi tới. Nhãn trong các hằng này là tiếng Anh cứng, không đi qua i18n.
- Hiện trạng (được test khóa lại): `hasAllPermissions(user, [])` là `true` và `hasAnyPermission(user, [])` là `false`; FE không xét `status` của tài khoản nên admin bị khóa vẫn qua `canAccessAdmin` (BE từ chối các lệnh gọi); `permissions` là mảng rỗng thì quyền tính theo role; một tài khoản `user` có permission riêng vào được khu admin.
- `RoleGuard` props: `role`, `permission`, `permissions` (tất cả), `anyPermission` (một trong), `fallback` (mặc định ẩn), `loading`. Đang tải phiên → spinner (`admin.components.guards.checking`). Chưa đăng nhập → render `fallback`. Chú thích ví dụ trong file dùng chuỗi kiểu `"products:write"`, nhưng giá trị hợp lệ là các hằng trong `PERMISSIONS`.
- `AdminGuard`: đang tải phiên → spinner; chưa đăng nhập (kể cả phiên vừa hết, event `auth:session-expired`) → `router.replace("/login")` (trong lúc đó vẫn hiện spinner); đã đăng nhập mà `canAccessAdmin(user)` sai → `UnauthorizedBlock` (hoặc `fallback`).

### 4.5 Popup đăng nhập & hành động cần đăng nhập

- `LoginPromptProvider` (mount ở root layout) giữ state mở/đóng, `action` (`continue | addToBag | saveToWishlist`, chọn câu phụ đề `shared.feedback.loginPrompt.subtitle.<action>`), và callback đang chờ.
- Hai cách mở: `useLoginPrompt().openLoginPrompt(onSuccess, action)` hoặc `useAuthAction().requireAuth(fn, action)`. `requireAuth` chạy `fn` ngay nếu đã đăng nhập, ngược lại phát `CustomEvent("login-prompt:open")` trên `window` để provider mở popup.
- Khi `isAuthenticated` chuyển từ false → true lúc popup đang mở: đóng popup, chạy callback sau 100 ms. Đóng popup (Esc, backdrop, nút) sẽ hủy callback.
- Popup dùng `GoogleSignInButton` giống trang `/login`, khóa scroll `html/body`, render qua portal.
- `requireAuth` hiện được dùng ở `ProductCard` (thêm giỏ nhanh, wishlist) và `ProductDetailClient` (wishlist).

### 4.6 Chặn trang riêng tư

- `UnauthenticatedState` là modal portal **không thể đóng** (không nút X, backdrop không bấm được), khóa scroll, có nút đăng nhập Google và "Về trang chủ". Dùng ở Cart, Checkout, Account, Orders, Order detail, Wishlist khi `!isAuthenticated`.
- Layout `(private)` đặt `robots: noindex, nofollow`.

### 4.7 Khu admin: guard theo thứ tự

Thứ tự trong `AdminLayoutClient` (xem [admin-shell](../admin/admin-shell.md)): `AdminGuard` (chưa đăng nhập → `/login`; không phải admin → từ chối) → kiểm tra quyền theo route → `AdminPasswordGate`. Mục đích: người không đủ quyền không bao giờ bị hỏi mật khẩu hệ thống.

- Mật khẩu hệ thống là hằng cố định trong `src/lib/system-password.ts` (cùng một chuỗi cho mọi người, nằm trong source — chỉ là rào cản phụ, không phải ranh giới bảo mật).
- `isSystemUnlocked()` / `markSystemUnlocked()` lưu timestamp vào `sessionStorage` khóa `admin_system_unlocked_at`; hết hạn sau 15 phút.
- `AdminPasswordGate` kiểm tra lại mỗi lần đổi `pathname` trong `/admin`; chưa mở khóa → gọi `requestPassword()`; hủy → `router.replace("/")`.
- `useSystemPasswordPrompt()` trả về `() => Promise<boolean>`; dùng được ở chỗ khác (ví dụ nút "View" của Users). Nhập đúng sẽ gia hạn TTL cho cả cổng admin lẫn các prompt lẻ.

### 4.8 Trang `/unauthorized`

Hiển thị tiêu đề, câu khác nhau cho đã/chưa đăng nhập (`shared.errors.unauthorized.signedIn|signedOut`), role hiện tại (qua `useRoleLabel`), nút "Quay lại" (đã đăng nhập) hoặc "Đăng nhập" (chưa). `noindex`.

### 4.9 i18n & phụ thuộc

- Namespace: `auth.login.*` (gồm `auth.login.app.*` của trang `/app-login` và `auth.login.twoFactor.*` của màn nhập mã), `shared.errors.byCode` (mã 2203, 2220–2225, 2301), `shared.feedback.loginPrompt|unauthenticated|systemPassword`, `shared.errors.unauthorized`, `admin.components.guards`.
- Biến môi trường: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`.
- Endpoint BE: `POST /api/auth/google`, `POST /api/auth/2fa/verify`, `POST /api/auth/2fa/resend`, `POST /api/auth/refresh`, `GET /api/auth/me`.
- Route handler `/api/analytics` tự xác thực admin bằng cách gọi `GET /api/auth/me` với bearer token của request (xem [analytics](../admin/analytics.md)).

- **Đơn vị kích thước:** các số px trong doc này là giá trị ở gốc 16 px; trong code, chiều dài và cỡ chữ của module viết bằng `rem` (class `…-[…rem]`, token `--text-*` / `--space-*`, style inline `"…rem"`) nên lớn dần từ 1536 px tới 1920 px theo thang gốc `html` ([design-system](./design-system.md) 4.3).
- **Kích thước trong `<style>` của `UnauthenticatedState` và `LoginPromptModal`** (rộng, cao, padding) viết bằng `rem` để theo thang chữ gốc màn rộng ([design-system](./design-system.md) 4.3).

### 4.10 Thiết kế và test

Thiết kế và lý do của lớp phiên, ma trận test: [specs/platform/auth.md](../../specs/platform/auth.md). Test của module nằm ở `tests/platform/auth/` (Vitest + MSW, 354 ca): `auth-api.test.ts`, `use-api-auth.test.tsx`, `session.test.ts`, `session-dedupe.test.ts`, `auth-context.test.tsx` (phiên và API), `permissions.test.ts`, `role-guard.test.tsx` (quyền và guard theo bốn danh tính), `login-prompt.test.tsx` (`requireAuth` và popup), `system-password.test.tsx`, `sign-out-button.test.tsx`, `google-sign-in.test.tsx`, `access-screens.test.tsx` (màn chặn, `/unauthorized`, `/login`), `app-login-params.test.ts` (hàm thuần của `/app-login`), `app-login.test.tsx` (trang `/app-login` theo bốn danh tính), `two-factor.test.ts` (quy tắc thuần của đăng nhập 2 bước), `two-factor-step.test.tsx` (màn nhập mã), `use-now.test.ts` (đồng hồ đếm ngược); `login.e2e.ts` ở đây và `private-pages.e2e.ts`, `signed-in.auth.e2e.ts` ở `tests/e2e/` (Playwright, API thật, chỉ đọc). `tests/platform/auth/mutants.json` liệt kê 77 đột biến (quyền, guard, `requireAuth`, popup, mật khẩu hệ thống, đăng xuất, nút Google, cổng admin, phiên, trang `/app-login`, đăng nhập 2 bước); `yarn test:mutants platform/auth` bắt cả 77.

### 4.11 Trang `/app-login` (đăng nhập cho app admin)

Route `/[locale]/app-login?port=<số>&state=<chuỗi>` (`vi` và `en`; `robots: noindex`, `referrer: no-referrer`). App admin (Electron, repo riêng) mở trang này trong trình duyệt; trang cho người dùng đăng nhập Google (luôn hiện bảng chọn tài khoản) rồi đưa **refresh token** vừa được cấp về một cổng cục bộ do app nghe, theo hợp đồng ở [specs/platform/auth.md](../../specs/platform/auth.md) mục 3.

- **Tham số** (`_common/callback.ts`, `parseAppLoginParams`): mỗi tham số xuất hiện đúng một lần; `port` là số nguyên 1024–65535 chỉ gồm chữ số ASCII, không số 0 đứng đầu; `state` khớp `^[A-Za-z0-9_-]{16,128}$`. Sai một điều kiện (hoặc thiếu) thì trang hiện khối lỗi (`auth.login.app.invalid.*`) và không có nút nào.
- **`AppLoginContent`** (`useSearchParams()`; `page.tsx` bọc trong `Suspense`; **không** dùng `useAuth()` nên không đọc phiên web có sẵn): tham số sai → khối lỗi, không nút nào; ngược lại luôn chỉ có `GoogleSignInButton` (`requireConsent={false}`, `selectAccount`, `onSignedIn`) — dù trình duyệt đang có phiên web, trang vẫn không tự chuyển gì. Bấm nút mở Google với **bảng chọn tài khoản** (`select_account`, không `login_hint`); BE cấp phiên xong thì `onSignedIn(user)` chạy: `user` không `canAccessAdmin` → thông báo `auth.login.app.denied` (`role="alert"`), không chuyển, nút Google còn để chọn tài khoản khác; không còn refresh token → thông báo `failed`; còn lại → chữ "Đang quay về ứng dụng..." và chuyển hướng.
- **Chuyển hướng** (`buildAppLoginCallback`): `window.location.replace("http://127.0.0.1:<port>/callback#refreshToken=<giá trị>&state=<state>")`. Giao thức, host và đường dẫn là hằng trong code; phần fragment dựng bằng `URLSearchParams`, nên token chứa `+ / = & # %` hay khoảng trắng vẫn nằm trọn trong `refreshToken`. Token đọc bằng `getRefreshToken()` ngay sau khi đăng nhập xong, không giữ trong state React. Đăng nhập ở trang này lưu phiên vào trình duyệt như `/login` (đổi phiên web sang tài khoản vừa chọn).
- **Claim** (`_common/claim.ts`, `claimAppLogin`): trước khi chuyển, `POST /api/auth/app-login/claim` `{ state }` bằng phiên vừa cấp (qua `requestWithSession`, không qua `authApi` vì BE trả `204` không body). Thành công mới chuyển hướng; `2230` → màn `auth.login.app.expired.*` không nút; lỗi khác → `failed`, còn nút Google.
- Trang không gọi `console.*`; admin phải nhập mã 6 số (4.12) trước khi `onSignedIn` chạy, nên token chỉ được chuyển sau bước đó; kiểm `canAccessAdmin` (chỉ role `admin`) để không phát token cho tài khoản vô ích (app kiểm lại, BE kiểm từng API); và `/app-login` không bao giờ được ghi làm "trang cuối cùng" (4.2).
- **Giao diện:** tối giản, cùng bảng màu với `/login` của khách (app chỉ có một màu chủ đạo, của phía client) và không hiện danh tính (không email, không tên, không đoạn giải thích): nền gradient `--color-rose-milk` → `--bg-primary` → `--color-lavender-cream` → `--color-vanilla`, một thẻ mờ giữa màn hình (`min-h-dvh`, rộng tối đa 25 rem, `p-6` từ phone, `sm:p-10`) có tên thương hiệu, nhãn ADMIN nhỏ chữ hoa dãn chữ (cả hai nằm trong `<h1>`, không có dòng tiêu đề "Đăng nhập" riêng) và một thao tác (nút Google). Toàn bộ bằng class Tailwind và đơn vị `rem`; không có thành phần chỉ hoạt động khi rê chuột.
- **i18n:** `auth.login.app` trong `src/messages/{vi,en}/auth/login.json` (`meta`, `badge`, `handing`, `denied`, `failed`, `invalid`).

### 4.12 Đăng nhập 2 bước cho admin

BE (spec auth/0005): `POST /api/auth/google` với tài khoản admin trả `{ mfaRequired: true, challengeId, email (đã che), expiresAt, resendsLeft }` và **không** có token; khách vẫn nhận `{ accessToken, refreshToken, user }` như cũ. Bước nhập mã nằm **trong `GoogleSignInButton`** nên trang `/login`, popup đăng nhập, modal chặn trang riêng và `/app-login` đều có nó mà không phải sửa riêng.

- **`login` và `verifyTwoFactor`** (`auth-context.tsx`): `login(code)` trả `LoginResult` (`signedIn` kèm `user`, hoặc `mfa` kèm `challenge`); `verifyTwoFactor(challengeId, code)` gọi `POST /api/auth/2fa/verify` với `code` là chuỗi (giữ số 0 đầu), lưu phiên như `login` (cùng hàm `startSession`: token, email gợi ý, `user`) và trả `AuthUser`. Lỗi của cả hai là `ApiError(message, status, errorCode)` qua `toApiError`.
- **`GoogleSignInButton`**: khi `login` trả `mfa` thì ghi thử thách vào `sessionStorage` (`clothes_shop_mfa_challenge`), hiện `TwoFactorStep` thay cho nút; lúc mount đọc lại thử thách (`readPending`) nên tải lại trang không mất màn nhập mã. Sau khi mã đúng mới gọi `onSignedIn(user)` và (ở `/login`) chuyển trang. Lỗi trước khi có mã: 429 không mã báo `auth.login.google.rateLimited`, còn lại qua `useErrorMessage` (2203, 2225, 2301 có chữ dịch ở `shared.errors.byCode`).
- **`TwoFactorStep`**: email đã che, đếm ngược `expiresAt` (`mm:ss`; về 0 thì hiện "đã hết hạn" và khóa nút xác nhận), ô nhập chỉ nhận chữ số (tối đa 6, `inputMode="numeric"`, `autoComplete="one-time-code"`, không `maxLength` để dán "012 345" vẫn được làm sạch), nút xác nhận chỉ mở khi đủ 6 số, nút gửi lại khóa 60 s sau mỗi lần gửi (tính từ lúc đăng nhập Google, và từ lúc gửi lại) và **ẩn** khi `resendsLeft = 0`, nút quay lại đăng nhập. Thời gian là các mốc tuyệt đối; `useNow` (`src/hooks/use-now.ts`) trả `[now, sync]`, cập nhật `now` vào mỗi giây tròn bằng chuỗi `setTimeout` nhắm tới giây kế tiếp (không trôi) và `sync()` cập nhật ngay, nên tab ngủ hay tải lại vẫn đúng. Sau mỗi lần gọi xong, ô nhập lấy lại focus.
- **Mã lỗi → hành động** (`twoFactorStep` trong `src/lib/two-factor.ts`): 2220 nhập lại (xóa ô) · 2221 mời gửi lại nếu ở bước xác nhận và đã quá `expiresAt`, còn lại về đăng nhập · 2222, 2223, 2203 về đăng nhập kèm lý do · 2224 đếm ngược 60 s · 2225, 2301 và 429 không mã báo thử lại sau · lỗi khác ở lại với câu mặc định (`auth.login.twoFactor.failed`).
- **Thử thách được giữ** (`src/lib/two-factor.ts`): `{ challengeId, email, expiresAt, resendsLeft, createdAt, resendAvailableAt }` ở `sessionStorage` của tab; `readPending` bỏ (và xóa) khi quá 15 phút kể từ `createdAt`, khi không phải JSON, thiếu trường hay sai kiểu, hoặc khi storage bị chặn. Xác nhận xong, bấm quay lại hoặc về đăng nhập thì xóa.
- **Khu quản trị:** `canAccessAdmin` chỉ nhận role `admin`; `AdminGuard` chuyển `/login` khi hết phiên (4.4); `requestWithSession` coi 401 sau khi đã refresh và refresh 401 / 2202 là hết phiên (4.3).
- **i18n:** `auth.login.twoFactor` (`title`, `instruction`, `codeLabel`, `submit`, `verifying`, `expiresIn`, `expired`, `resend`, `resendIn`, `resending`, `resendsLeft`, `resent`, `back`, `rateLimited`, `failed`), `auth.login.google.rateLimited` và các mã trong `shared.errors.byCode` ở cả `vi` và `en`.
- **Giao diện:** khối giữa cột 20 rem của thẻ đăng nhập; ô nhập và nút cao từ 3 rem, nút phụ cao tối thiểu 2,75 rem (44 px) cho cảm ứng; cỡ chữ ô nhập 1,5 rem nên iOS không phóng to trang; không có thành phần chỉ hoạt động khi rê chuột.
