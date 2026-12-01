// Mã hoá đầu-cuối cho đồng bộ. Chỉ dùng WebCrypto (có trên iOS Safari và Node).
//
// Mật khẩu đồng bộ --PBKDF2-SHA256 (310.000 vòng)--> 64 byte:
//   - 32 byte đầu: khoá AES-256-GCM để mã hoá dữ liệu (không bao giờ rời máy).
//   - 32 byte sau: token xác thực gửi lên máy chủ.
// vaultId = SHA-256(token). Máy chủ chỉ biết vaultId + token, không suy ra được khoá mã hoá.

const SALT = 'thu-chi/sync/v1';
export const PBKDF2_ITERATIONS = 310_000;

const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

export const toHex = (b: ArrayBuffer | Uint8Array) =>
  [...(b instanceof Uint8Array ? b : new Uint8Array(b))].map((x) => x.toString(16).padStart(2, '0')).join('');

type Bytes = Uint8Array<ArrayBuffer>;

export function fromHex(h: string): Bytes {
  const out = new Uint8Array(new ArrayBuffer(h.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function toB64(b: ArrayBuffer | Uint8Array): string {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Bytes {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(data: Bytes | string): Promise<string> {
  return toHex(await subtle().digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
}

export interface SyncKeys {
  /** Khoá AES dạng thô (hex) để lưu trên máy. */
  keyHex: string;
  /** Token gửi lên máy chủ (hex). */
  token: string;
  /** Định danh kho trên máy chủ (hex). */
  vaultId: string;
}

/** Chuẩn hoá mật khẩu: NFC + bỏ khoảng trắng đầu/cuối, để gõ trên máy tính và iPhone ra cùng kết quả. */
export const normalizePassphrase = (p: string) => p.normalize('NFC').trim();

export async function deriveKeys(passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<SyncKeys> {
  const material = await subtle().importKey('raw', enc.encode(normalizePassphrase(passphrase)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(SALT), iterations }, material, 512));
  const token = toHex(bits.slice(32));
  return { keyHex: toHex(bits.slice(0, 32)), token, vaultId: await sha256Hex(fromHex(token)) };
}

async function aesKey(keyHex: string): Promise<CryptoKey> {
  return subtle().importKey('raw', fromHex(keyHex), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export interface Sealed {
  iv: string;
  data: string;
}

/** Mã hoá JSON; vaultId làm dữ liệu xác thực kèm (không đem được bản mã sang kho khác). */
export async function seal(value: unknown, keys: Pick<SyncKeys, 'keyHex' | 'vaultId'>): Promise<Sealed> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(keys.vaultId) }, await aesKey(keys.keyHex), enc.encode(JSON.stringify(value)));
  return { iv: toB64(iv), data: toB64(ct) };
}

export async function open<T = unknown>(sealed: Sealed, keys: Pick<SyncKeys, 'keyHex' | 'vaultId'>): Promise<T> {
  const pt = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromB64(sealed.iv), additionalData: enc.encode(keys.vaultId) },
    await aesKey(keys.keyHex),
    fromB64(sealed.data),
  );
  return JSON.parse(dec.decode(pt)) as T;
}

/** Mật khẩu ngẫu nhiên dễ gõ trên điện thoại: 5 nhóm × 4 ký tự (không có 0/O/1/l). ~100 bit. */
export function randomPassphrase(): string {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  while (s.length < 20) {
    // Bỏ các byte ≥ 248 (= 8 × 31) để mọi ký tự có xác suất như nhau.
    for (const x of globalThis.crypto.getRandomValues(new Uint8Array(32))) if (x < 248 && s.length < 20) s += A[x % A.length];
  }
  return s.match(/.{4}/g)!.join('-');
}
