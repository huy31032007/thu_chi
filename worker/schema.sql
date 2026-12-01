-- Mỗi kho = một khối dữ liệu đã mã hoá của một người dùng.
CREATE TABLE IF NOT EXISTS vaults (
  id TEXT PRIMARY KEY,          -- SHA-256(token), hex
  version INTEGER NOT NULL,     -- tăng 1 mỗi lần ghi
  updated_at TEXT NOT NULL,
  iv TEXT NOT NULL,             -- base64
  data TEXT NOT NULL            -- AES-GCM ciphertext, base64
);
