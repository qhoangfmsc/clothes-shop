# Auth (phiên đăng nhập) — Tech spec

> **Nhóm:** Platform · **Cập nhật:** 2027-01-01 · **Trạng thái:** Implemented
> **Doc:** [platform/auth](../../docs/platform/auth.md) · **Test:** `tests/platform/auth/`

## 1. Bối cảnh & mục tiêu

**Vấn đề.** Việc "giữ phiên" (lưu token, làm mới token khi 401, hết phiên) đang được viết lại ở nhiều nơi:

| Nơi | Lặp lại gì |
|---|---|
| `src/lib/auth-api.ts` | `getToken`, `setToken`, `clearTokens`, `doRefresh`, `refreshOnce` (dedupe toàn cục), vòng 401 → refresh → thử lại |
| `src/hooks/use-api-auth.ts` | Bản sao y hệt các hàm trên, dedupe riêng theo từng instance hook, vòng 401 → refresh → thử lại thứ hai |
| `src/contexts/auth-context.tsx` | Hằng khóa token và `localStorage.get/set/removeItem` rải rác (9 chỗ) |
| `use-api-auth.ts` / `auth-api.ts` | Cùng một đoạn "đọc body lỗi → `new ApiError(...)`" (xem spec [data-layer](./data-layer.md)) |

Hậu quả: sửa lỗi refresh ở một nơi dễ quên nơi kia; hai bản dedupe có phạm vi khác nhau (toàn cục và theo instance) nên hai request đồng thời đi qua hai client khác nhau vẫn gọi refresh nhiều lần cho cùng một lần hết hạn. BE không xoay vòng refresh token (`auth.service.ts` của BE chỉ trả access token mới, refresh sống 30 ngày, access 1 ngày), nên các lần thừa không làm người dùng bị đăng xuất; hậu quả chỉ là request thừa và nhiều lần ghi cùng một token.

**Mục tiêu.**
1. Một nơi duy nhất sở hữu "phiên": lưu/đọc/xóa token, làm mới có dedupe, báo hết phiên.
2. `authApi`, `useApiAuth().apiFetch`, `apiFetchStandalone` và `AuthProvider` đều dùng nơi đó; không còn hằng khóa token hay `doRefresh` trùng.
3. **Không đổi hành vi nhìn thấy được** (trừ dedupe trở thành toàn cục, xem mục 7). Mọi hành vi hiện tại được khóa bằng test trước khi refactor.

## 2. Phạm vi

| Làm | Không làm (và vì sao) |
|---|---|
| Tạo `src/lib/session.ts` (token store + refresh có dedupe + `expireSession` + `requestWithSession`) | (Đã làm sau đó, xem lịch sử 2026-10-22) `apiFetchStandalone` cũng refresh khi 401 |
| `authApi`, `useApiAuth`, `apiFetchStandalone` dùng `session.ts` | Đổi nơi lưu token sang cookie `httpOnly` (đổi mô hình bảo mật, cần BE) |
| `AuthProvider` dùng hàm token của `session.ts` | Gộp `fetchMe` / `tryRefresh` / `login` của `AuthProvider` vào `session.ts`: chúng cần `user` trong phản hồi và có quy tắc xóa token khác, thuộc trách nhiệm "trạng thái danh tính" |
| `use-media-upload.ts` lấy token từ `session.ts` | Thêm refresh cho upload (hiện không có, giữ nguyên) |
| Phủ test cả phần còn lại của module theo ma trận (guard, quyền, popup đăng nhập, mật khẩu hệ thống, đăng xuất, nút Google, màn chặn) | Đổi hành vi của các phần đó: chỉ khóa hành vi hiện tại bằng test. Các quan sát dưới mục 3 là *sự thật hiện tại*, không phải quyết định mới |
| (2026-12-22) Trang `/app-login`: cho app admin (Electron, repo riêng) đăng nhập bằng trình duyệt rồi nhận refresh token qua `http://127.0.0.1:<port>/callback` | Mã trao đổi/PKCE thay cho refresh token. `state` một lần do BE phát đã làm sau đó (2027-01-01, BE spec auth/0007). Kiểm quyền admin ở trang này (app tự kiểm `canAccessAdmin`, BE kiểm từng API) |
| (2027-01-01) Đăng nhập 2 bước cho admin (BE spec auth/0005): màn nhập mã 6 số (đếm ngược, gửi lại), khu quản trị chỉ cho `role === "admin"`, 401 sau refresh và refresh 2202 là hết phiên và về `/login` | 2FA cho khách, TOTP/passkey, màn xem nhật ký (BE chưa có API) |

## 3. Hợp đồng

Hành vi bất biến (mỗi dòng có test ở mục 6):

- **Token**: access ở `localStorage["clothes_shop_access_token"]`, refresh ở `["clothes_shop_refresh_token"]`. Phía server (không có `window`) đọc trả `null`.
- **Đăng xuất thu hồi token ở BE**: `logout()` xóa token và `user` ngay (không chờ mạng), rồi gọi `revokeSessionOnServer(access, refresh)` với hai token lấy *trước khi xóa*: `POST {API}/api/auth/logout` bằng `Bearer <access>` (BE tăng `tokenVersion`, đăng xuất mọi thiết bị, trả 200 `{ success: true }`). Access token đã hết hạn (401) và có refresh token thì làm mới bằng refresh token đó rồi gọi lại đúng một lần. Mọi lỗi (mất mạng, BE từ chối, không có token) đều bị nuốt: phía FE đã đăng xuất. Không phát `auth:session-expired` và không đụng `localStorage`.
- **Gắn token**: request có phiên gửi `Authorization: Bearer <access>` khi có access token; không có thì không gửi header đó. `public: true` (chỉ `apiFetch`) không bao giờ gửi.
- **401 → refresh → thử lại một lần**: chỉ khi request có phiên. Refresh = `POST {API}/api/auth/refresh` body `{ refreshToken }`; thành công lưu `accessToken` mới và thử lại đúng một lần với token đó; thử lại vẫn 401 thì hết phiên như khi refresh không được (xóa token, phát event, `ApiError("", 401)`).
- **Hết phiên**: refresh không thể (không có refresh token, `!res.ok`, lỗi mạng) → `clearTokens()` + phát `window` event `auth:session-expired` + ném `ApiError("", 401)`. `!res.ok` hay lỗi mạng khi refresh còn xóa token ngay trong lúc refresh.
- **Dedupe**: các lần refresh chồng nhau dùng chung một request; xong thì cho phép refresh mới.
- **`apiFetchStandalone`**: gắn token nếu có; 401 → refresh một lần rồi thử lại một lần (qua `requestWithSession`, như `authApi` và `apiFetch`); refresh thất bại thì xóa token và phát event hết phiên.
- **`authApi`**: `put/patch/delete/post` thành công tới đường dẫn bắt đầu `/api/admin/` gọi `notifyAdminMutation()`; `GET`, đường dẫn khác và request lỗi thì không.
- **Lỗi BE** → `ApiError(message || "", status, errorCode)`: thiếu `message` thì để rỗng để UI dùng chữ dịch.
- **Kết quả**: `authApi` trả `res.json()` nguyên; `apiFetch` và `apiFetchStandalone` trả qua `mapMediaUrls` (trừ `raw: true` ở `apiFetch`). `FormData` được gửi nguyên (không `Content-Type`).

**Trang `/[locale]/app-login?port=<số>&state=<chuỗi>` (đăng nhập cho app admin; cả `vi` và `en`, `noindex`, `referrer: no-referrer`):**

- **Màn hình tối giản, cùng bảng màu với `/login` của khách**: tên thương hiệu DOOVAN với nhãn ADMIN nhỏ bên dưới (chính là `<h1>`, không có dòng tiêu đề "Đăng nhập" riêng) và một thao tác (nút Google); nền gradient và thẻ mờ như `/login`. App chỉ có **một** màu chủ đạo (của phía client), không có màu riêng cho admin (không nền tối, không dấu ✦ hay nhãn vàng của sidebar admin). **Không** hiện email, tên hay bất kỳ thông tin tài khoản nào, và không có đoạn giải thích dài.
- **Tham số**: hợp lệ khi mỗi tham số xuất hiện đúng một lần; `port` chỉ gồm chữ số, là số nguyên từ 1024 đến 65535 (không dấu, không số 0 đứng đầu, không thập phân/hex); `state` khớp `^[A-Za-z0-9_-]{16,128}$` (bộ ký tự của base64url, không có ký tự nào làm vỡ fragment). Sai hoặc thiếu → khối lỗi, **không** có nút đăng nhập, **không** chuyển hướng (và không có đường nào đọc token để chuyển).
- **Luôn đi qua Google, mỗi lần**: dù trình duyệt đang có phiên web, trang **không** dùng phiên đó và không tự chuyển gì; trang chỉ có nút "Tiếp tục với Google" (`GoogleSignInButton` với `requireConsent={false}`, `selectAccount`, không `redirectAfterLogin`). Bấm nút mở cửa sổ Google **luôn hiện bảng chọn tài khoản** (`select_account`, không `login_hint`). Chỉ khi Google trả mã và BE cấp phiên xong thì mới xét chuyển hướng.
- **Quyền trước khi chuyển**: sau khi BE cấp phiên, tài khoản vừa chọn phải `canAccessAdmin` (role `admin` hoặc có ít nhất một permission). Không đủ → thông báo "không có quyền quản trị", **không** chuyển token đi đâu, nút Google còn nguyên để chọn tài khoản khác. (Đây là tối thiểu hóa, không phải cổng bảo mật: BE kiểm quyền từng API và app kiểm lại `canAccessAdmin`.)
- **Chuyển hướng**: `window.location.replace("http://127.0.0.1:<port>/callback#refreshToken=<giá trị>&state=<state>")`; giao thức, host (`127.0.0.1`) và đường dẫn (`/callback`) cố định trong code, **không** lấy từ query; phần fragment dựng bằng `URLSearchParams` nên `+ / = & # %` và khoảng trắng của token không làm vỡ cặp `refreshToken`/`state`. Refresh token đọc bằng `getRefreshToken()` ngay sau đăng nhập; không có thì báo lỗi và không chuyển. Việc app kiểm "đăng nhập thành công chưa" làm ở phía app, sau khi nhận callback.
- **Claim trước khi chuyển** (BE spec auth/0007): `state` do app xin ở BE (`POST /api/auth/app-login/state`). Sau khi có phiên admin, trang gọi `POST /api/auth/app-login/claim` `{ state }` và chỉ chuyển khi BE trả `204`. Mã `2230` (state không do BE phát, hết hạn hoặc đã dùng) → màn "Liên kết đã hết hạn", không nút. Lỗi khác → thông báo `failed`, giữ nút Google để thử lại.
- **Không ghi log**: trang không gọi `console.*`; refresh token không nằm trong state React, DOM hay URL của chính trang này.
- `/app-login` (kể cả có query) không bao giờ được ghi làm "trang cuối cùng" (như `/login` và `/unauthorized`).

**Hành vi của phần danh tính và quyền (khóa bằng test, không đổi):**

- `hasPermission`: nếu `user.permissions` có phần tử thì **chỉ** xét danh sách đó (ghi đè role); mảng rỗng hoặc vắng thì xét theo role (`admin` có đủ 28, `user` không có gì). Role lạ hoặc quyền lạ → `false`. FE **không** xét `status` của tài khoản (BE từ chối các lệnh gọi).
- `canAccessAdmin`: role `admin` hoặc có ít nhất một permission. Một tài khoản `user` được cấp permission riêng vào được khu admin (nhân viên).
- `hasAllPermissions(user, [])` là `true` (điều kiện rỗng thì thỏa), `hasAnyPermission(user, [])` là `false`.
- `RoleGuard`: đang tải phiên → `loading` (mặc định chữ "đang kiểm tra"); khách → `fallback`; mọi điều kiện đã cho (`role`, `permission`, `permissions`, `anyPermission`) phải cùng thỏa; không có điều kiện thì mọi người đã đăng nhập đều qua. `AdminGuard`: không `canAccessAdmin` → khối từ chối (hoặc `fallback`).
- `requireAuth(action, loginAction)`: đã đăng nhập → chạy ngay; khách → phát `login-prompt:open` với `{ onSuccess: action, action: loginAction }` (mặc định `continue`) và **không** chạy. Popup: chạy `action` sau 100 ms khi chuyển từ khách sang đã đăng nhập lúc popup đang mở; đóng popup (nút, X, Esc, nền) hủy `action`.
- Mật khẩu hệ thống: mở khóa lưu timestamp ở `sessionStorage["admin_system_unlocked_at"]`, hết hạn đúng 15 phút (mốc 15:00 đã khóa); giá trị hỏng → khóa; server → khóa. Sai mật khẩu → báo lỗi, xóa ô nhập, vẫn khóa; hủy hoặc bấm nền → `false`. Cổng admin kiểm lại mỗi lần đổi `pathname`; hủy → `router.replace("/")`.
- `SignOutButton`: hỏi xác nhận (`alertdialog`); xác nhận → `logout()` rồi `onSignedOut`; hủy → không làm gì.
- Nút Google: khóa tới khi tick điều khoản (trừ khi `requireConsent={false}`: không có checkbox, nút sẵn sàng ngay); nhận mã từ popup → `login(code)`; trên `/login` (`redirectAfterLogin`) chuyển tới trang cuối cùng hoặc `/`; lỗi hiện thông điệp của API (hoặc `auth.login.google.failed`); popup bị đóng → `auth.login.google.cancelled`.
- Màn chặn khách (`UnauthenticatedState`) không đóng được và khóa cuộn trang; `/unauthorized` hiện câu và nút khác nhau cho khách và người đã đăng nhập, kèm nhãn role.

API mới của `src/lib/session.ts`:

```ts
getAccessToken(): string | null
getRefreshToken(): string | null
saveAccessToken(token: string): void
saveTokens(access: string, refresh: string): void
clearTokens(): void
SESSION_EXPIRED_EVENT: "auth:session-expired"
expireSession(): void                      // clearTokens + dispatch event
refreshAccessToken(): Promise<string | null>   // dedupe toàn cục
requestWithSession(
  send: (token: string | null) => Promise<Response>,
  options?: { authenticated?: boolean },   // mặc định true
): Promise<Response>                         // đã xử lý 401 → refresh → thử lại / hết phiên
```

**Đăng nhập 2 bước cho admin** (`src/lib/two-factor.ts`, `_components/TwoFactorStep.tsx`; BE spec auth/0005). `POST /api/auth/google` trả như cũ với khách; với admin trả `{ mfaRequired: true, challengeId, email (đã che), expiresAt, resendsLeft }` và **không** có token. Rồi:

| Gọi | Vào | Ra |
|---|---|---|
| `POST /api/auth/2fa/verify` | `{ challengeId, code }`, `code` là chuỗi đúng 6 chữ số (giữ số 0 đầu) | `{ accessToken, refreshToken, user }`, lưu phiên như đăng nhập thường |
| `POST /api/auth/2fa/resend` | `{ challengeId }` | `{ expiresAt, resendsLeft }`; mã cũ mất hiệu lực, số lần sai không đặt lại |

Mã sống 5 phút, dùng một lần; gửi lại tối đa 3 lần, cách nhau ≥ 60 s, trong 15 phút kể từ lúc đăng nhập. Hành động theo mã lỗi (`twoFactorStep(error, { phase, expired })`):

| HTTP / mã | Khi nào | FE làm (`kind`) |
|---|---|---|
| 401 / 2220 | Sai mã | `retry`: báo lỗi, xóa ô nhập, ở lại |
| 401 / 2221 | Hết hạn hoặc phiên không còn | verify và đã quá `expiresAt`: `resend` (mời gửi lại, ở lại). Còn lại: `restart` (về đăng nhập) |
| 401 / 2222 | Sai 5 lần | `restart` |
| 429 / 2223 | Hết 3 lượt gửi lại | `restart` |
| 429 / 2224 | Gửi lại trước 60 s | `cooldown`: đếm ngược 60 s, ở lại |
| 429 / 2225 và 429 không mã | Quá nhiều lần | `later`: báo thử lại sau, ở lại |
| 503 / 2301 | Không gửi được mail | `later`: báo thử lại, ở lại |
| 403 / 2203 | Tài khoản bị khóa | `restart` kèm thông báo bị khóa |
| 403 / 9001 | Không phải admin gọi API admin | khu quản trị không hiện (mục dưới) |

Màn mã: email đã che do BE trả, đếm ngược `expiresAt` (`mm:ss`, về 0 thì "đã hết hạn" và khóa nút xác nhận), ô nhập chỉ nhận chữ số (tối đa 6, `inputMode="numeric"`, `autoComplete="one-time-code"`), nút gửi lại khóa 60 s sau mỗi lần gửi (kể từ lúc đăng nhập) và **ẩn** khi `resendsLeft = 0`, nút quay lại đăng nhập. Challenge được giữ ở `sessionStorage["clothes_shop_mfa_challenge"]` (`{ challengeId, email, expiresAt, resendsLeft, createdAt, resendAvailableAt }`) để tải lại trang không mất màn nhập mã; bị bỏ khi quá 15 phút kể từ `createdAt`, khi sai dạng, khi xác nhận xong và khi `restart`.

**Khu quản trị và hết phiên.** `canAccessAdmin(user)` chỉ đúng khi `user.role === "admin"` (permission chỉ quyết định mục menu nào hiện). `requestWithSession`: 401 → refresh; refresh không được (kể cả BE trả 401 / 2202 với token thiếu claim 2FA) **hoặc** thử lại vẫn 401 → xóa phiên, phát `auth:session-expired`, ném `ApiError("", 401)`. `AdminGuard`: chưa đăng nhập (kể cả vừa hết phiên) → chuyển `/login`; đăng nhập nhưng không phải admin → khối từ chối.

## 4. Thiết kế

```
Component / thunk / SWR
   │
   ├─ authApi.get|post|…        ┐
   ├─ useApiAuth().apiFetch     ├─►  requestWithSession(send)  ─►  fetch
   └─ apiFetchStandalone        ┘         │
                                          ▼
AuthProvider ──► getAccessToken / saveTokens / clearTokens      session.ts  (token + refresh + hết phiên)
                                                                 api.ts      (ApiError, toApiError)
```

- Hướng phụ thuộc: `auth-api.ts`, `use-api-auth.ts`, `auth-context.tsx`, `use-media-upload.ts` → `session.ts` → `api.ts`. `api.ts` không import `session.ts` (không có vòng).
- `session.ts` là module thuần TS (không React, không `"use client"`), nên gọi được từ thunk, hook, và test không cần render.
- Mỗi client giữ phần riêng của nó: `authApi` (JSON, phát `notifyAdminMutation`), `apiFetch` (FormData, `public`, `raw`, `mapMediaUrls`), `apiFetchStandalone` (JSON, bỏ qua `public`/`raw`/`FormData`). Phần chung nằm ở `requestWithSession`.
- Xóa: `getToken/setToken/clearTokens/doRefresh/refreshOnce` trong `auth-api.ts` và `use-api-auth.ts`; hằng `TOKEN_KEY/REFRESH_KEY` ở cả ba file. `auth-api.ts` không còn export `getAccessToken`, `clearTokens`, `SESSION_EXPIRED_EVENT`, `expireSession` (người dùng import thẳng từ `session.ts`).

## 5. Quyết định thiết kế

### Design pattern

| Quyết định | Lý do | Phương án đã bỏ |
|---|---|---|
| **Facade**: ba client (`authApi`, `apiFetch`, `apiFetchStandalone`) giữ API quen thuộc, che `session.ts` | Các chỗ gọi hiện có (rải ở khoảng 20 file) không phải đổi | Bắt mọi nơi gọi `requestWithSession` trực tiếp: lộ chi tiết, đổi hàng loạt file |
| **Higher-order function / Strategy**: `requestWithSession(send)` nhận *cách gửi* từ client, chỉ lo vòng phiên | Phần khác nhau giữa các client (body, header, parse) tách khỏi phần giống nhau (401 → refresh → thử lại) mà không cần kế thừa | Class `HttpClient` với cấu hình: nặng cho 3 caller, thêm một lớp khái niệm |
| **Singleton ở mức module** cho promise refresh | Một trình duyệt = một phiên; dedupe phải dùng chung giữa mọi client | `useRef` theo instance (đang có, sai phạm vi) |
| **Đăng xuất: xóa phiên local trước, báo BE sau (không chờ)** | Người dùng thấy đăng xuất tức thì, kể cả khi mạng chậm; BE chỉ cần biết để thu hồi token, nên lỗi ở bước này không được chặn đăng xuất; `keepalive` giữ request sống khi trang chuyển đi ngay (`router.replace("/login")`) | Chờ BE rồi mới đăng xuất (kẹt khi mất mạng), dùng `requestWithSession` (đọc token từ `localStorage` sau khi đã xóa, và 401 phát `auth:session-expired`) |
| **Observer** (`window` event `auth:session-expired`) giữ nguyên | `AuthProvider` (React) và `session.ts` (không React) không biết nhau | Truyền callback/context vào `session.ts`: kéo React vào lớp thấp |
| **Test double ở biên** (MSW cho API, bản giả cho router và popup Google) thay vì mock từng module nội bộ | Component chạy qua `AuthProvider`, guard và provider thật; test phát hiện lỗi nối dây giữa chúng | Mock `useAuth` ở từng test (nhanh, nhưng không kiểm tra provider thật) |
| **Fixture danh tính** (`IDENTITIES`: khách, user, admin đủ quyền, admin thiếu quyền) | Ma trận test dùng đúng bốn người dùng ở mọi file | Mỗi test tự dựng user |
| **Allowlist cho tham số của `/app-login`** (`parseAppLoginParams`): chỉ nhận đúng dạng đã định, mọi thứ khác bị từ chối | Hai giá trị này đi vào một URL có fragment và gửi ra một cổng cục bộ; liệt kê cái được phép dễ chứng minh đúng hơn là chặn từng ký tự xấu (`&`, `#`, `/`…) | Lọc/escape ký tự nguy hiểm: quên một ký tự là lọt |
| **Hàm thuần cho phần nhạy cảm** (`parseAppLoginParams`, `buildAppLoginCallback` trong `_common/callback.ts`), component chỉ nối dây | Biên bảo mật nhỏ, test được từng ca và phá thử bằng đột biến mà không cần render; host/giao thức/đường dẫn của URL đích là hằng trong code | Dựng URL ngay trong component: khó test, dễ thay bằng giá trị từ query |
| **Luôn qua Google và ép bảng chọn tài khoản** (`selectAccount`: `select_account`, bỏ `login_hint`; trang không đọc phiên có sẵn) | Người dùng phải *thấy và chọn* tài khoản mình trao cho app; dùng lại phiên web đang có làm người dùng không biết mình vào nick nào, và một đường dẫn bất kỳ là đủ để rút phiên ra cổng cục bộ. Chọn tài khoản ở Google là hành động chủ ý duy nhất cần có | Nút "Tiếp tục" dùng phiên sẵn có (đã làm ở bản trước, bỏ theo yêu cầu); luôn tự chuyển khi đã đăng nhập |
| **Chặn tài khoản không có quyền admin trước khi chuyển token** (`canAccessAdmin` trên user mà `login` trả về) | Tối thiểu hóa: một tài khoản không dùng được app thì không nhận refresh token 30 ngày ở cổng cục bộ, và người gõ tay link không đi xa hơn một trang đăng nhập thường. Không thay thế quyền ở BE | Không kiểm (app tự từ chối sau); chỉ kiểm ở app |
| **Tái dùng `GoogleSignInButton`** thay vì viết luồng Google thứ hai, thêm ba prop có mặc định cũ: `requireConsent` (`true`), `selectAccount` (`false`), `onSignedIn(user)` | Một nơi duy nhất giữ lỗi và luồng popup; `/app-login` chỉ bật những khác biệt của nó (không tick điều khoản cho nhân viên, luôn chọn tài khoản, báo cho trang biết ai vừa đăng nhập). Mặc định giữ nguyên nên mọi chỗ cũ không đổi | Nút riêng cho `/app-login` (hai luồng Google lệch nhau); bỏ checkbox ở mọi nơi (đổi hành vi storefront) |
| **Không hiện danh tính trên màn đăng nhập app** | Màn này có thể hiện trên máy dùng chung hay chiếu lên màn hình; email là dữ liệu cá nhân và không cần ở đây vì người dùng tự chọn tài khoản trên cửa sổ Google | Hiện email để người dùng thấy mình đang cho phép tài khoản nào (đã làm ở bản đầu, bỏ theo yêu cầu) |
| **Bước nhập mã nằm trong `GoogleSignInButton`** (state `challenge`), không là trang riêng | Bốn nơi dùng nút (trang `/login`, popup, modal chặn trang riêng, `/app-login`) đều có bước mã mà không phải sửa từng nơi; admin gặp mã ngay chỗ đang đăng nhập; `onSignedIn` chỉ gọi sau khi có phiên thật | Trang `/login/verify` (mất vị trí modal, phải truyền state qua URL) |
| **`login` trả kết quả phân biệt** (`signedIn` / `mfa`) và `AuthProvider` thêm `verifyTwoFactor` | Hai kết cục khác hẳn nhau nằm trong kiểu, không dựa vào `user === null`; việc lưu phiên vẫn ở một chỗ (`AuthProvider`); không bao giờ lưu `accessToken` undefined | Vẫn trả `AuthUser \| null` (phải đoán "null" là chờ mã hay lỗi) |
| **Bảng mã lỗi → hành động là hàm thuần** `twoFactorStep` (`two-factor.ts`) | Bảng mười dòng của BE test từng dòng mà không dựng UI; thêm mã mới là thêm một dòng | `switch` rải trong component |
| **Đếm ngược từ mốc tuyệt đối** (`expiresAt`, `resendAvailableAt`) và đọc `Date.now()` mỗi giây | Tab ngủ hay tải lại vẫn đúng, không trôi | Đếm lùi bằng biến số giây (trôi khi tab ngủ) |
| **Hook `useNow` canh theo giây tròn** (chuỗi `setTimeout` nhắm tới giây kế tiếp), test thế bằng đồng hồ giả tay | Đồng hồ không trôi và khớp giây trên tường; không dùng `setInterval` vì đó là luật cho UI tự chuyển (carousel) mà đồng hồ thì không phải; test không phải chờ giây thật | `setInterval` (trôi dần), giả toàn bộ timer của vitest (làm treo `waitFor` và `user-event`) |
| **Challenge ở `sessionStorage`** (không phải `localStorage`) | Tải lại không mất; đóng tab là hết; `challengeId` vô dụng nếu thiếu mã trong email | `localStorage` (sống qua tab, khó dọn); không lưu (tải lại buộc đăng nhập Google lại và tốn thêm một email mã) |
| **Admin ⇔ `role === "admin"`** (`canAccessAdmin`) | BE đã chặn role khác ở mọi route admin (9001); FE ẩn khu quản trị cho khớp thay vì hiện một khu mà mọi API trả 403 | Giữ "có permission nào cũng vào" |
| **401 sau khi đã refresh cũng là hết phiên** | Token vừa cấp mà vẫn bị từ chối nghĩa là tài khoản không còn hợp lệ; giữ phiên chỉ tạo vòng lặp lỗi | Giữ token cũ |

### Kiến trúc

- Tầng: UI → client (`authApi`/`apiFetch`) → `session.ts` → `api.ts`/`fetch`. `session.ts` nằm trong `src/lib/` vì được dùng bởi ≥ 2 module (auth, data-layer, cart, wishlist qua client).
- State thuộc loại **client state ngoài React** (token trong `localStorage`); user là state React trong `AuthProvider`. Hai thứ nối với nhau bằng event, không phải bằng import.
- Không tạo `index.ts` barrel (rule 7).
- `/app-login` theo module-first: `(auth)/app-login/` giữ `page.tsx` (server, metadata), `AppLoginContent.tsx` (client, nối `useAuth` + `GoogleSignInButton`) và `_common/callback.ts` (hàm thuần). Phụ thuộc một chiều: content → `_common/callback.ts`, `session.ts` (`getRefreshToken`), `auth-context`. Không thêm state toàn cục; `GoogleSignInButton` được import từ `../login/_components/` (cùng module).

### SOLID

| Nguyên tắc | Áp dụng thế nào ở module này |
|---|---|
| S | `session.ts` chỉ làm một việc: vòng đời phiên. Client chỉ làm phần của riêng nó (dựng request, phân tích kết quả). `AuthProvider` giữ trạng thái danh tính |
| O | Thêm một client mới (ví dụ upload có refresh) = viết một `send` và gọi `requestWithSession`; không sửa `session.ts` |
| L | Không có kế thừa. Ba client có cùng ngữ nghĩa lỗi (`ApiError`), nên chỗ gọi đổi client không đổi cách xử lý lỗi |
| I | `session.ts` xuất hàm nhỏ, mỗi nơi chỉ import cái cần (`AuthProvider` chỉ cần token, không cần `requestWithSession`) |
| D | Client và `AuthProvider` phụ thuộc hàm của `session.ts` thay vì tự đọc `localStorage` và tự `fetch` refresh; test thay `fetch` bằng MSW, không mock từng module |

### Conventions

- Code, comment, tên tiếng Anh. Chữ mới của `/app-login` nằm ở `auth.login.app.*` của `src/messages/{vi,en}/auth/login.json` (cả hai ngôn ngữ), không có chuỗi cứng trong component.
- `/app-login` dựng bằng class Tailwind (rem, mobile-first), không `style={{}}`; không `console.*`; không chuỗi `127.0.0.1` ngoài `callback.ts`.
- Không `any`; `unknown` ở chỗ dữ liệu BE chưa kiểm chứng.
- Khối comment đầu file theo kiểu các file `lib/` hiện có; comment giải thích *vì sao* (ví dụ vì sao `expireSession` được gọi cả khi không có refresh token).
- Lỗi đi qua `ApiError` (xem [06-errors-and-toasts](../../.agent/skills/06-errors-and-toasts.md)).

## 6. Luồng sống còn & kế hoạch test

**Phạm vi:** toàn module
**Chiều kiểm thử:** auth = có · permission = có

Test đặc tả hành vi **chạy xanh trên code cũ trước khi refactor** và vẫn xanh sau đó (characterization → refactor an toàn). Các test có danh tính dùng `renderApp` (`tests/_support/render.tsx`).

| ID | Luồng | Tình huống | Danh tính | Tầng | Test |
|---|---|---|---|---|---|
| SES-1 | Gắn Bearer khi có token; không gắn khi không có; POST gửi JSON | đúng | user | integration | `tests/platform/auth/auth-api.test.ts` |
| SES-2 | 401 → refresh → thử lại với token mới; token mới được lưu | đúng | user | integration | `tests/platform/auth/auth-api.test.ts` |
| SES-3 | Nhiều request 401 cùng lúc chỉ gọi refresh một lần (kể cả qua hai client khác nhau) | đúng | user | integration | `tests/platform/auth/session-dedupe.test.ts` |
| SES-4 | Không refresh được → xóa token, phát event, `ApiError("", 401)` | lỗi | user | integration | `tests/platform/auth/auth-api.test.ts` |
| SES-5 | `apiFetch`: `public` không gắn token và không refresh; `FormData` gửi nguyên; `raw` giữ URL; media được map | đúng | user | integration | `tests/platform/auth/use-api-auth.test.tsx` |
| SES-6 | `apiFetchStandalone` gắn token, 401 → refresh một lần rồi thử lại; refresh thất bại thì hết phiên và phát event | lỗi | user | integration | `tests/platform/auth/use-api-auth.test.tsx` |
| SES-7 | `authApi` ghi thành công tới `/api/admin/` phát `notifyAdminMutation`; GET, đường dẫn khác, lỗi thì không | đúng | admin đủ quyền | integration | `tests/platform/auth/auth-api.test.ts` |
| SES-8 | Lỗi BE → `ApiError(message, status, errorCode)`; thiếu `message` thì rỗng | lỗi | — | integration | `tests/platform/auth/auth-api.test.ts` |
| SES-9 | Hàm token: đọc/ghi/xóa, `window` vắng thì `null` | đúng | — | unit | `tests/platform/auth/session.test.ts` |
| SES-10 | Thu hồi phiên ở BE: gọi logout bằng Bearer access; access hết hạn thì làm mới bằng refresh đã giữ rồi gọi lại một lần; không đụng `localStorage` | đúng | user | integration | `tests/platform/auth/session.test.ts` |
| SES-10E | Thu hồi phiên: không token, mất mạng, BE từ chối logout hoặc refresh → không ném lỗi, không phát event hết phiên | lỗi | user | integration | `tests/platform/auth/session.test.ts` |
| ID-1 | `AuthProvider` khôi phục phiên: `/me` ok → có `user`; không có token → khách | đúng | user | component | `tests/platform/auth/auth-context.test.tsx` |
| ID-2 | `/me` lỗi → refresh ok → có `user`; refresh lỗi → xóa token, thành khách | lỗi | user | component | `tests/platform/auth/auth-context.test.tsx` |
| ID-3 | `login` lưu token + email gợi ý, đặt `user` | đúng | khách | component | `tests/platform/auth/auth-context.test.tsx` |
| ID-3E | `login` lỗi từ BE → `ApiError`, vẫn là khách | lỗi | khách | component | `tests/platform/auth/auth-context.test.tsx` |
| ID-4 | `logout` xóa token và `user` ngay, giữ email gợi ý, và báo BE thu hồi bằng token vừa có; bấm hai lần liền chỉ báo BE một lần (lần hai không còn token); không báo BE khi không có token | đúng | user | component | `tests/platform/auth/auth-context.test.tsx` |
| ID-5 | Event hết phiên → `user = null` | lỗi | user | component | `tests/platform/auth/auth-context.test.tsx` |
| ID-6 | Trang cuối cùng: ghi đường dẫn + query; bỏ `/login`, `/unauthorized`, `/app-login` (kể cả có query); chặn giá trị không phải đường dẫn trong app | đúng | — | component | `tests/platform/auth/auth-context.test.tsx` |
| PERM-1 | Khách không có quyền, vai trò hay truy cập admin nào; điều kiện rỗng thì thỏa | đúng | khách | unit | `tests/platform/auth/permissions.test.ts` |
| PERM-2 | Khách hàng không có quyền; được cấp quyền riêng thì chỉ có quyền đó nhưng **không** vào được admin (`role` phải là `admin`) | đúng | user | unit | `tests/platform/auth/permissions.test.ts` |
| PERM-3 | Admin có đủ 28 quyền qua role; danh sách rỗng không giới hạn | đúng | admin đủ quyền | unit | `tests/platform/auth/permissions.test.ts` |
| PERM-4 | Admin có danh sách riêng chỉ có quyền trong đó; "tất cả" và "bất kỳ" | đúng | admin thiếu quyền | unit | `tests/platform/auth/permissions.test.ts` |
| PERM-5 | Role lạ, quyền lạ, trạng thái tài khoản bị bỏ qua | lỗi | — | unit | `tests/platform/auth/permissions.test.ts` |
| GUARD-1 | `RoleGuard` / `AdminGuard`: khách thấy fallback / khối từ chối | đúng | khách | component | `tests/platform/auth/role-guard.test.tsx` |
| GUARD-2 | Khách hàng bị từ chối ở mọi điều kiện admin, vào được khi có quyền riêng | đúng | user | component | `tests/platform/auth/role-guard.test.tsx` |
| GUARD-3 | Admin đủ quyền thấy nội dung ở mọi điều kiện | đúng | admin đủ quyền | component | `tests/platform/auth/role-guard.test.tsx` |
| GUARD-4 | Admin thiếu quyền: quyền ngoài danh sách bị từ chối, "bất kỳ" qua, "tất cả" thiếu một thì từ chối, vẫn vào được `AdminGuard` | lỗi | admin thiếu quyền | component | `tests/platform/auth/role-guard.test.tsx` |
| GUARD-5 | Đang kiểm tra phiên: chữ chờ (hoặc `loading` của caller), chưa lộ nội dung | đúng | — | component | `tests/platform/auth/role-guard.test.tsx` |
| GUARD-6 | Không xác nhận được phiên (`/me` và refresh đều lỗi) → coi như khách | lỗi | khách | component | `tests/platform/auth/role-guard.test.tsx` |
| ACT-1 | `requireAuth`: đã đăng nhập thì chạy ngay, không mở popup | đúng | user | component | `tests/platform/auth/login-prompt.test.tsx` |
| ACT-2 | `requireAuth`: khách thì giữ hành động và mở popup với câu theo `loginAction` | đúng | khách | component | `tests/platform/auth/login-prompt.test.tsx` |
| LP-1 | Popup: nút Google khóa tới khi tick điều khoản; đóng bằng nút, X, Esc; khóa cuộn | đúng | khách | component | `tests/platform/auth/login-prompt.test.tsx` |
| LP-2 | Đăng nhập khi popup đang mở: đóng popup và chạy hành động đã giữ | đúng | khách | component | `tests/platform/auth/login-prompt.test.tsx` |
| LP-3 | Đóng popup thì bỏ hành động; đăng nhập sau đó không chạy nó | lỗi | khách | component | `tests/platform/auth/login-prompt.test.tsx` |
| LP-4 | Sự kiện mở popup không kèm hành động vẫn mở với câu mặc định | đúng | khách | component | `tests/platform/auth/login-prompt.test.tsx` |
| SYS-1 | Mở khóa 15 phút: mốc, giá trị hỏng, server | đúng | — | unit | `tests/platform/auth/system-password.test.tsx` |
| SYS-2 | Hộp mật khẩu: đúng mật khẩu thì `true` và mở khóa | đúng | — | component | `tests/platform/auth/system-password.test.tsx` |
| SYS-2E | Hộp mật khẩu: sai thì báo lỗi, xóa ô, vẫn khóa; hủy / bấm nền thì `false` | lỗi | — | component | `tests/platform/auth/system-password.test.tsx` |
| SYS-3 | Cổng admin: hỏi mật khẩu, hiện khu vực khi đúng, không hỏi lại khi còn hạn | đúng | admin đủ quyền | component | `tests/platform/auth/system-password.test.tsx` |
| SYS-3E | Cổng admin: hủy thì về trang chủ; hết 15 phút thì hỏi lại ở trang admin kế | lỗi | admin đủ quyền | component | `tests/platform/auth/system-password.test.tsx` |
| OUT-1 | Đăng xuất (nút hồ sơ và nút menu): hỏi xác nhận, xác nhận thì xóa phiên và gọi `onSignedOut` | đúng | user | component | `tests/platform/auth/sign-out-button.test.tsx` |
| OUT-2 | Đăng xuất: hủy thì không làm gì | đúng | user | component | `tests/platform/auth/sign-out-button.test.tsx` |
| OUT-3 | Đăng xuất không cần `onSignedOut` | đúng | user | component | `tests/platform/auth/sign-out-button.test.tsx` |
| GSI-1 | Nút Google khóa tới khi tick điều khoản; link điều khoản và chính sách mở tab mới | đúng | khách | component | `tests/platform/auth/google-sign-in.test.tsx` |
| GSI-5 | Không có cổng điều khoản (`requireConsent={false}`): nút sẵn sàng ngay, không checkbox/gợi ý; bấm thì mở Google và đăng nhập được | đúng | khách | component | `tests/platform/auth/google-sign-in.test.tsx` |
| GSI-2 | Gợi ý tài khoản Google gần nhất | đúng | khách | component | `tests/platform/auth/google-sign-in.test.tsx` |
| GSI-3 | Đăng nhập thành công: lưu phiên, gửi mã, chuyển tới trang cuối hoặc `/` khi ở `/login` | đúng | khách | component | `tests/platform/auth/google-sign-in.test.tsx` |
| GSI-4 | Đăng nhập lỗi: thông điệp của API hoặc câu mặc định, popup bị đóng, xóa lỗi cũ khi thử lại | lỗi | khách | component | `tests/platform/auth/google-sign-in.test.tsx` |
| WALL-1 | Màn chặn khách: không đóng được, nút Google khóa, khóa cuộn rồi trả lại, hai ngôn ngữ | đúng | khách | component | `tests/platform/auth/access-screens.test.tsx` |
| DENIED-1 | `/unauthorized` cho khách: câu cần đăng nhập, nút tới `/login` | đúng | khách | component | `tests/platform/auth/access-screens.test.tsx` |
| DENIED-2 | `/unauthorized` cho khách hàng: email, nhãn role, nút về cửa hàng | đúng | user | component | `tests/platform/auth/access-screens.test.tsx` |
| DENIED-3 | `/unauthorized` cho admin thiếu quyền: nhãn admin; role lạ hiện nguyên | lỗi | admin thiếu quyền | component | `tests/platform/auth/access-screens.test.tsx` |
| PAGE-1 | Trang `/login`: lời chào, nút Google khóa, về trang chủ | đúng | khách | component | `tests/platform/auth/access-screens.test.tsx` |
| APP-1 | `/app-login`, tham số: chỉ nhận `port` là số nguyên 1024–65535 và `state` đúng bộ ký tự/độ dài; từ chối thiếu, trùng, lẫn chữ, âm/thập phân/hex/dấu cách/số 0 đứng đầu, ngoài khoảng, `state` có `& # = / %` hoặc khoảng trắng | lỗi | — | unit | `tests/platform/auth/app-login-params.test.ts` |
| APP-2 | `/app-login`, URL đích: đúng `http://127.0.0.1:<port>/callback#refreshToken=…&state=…`; token có `+ / = & # %` và khoảng trắng vẫn đọc lại nguyên vẹn | đúng | — | unit | `tests/platform/auth/app-login-params.test.ts` |
| APP-3 | Khách mở trang với tham số đúng: nhãn ADMIN là tiêu đề duy nhất (không có chữ "Đăng nhập"), nút Google sẵn sàng ngay, không checkbox điều khoản, chưa chuyển hướng | đúng | khách | component | `tests/platform/auth/app-login.test.tsx` |
| APP-3S | Trình duyệt **đang có phiên web**: trang vẫn chỉ có nút Google, không tự chuyển, không hiện email/tên, không có nút "Tiếp tục"; cửa sổ Google luôn bật bảng chọn tài khoản (`select_account`) và không có `login_hint` dù đã nhớ email cũ | đúng | user | component | `tests/platform/auth/app-login.test.tsx` |
| APP-4 | Đăng nhập Google ngay trên trang bằng tài khoản admin đủ quyền: chuyển đúng một lần tới URL đích với refresh token BE vừa cấp và đúng `state`, bằng `replace` | đúng | admin đủ quyền | component | `tests/platform/auth/app-login.test.tsx` |
| APP-4L | Đăng nhập bằng tài khoản admin thiếu quyền (chỉ có một permission): vẫn chuyển (`canAccessAdmin` đúng) | đúng | admin thiếu quyền | component | `tests/platform/auth/app-login.test.tsx` |
| APP-5 | Đăng nhập bằng tài khoản không phải admin (`role` khác `admin`, dù có permission): báo "không có quyền quản trị", **không** chuyển, nút Google còn để chọn tài khoản khác | lỗi | user | component | `tests/platform/auth/app-login.test.tsx` |
| APP-6 | Tham số sai (từng loại): khối lỗi, không nút Google, không chuyển hướng | lỗi | khách | component | `tests/platform/auth/app-login.test.tsx` |
| APP-6U | Tham số sai (từng loại) khi trình duyệt đang có phiên: khối lỗi, không nút Google, không chuyển hướng | lỗi | user | component | `tests/platform/auth/app-login.test.tsx` |
| APP-7 | Đăng nhập Google bị BE từ chối: hiện lỗi, không chuyển | lỗi | khách | component | `tests/platform/auth/app-login.test.tsx` |
| APP-8 | BE cấp phiên nhưng không có refresh token: báo lỗi, không chuyển | lỗi | admin đủ quyền | component | `tests/platform/auth/app-login.test.tsx` |
| APP-9 | Không ghi log: không `console.*` nào mang refresh token; token không có trong DOM | đúng | admin đủ quyền | component | `tests/platform/auth/app-login.test.tsx` |
| APP-10 | Tiếng Anh | đúng | khách | component | `tests/platform/auth/app-login.test.tsx` |
| GSI-6 | `selectAccount`: cửa sổ Google luôn hỏi tài khoản (`select_account`, không `login_hint` dù đã nhớ email); `onSignedIn(user)` được gọi đúng một lần sau khi `login` xong với user BE trả, và không được gọi khi đăng nhập lỗi | đúng | khách | component | `tests/platform/auth/google-sign-in.test.tsx` |
| TF-1 | Google trả `mfaRequired`: hiện màn nhập mã (email đã che, đếm ngược), **chưa** lưu token và chưa gọi `onSignedIn` | đúng | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-2 | Nhập đúng mã 6 số: gửi `{ challengeId, code }` (code là chuỗi), lưu phiên, `onSignedIn(user)` một lần, trang `/login` chuyển trang; xóa challenge đã lưu | đúng | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-3 | Ô nhập chỉ nhận chữ số, tối đa 6, giữ số 0 đầu; dán "012 345" được làm sạch; nút xác nhận khóa tới khi đủ 6 số | đúng | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-4 | Sai mã (2220): báo lỗi bằng chữ dịch, xóa ô nhập, ở lại màn nhập mã | lỗi | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-5 | Sai 5 lần (2222), hết lượt gửi lại (2223) hoặc tài khoản bị khóa (2203) ở màn mã: về màn đăng nhập Google kèm thông báo, xóa challenge đã lưu | lỗi | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-6 | Đếm ngược tới 0: "đã hết hạn", khóa nút xác nhận, vẫn gửi lại được; 2221 khi đã quá `expiresAt` thì mời gửi lại (ở lại), khi chưa quá thì về đăng nhập | lỗi | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-7 | Gửi lại thành công: cập nhật hạn và số lượt còn, xóa ô nhập, nút khóa 60 s có đếm ngược rồi mở lại; `resendsLeft = 0` thì ẩn nút | đúng | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-7E | Gửi lại trước 60 s (2224): đếm ngược 60 s và ở lại; lỗi tạm (2225, 429 không mã, 2301) báo thử lại sau và nút xác nhận dùng lại được | lỗi | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-8 | Google lỗi trước khi có mã: 2203 báo bị khóa, 2225 và 429 không mã báo thử lại sau, 2301 báo thử lại; vẫn ở màn đăng nhập | lỗi | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-9 | Tải lại ở màn nhập mã: challenge còn trong 15 phút kể từ lúc đăng nhập được khôi phục từ `sessionStorage` (giữ hạn và số lượt); nút quay lại xóa nó | đúng | admin đủ quyền | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-9E | Challenge đã lưu quá 15 phút, sai dạng hoặc thiếu trường: bị bỏ, hiện màn đăng nhập | lỗi | khách | component | `tests/platform/auth/two-factor-step.test.tsx` |
| TF-10 | `twoFactorStep` đúng cho từng dòng của bảng mã lỗi; `secondsLeft`, `formatClock`, `sanitizeCode`, lưu và đọc challenge | đúng | — | unit | `tests/platform/auth/two-factor.test.ts` |
| TF-10E | `twoFactorStep` với lỗi lạ (không phải `ApiError`, mã lạ, 500) thì `unknown`: ở lại với câu mặc định | lỗi | — | unit | `tests/platform/auth/two-factor.test.ts` |
| TF-11 | `useNow`: đọc giờ hiện tại, cập nhật đúng vào mỗi giây tròn (không lệch theo lúc mount), `sync` cập nhật ngay, dừng khi màn biến mất | đúng | — | unit | `tests/platform/auth/use-now.test.ts` |
| ID-7 | `verifyTwoFactor` lưu token, ghi email gợi ý, đặt `user`; lỗi BE → `ApiError` có `errorCode`, vẫn chưa có phiên | đúng | admin đủ quyền | component | `tests/platform/auth/auth-context.test.tsx` |
| AG-1 | `AdminGuard`: chưa đăng nhập (kể cả vừa hết phiên) → chuyển `/login`, không hiện nội dung | lỗi | khách | component | `tests/platform/auth/role-guard.test.tsx` |
| AG-2 | `AdminGuard`: user có đủ mọi permission nhưng `role` là `user` → khối từ chối, không chuyển | lỗi | user | component | `tests/platform/auth/role-guard.test.tsx` |
| AG-3 | `AdminGuard`: admin → hiện nội dung | đúng | admin đủ quyền | component | `tests/platform/auth/role-guard.test.tsx` |
| SES-11 | Refresh được nhưng thử lại vẫn 401: xóa token, phát event hết phiên, `ApiError("", 401)` | lỗi | user | integration | `tests/platform/auth/auth-api.test.ts` |
| SES-12 | Refresh trả 401 / 2202 (token admin thiếu claim 2FA): xóa token, phát event, `ApiError("", 401)` | lỗi | admin đủ quyền | integration | `tests/platform/auth/auth-api.test.ts` |
| PERM-6 | User có đủ mọi permission vẫn không `canAccessAdmin`; admin (đủ quyền hoặc danh sách riêng) có | lỗi | user | unit | `tests/platform/auth/permissions.test.ts` |
| APP-11 | `/app-login` với admin: sau Google phải nhập mã 6 số; chỉ sau khi xác nhận mới chuyển token về `127.0.0.1`; nhập sai thì không chuyển | đúng | admin đủ quyền | component | `tests/platform/auth/app-login.test.tsx` |
| APP-12 | Trước khi chuyển, trang claim `state` bằng phiên vừa cấp, đúng một lần; BE chưa trả lời thì không chuyển | đúng | admin đủ quyền | component | `tests/platform/auth/app-login.test.tsx` |
| APP-13 | BE từ chối `state` (2230): màn "Liên kết đã hết hạn", không nút, không chuyển | lỗi | admin đủ quyền | component | `tests/platform/auth/app-login.test.tsx` |
| APP-14 | Claim lỗi vì lý do khác: báo lỗi, không chuyển, đăng nhập lại thì thử lại được | lỗi | admin đủ quyền | component | `tests/platform/auth/app-login.test.tsx` |
| E2E-1 | Trang `/login` hiển thị và nút Google bị khóa cho tới khi tick điều khoản (chỉ đọc, API thật) | đúng | khách | e2e | `tests/platform/auth/login.e2e.ts` |
| E2E-4 | `/vi/app-login` với tham số đúng hiện nhãn ADMIN và nút Google sẵn sàng, không checkbox; tham số sai hiện lỗi; không tràn ngang ở desktop và phone (chỉ đọc); khi môi trường đích chưa có trang (404) thì bỏ qua, tự chạy lại khi đã deploy | đúng | khách | e2e | `tests/platform/auth/login.e2e.ts` |
| E2E-2 | Khách vào trang riêng (tài khoản, giỏ, đơn, yêu thích) thấy màn chặn đăng nhập; không tràn ngang | đúng | khách | e2e | `tests/e2e/private-pages.e2e.ts` |
| E2E-3 | Tài khoản test đã đăng nhập vào được trang tài khoản và yêu thích, giữ phiên sau khi tải lại, access token cũ tự làm mới (cần `E2E_REFRESH_TOKEN`) | đúng | user | e2e | `tests/e2e/signed-in.auth.e2e.ts` |

Coverage: `session.ts`, `auth-api.ts`, `use-api-auth.ts` có ngưỡng dòng ≥ 90% trong `vitest.config.mts` vì đây là đường đi của mọi request có phiên; `auth-context.tsx` ≥ 85%. Các file quyền và guard được kiểm bằng kiểm thử đột biến thủ công (xem lịch sử thay đổi) thay vì ngưỡng.

## 7. Rủi ro & triển khai

| Rủi ro | Phát hiện | Quay lui |
|---|---|---|
| Dedupe toàn cục thay đổi thời điểm refresh | `session-dedupe.test.ts` | Đổi `refreshPromise` về theo instance (chỉ ở `session.ts`) |
| Đứt vòng import (`api.ts` ↔ `session.ts`) | `tsc`, test | `session.ts` chỉ import `ApiError` từ `api.ts` |
| `use-media-upload.ts` đọc token cũ | `tsc` (import đổi), E2E upload ở roadmap | Khôi phục export `getAccessToken` ở `auth-api.ts` |
| `/app-login` đưa refresh token (30 ngày) qua URL tới một cổng cục bộ; tiến trình khác trên máy người xem có thể đã nghe sẵn cổng đó | Test APP-3S/4/5/6/12/13 (luôn qua Google, host cố định, allowlist, chặn tài khoản không quyền, `state` một lần), đột biến cho từng chốt | Gỡ route `/app-login` |
| Link `/app-login` không do app mở (gõ tay, dùng lại). Còn lại: endpoint phát `state` là public nên kẻ tấn công vẫn tự xin được `state` rồi gửi link cho admin | BE từ chối `state` lạ/đã dùng/quá 5 phút (APP-13); token chỉ tới `127.0.0.1` của chính máy đó | Thêm bước xác nhận "Cho phép ứng dụng trên máy này" (chưa làm). Lỗi do claim: revert PR này |
| Admin bị khóa ngoài nếu mail mã không tới (BE báo 2301 hoặc thư vào spam) | TF-7E, TF-8: báo rõ "không gửi được, thử lại"; gửi lại tối đa 3 lần | Đăng nhập lại để nhận mã mới; quay lui ở BE (redeploy bản trước) |
| Mọi admin đang đăng nhập bị đăng xuất sau khi BE bật 2FA (token thiếu claim) | SES-12: refresh 2202 → hết phiên → `AdminGuard` chuyển `/login` | Đúng chủ ý; đăng nhập lại kèm mã |
| `challengeId` nằm trong `sessionStorage` của tab | Vô dụng nếu thiếu mã trong email; bị bỏ khi quá 15 phút, khi xong hoặc khi `restart` | Đóng tab |

Thay đổi nhìn thấy được: không. Một thay đổi hành vi nhỏ có chủ đích: hai request 401 đồng thời đi qua hai client khác nhau nay chỉ refresh một lần (trước đây hai lần).

Ghi chú sửa lỗi tài liệu: bản đầu của spec và comment trong `session.ts` nói BE xoay vòng refresh token. Đối chiếu với BE (chỉ đọc) thì sai; lý do dedupe được viết lại cho đúng ở mục 1.

## 8. Lịch sử thay đổi

- 2026-10-21 · Viết spec, chạy characterization test trên code cũ (33 test xanh, 4 đột biến cố ý đều bị bắt), rồi gộp logic phiên vào `session.ts`. Trạng thái `Implemented`: 69 test xanh, E2E chỉ đọc xanh ở desktop và phone.
- 2026-10-21 · Sửa nhận định sai về việc BE xoay vòng refresh token (mục 1, 7, comment trong `session.ts`, `session-dedupe.test.ts`). Không đổi hành vi code. no-test: chỉ sửa comment và tài liệu.
- 2026-10-21 · Thêm E2E-2 và E2E-3 (luồng chưa đăng nhập và đã đăng nhập trên API thật). no-test: chỉ thêm test, không đổi code của module.
- 2026-10-21 · Đưa cả module lên chuẩn ma trận (đúng/lỗi × khách/user/admin đủ quyền/admin thiếu quyền): thêm test cho quyền, guard, popup đăng nhập, mật khẩu hệ thống, đăng xuất, nút Google, màn chặn. Phá cố ý 9 chỗ (quyền, guard, `requireAuth`, popup, mật khẩu, đăng xuất, nút Google, cổng admin): cả 9 bị test bắt. Không đổi code của các phần này. no-test: chỉ thêm test.
- 2026-10-21 · Rút gọn comment trong `session.ts`, `auth-api.ts`, `use-api-auth.ts` theo quy tắc comment ngắn; doc ghi rõ BE không xoay vòng refresh token. Không đổi hành vi. no-test: chỉ sửa comment.
- 2026-10-21 · Rút gọn comment của `apiFetchStandalone`; doc ghi thêm rằng nó luôn gửi JSON và bỏ qua `public`, `raw`, `FormData`. Không đổi hành vi. no-test: chỉ sửa comment.
- 2026-10-22 · Lỗi BE không có `message` cho `ApiError` có `message` rỗng (trước đó là `API error: <status>`), theo `toApiError` của data-layer.
- 2026-10-22 · `apiFetchStandalone` (thunk giỏ hàng và yêu thích) dùng `requestWithSession`: access token hết hạn mà refresh token còn hạn thì tự làm mới và thử lại thay vì thất bại im lặng (giỏ và yêu thích không đồng bộ được); refresh thất bại thì phiên hết hạn như ở `authApi` và `apiFetch`. Quyết định của chủ dự án (giao cho tôi chọn). Test SES-6 đổi theo.
- 2026-12-18 · Đăng xuất gọi `POST /api/auth/logout` của BE (spec BE auth/0004, tokenVersion): thêm `revokeSessionOnServer` ở `session.ts`, `logout()` của `AuthProvider` dùng nó sau khi đã xóa phiên local; thêm SES-10, SES-10E, mở rộng ID-4.
- 2026-12-22 · Thêm trang `/app-login` cho app admin (Electron, repo riêng): nhận `port` + `state`, dùng `GoogleSignInButton`, rồi chuyển trình duyệt về `http://127.0.0.1:<port>/callback#refreshToken=…&state=…`. Quyết định: allowlist tham số, host cố định, nút "Cho phép" khi đã đăng nhập từ trước, không log. Thêm APP-1…APP-10, E2E-4; mở rộng ID-6.
- 2026-12-26 · Rút gọn màn `/app-login` theo yêu cầu: bỏ email và các đoạn giải thích, chỉ còn nhãn ✦ DOOVAN + ADMIN, tiêu đề "Đăng nhập" và một nút (Google, hoặc "Tiếp tục" khi đã đăng nhập); nền tối kiểu admin. `GoogleSignInButton` thêm prop `requireConsent` (mặc định `true`), `/app-login` tắt nó. Thêm GSI-5; sửa APP-3, APP-5 (không lộ danh tính).
- 2026-12-26 · Sửa luồng `/app-login` theo yêu cầu: **luôn qua Google và ép bảng chọn tài khoản**, không dùng phiên web có sẵn (bỏ nút "Tiếp tục" và logic `arrival`); chặn tài khoản không `canAccessAdmin` trước khi chuyển token. `GoogleSignInButton` thêm `selectAccount` và `onSignedIn`; `login()` của `AuthProvider` trả về `user`. Thay APP-3S, APP-4L, APP-5 và GSI-6.
- 2026-12-30 · Giao diện `/app-login` đổi sang màu chủ đạo của phía client (gradient và thẻ mờ như `/login`), bỏ nền tối, dấu ✦ và nhãn vàng của sidebar admin: phía app chỉ dùng một bảng màu. Không đổi hành vi.
- 2026-12-30 · `/app-login` bỏ dòng tiêu đề "Đăng nhập": chỉ còn DOOVAN + ADMIN (là `<h1>`) và nút "Tiếp tục với Google" (APP-3 đã ghi sẵn). Màn "liên kết không hợp lệ" vẫn có tiêu đề riêng.
- 2026-12-31 · E2E-4 bỏ qua (skip) khi `/app-login` trả 404 ở môi trường đích: CI chạy e2e với site đã deploy nên trang mới luôn đỏ trước khi merge. Đánh đổi: nếu trang hỏng thành 404 sau khi deploy thì ca này cũng bị bỏ qua; cách triệt để là chạy e2e với Vercel Preview của PR (việc riêng).
- 2027-01-01 · Đăng nhập 2 bước cho admin theo BE spec auth/0005: `login` trả `signedIn` hoặc `mfa`, `AuthProvider.verifyTwoFactor`, `src/lib/two-factor.ts` (bảng mã lỗi → hành động, đếm ngược, lưu challenge ở `sessionStorage`), `TwoFactorStep` nằm trong `GoogleSignInButton` nên `/login`, popup, modal và `/app-login` đều có bước mã. `canAccessAdmin` chỉ nhận `role === "admin"`; `AdminGuard` chuyển `/login` khi hết phiên; 401 sau khi đã refresh cũng là hết phiên. Thêm TF-1…TF-11, ID-7, AG-1…3, SES-11, SES-12, PERM-6, APP-11; sửa PERM-2 và APP-5. Mã lỗi 2203, 2220…2225, 2301 có chữ dịch trong `shared.errors.byCode`.
- 2027-01-01 · `/app-login` claim `state` ở BE (auth/0007) trước khi chuyển token; `_common/claim.ts`, chữ `auth.login.app.expired.*`, APP-12…APP-14 và 3 đột biến. Phát hành sau BE và sau bản app xin `state` từ BE.
