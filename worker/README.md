# Máy chủ đồng bộ (Cloudflare Worker + D1)

Lưu **dữ liệu đã mã hoá** của app thu chi để máy tính và điện thoại dùng chung. Máy chủ không có khoá giải mã: khoá sinh ra từ mật khẩu đồng bộ ngay trên máy bạn.

Miễn phí trong gói Free của Cloudflare (Workers + D1).

## Deploy lần đầu (khoảng 5 phút, làm trên máy tính)

Cần Node.js 18+ và một tài khoản Cloudflare (miễn phí).

```bash
cd worker
```

```bash
npm install
```

```bash
npx wrangler login
```

```bash
npx wrangler d1 create thu-chi-sync
```

Lệnh trên in ra `database_id`. Mở `wrangler.toml`, thay `REPLACE_WITH_YOUR_DATABASE_ID` bằng giá trị đó.

```bash
npm run db:init
```

```bash
npm run deploy
```

Lệnh deploy in ra địa chỉ dạng `https://thu-chi-sync.<tên-bạn>.workers.dev`. Đó là **địa chỉ máy chủ** để nhập vào app.

## Dùng trong app

1. Trên máy tính: **Cài đặt → Đồng bộ** → dán địa chỉ máy chủ → đặt mật khẩu đồng bộ (hoặc bấm *Tạo mật khẩu ngẫu nhiên*) → **Kết nối** → **Tạo kho đồng bộ mới từ máy này**.
2. Trên iPhone: **Cài đặt → Đồng bộ** → cùng địa chỉ, **cùng mật khẩu** → **Kết nối**.
3. Lưu mật khẩu vào Ghi chú/Keychain. Mất mật khẩu thì không mở được bản đồng bộ (dữ liệu trên từng máy vẫn còn).

Tuỳ chọn: trên Vercel, đặt biến môi trường `VITE_SYNC_URL` = địa chỉ máy chủ rồi deploy lại, ô địa chỉ sẽ tự điền sẵn.

Tuỳ chọn: trong `wrangler.toml`, đặt `ALLOWED_ORIGINS = "https://<app-của-bạn>.vercel.app"` để chỉ app của bạn gọi được máy chủ.

## API

| | |
|---|---|
| `GET /health` | `{ ok: true }` |
| `GET /v1/vault/:id` | bản mã hoá mới nhất `{ version, updatedAt, iv, data }` hoặc 404 |
| `PUT /v1/vault/:id` | `{ baseVersion, iv, data }` → `{ version }`; 409 nếu máy khác vừa ghi |

`Authorization: Bearer <token>`, hợp lệ khi `SHA-256(token) = id`. Ghi có kiểm tra phiên bản bằng `UPDATE … WHERE version = ?` (nguyên tử trong D1) nên hai máy ghi cùng lúc không đè mất dữ liệu của nhau.
