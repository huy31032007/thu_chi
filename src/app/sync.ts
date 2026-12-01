// Đồng bộ mã hoá đầu-cuối với backend Cloudflare (worker/). Offline-first:
// app luôn ghi vào máy trước; có mạng thì kéo bản trên máy chủ, gộp ba chiều, rồi đẩy lên.

import { deepEqual, merge3 } from '../core/merge3';
import { deriveKeys, fromHex, open, seal, sha256Hex, type SyncKeys } from './crypto';
import { NewerSchemaError, type AppState } from './migrate';

export interface SyncConfig {
  endpoint: string;
  vaultId: string;
  token: string;
  keyHex: string;
  /** Phiên bản máy chủ ở lần đồng bộ trước. */
  version: number;
  /** Dữ liệu ở lần đồng bộ trước (gốc để gộp ba chiều). */
  base: AppState | null;
  lastSyncAt?: string;
}

export type SyncStatus =
  | { kind: 'off' }
  | { kind: 'idle'; lastSyncAt?: string }
  | { kind: 'syncing'; lastSyncAt?: string }
  | { kind: 'offline'; lastSyncAt?: string }
  | { kind: 'error'; message: string; lastSyncAt?: string };

export interface RemoteRecord {
  version: number;
  updatedAt: string;
  iv: string;
  data: string;
}

export interface SyncDeps {
  getState: () => AppState;
  apply: (s: AppState) => void;
  migrate: (raw: unknown) => AppState;
  fetch: typeof fetch;
  load: () => Promise<SyncConfig | null>;
  save: (c: SyncConfig | null) => Promise<void>;
  now?: () => Date;
  /** Cho test: giảm số vòng PBKDF2. */
  iterations?: number;
}

/** Gộp ba chiều dữ liệu app: số dư & quỹ cộng dồn thay đổi của cả hai máy. */
export function mergeStates(base: AppState | null, local: AppState, remote: AppState): AppState {
  if (!base) return remote;
  return merge3(base, local, remote, { additive: ['balance', 'bufferSaved'], prefer: 'local' });
}

export interface LinkPayload {
  endpoint: string;
  keyHex: string;
  token: string;
  vaultId: string;
}

const b64url = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

/** Mã hoá thông tin kết nối thành chuỗi dùng trong link: "sync=…". */
export function encodeLink(p: LinkPayload): string {
  return 'sync=' + b64url(JSON.stringify({ v: 1, e: p.endpoint, k: p.keyHex, t: p.token }));
}

/** Đọc "#sync=…" (hoặc chuỗi sau dấu #). Trả null nếu không hợp lệ. */
export async function decodeLink(hash: string): Promise<LinkPayload | null> {
  const m = /(?:^|[#&])sync=([A-Za-z0-9_-]+)/.exec(hash);
  if (!m) return null;
  try {
    const o = JSON.parse(unb64url(m[1])) as { v?: number; e?: unknown; k?: unknown; t?: unknown };
    if (o.v !== 1 || typeof o.e !== 'string' || typeof o.k !== 'string' || typeof o.t !== 'string') return null;
    if (!/^https?:\/\/\S+$/.test(o.e) || !/^[0-9a-f]{64}$/.test(o.k) || !/^[0-9a-f]{64}$/.test(o.t)) return null;
    return { endpoint: o.e, keyHex: o.k, token: o.t, vaultId: await sha256Hex(fromHex(o.t)) };
  } catch {
    return null;
  }
}

export class SyncError extends Error {
  constructor(
    message: string,
    readonly code: 'network' | 'auth' | 'server' | 'decrypt' | 'conflict',
  ) {
    super(message);
  }
}

export class SyncEngine {
  private cfg: SyncConfig | null = null;
  private status: SyncStatus = { kind: 'off' };
  private running: Promise<void> | null = null;
  private again = false;
  private listeners = new Set<(s: SyncStatus) => void>();

  constructor(private deps: SyncDeps) {}

  async init(): Promise<void> {
    this.cfg = await this.deps.load();
    this.set(this.cfg ? { kind: 'idle', lastSyncAt: this.cfg.lastSyncAt } : { kind: 'off' });
  }

  get enabled(): boolean {
    return !!this.cfg;
  }
  get endpoint(): string | undefined {
    return this.cfg?.endpoint;
  }
  getStatus(): SyncStatus {
    return this.status;
  }
  subscribe(cb: (s: SyncStatus) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }
  private set(s: SyncStatus) {
    this.status = s;
    this.listeners.forEach((l) => l(s));
  }

  private url(endpoint: string, vaultId: string) {
    return `${endpoint.replace(/\/+$/, '')}/v1/vault/${vaultId}`;
  }

  private async request(endpoint: string, keys: Pick<SyncKeys, 'vaultId' | 'token'>, init: RequestInit = {}): Promise<Response> {
    let res: Response;
    try {
      res = await this.deps.fetch(this.url(endpoint, keys.vaultId), {
        ...init,
        headers: { Authorization: `Bearer ${keys.token}`, 'Content-Type': 'application/json' },
      });
    } catch {
      throw new SyncError('Không kết nối được máy chủ đồng bộ.', 'network');
    }
    if (res.status === 401) throw new SyncError('Máy chủ từ chối mật khẩu đồng bộ.', 'auth');
    if (res.status >= 500 || (res.status >= 400 && res.status !== 404 && res.status !== 409)) {
      throw new SyncError(`Máy chủ đồng bộ lỗi (${res.status}).`, 'server');
    }
    return res;
  }

  private async getRemote(endpoint: string, keys: SyncKeys): Promise<RemoteRecord | null> {
    const res = await this.request(endpoint, keys);
    if (res.status === 404) return null;
    return (await res.json()) as RemoteRecord;
  }

  private async decrypt(rec: RemoteRecord, keys: SyncKeys): Promise<AppState> {
    let raw: unknown;
    try {
      raw = await open(rec, keys);
    } catch {
      throw new SyncError('Không giải mã được dữ liệu đồng bộ.', 'decrypt');
    }
    // Giải mã được nhưng không đọc được (vd máy khác đã lên phiên bản app mới hơn): báo đúng lý do,
    // đừng để người dùng tưởng sai mật khẩu. Không ghi đè gì lên máy chủ.
    try {
      return this.deps.migrate(raw);
    } catch (e) {
      throw new SyncError(
        e instanceof NewerSchemaError ? 'Máy khác đã dùng phiên bản app mới hơn. Hãy tải lại trang để cập nhật app rồi đồng bộ lại.' : 'Dữ liệu đồng bộ không đúng định dạng.',
        'server',
      );
    }
  }

  /** Ghi lên máy chủ; trả về phiên bản mới hoặc bản hiện tại nếu xung đột. */
  private async put(endpoint: string, keys: SyncKeys, baseVersion: number, value: AppState): Promise<{ ok: true; version: number } | { ok: false; current: RemoteRecord | null }> {
    const sealed = await seal(value, keys);
    const res = await this.request(endpoint, keys, { method: 'PUT', body: JSON.stringify({ baseVersion, ...sealed }) });
    const body = await res.json();
    if (res.status === 409) return { ok: false, current: (body as { current: RemoteRecord | null }).current };
    return { ok: true, version: (body as { version: number }).version };
  }

  // ───────────── Thiết lập ─────────────

  /** Bước 1: suy khoá từ mật khẩu và xem máy chủ đã có dữ liệu chưa. */
  async probe(endpoint: string, passphrase: string): Promise<{ keys: SyncKeys; remote: RemoteRecord | null }> {
    return this.probeKeys(endpoint, await deriveKeys(passphrase, this.deps.iterations));
  }

  /** Như probe nhưng dùng khoá có sẵn (kết nối từ link). */
  async probeKeys(endpoint: string, keys: SyncKeys): Promise<{ keys: SyncKeys; remote: RemoteRecord | null }> {
    const remote = await this.getRemote(endpoint, keys);
    if (remote) await this.decrypt(remote, keys); // kiểm tra giải mã được trước khi dùng
    return { keys, remote };
  }

  /** Nội dung link kết nối cho máy khác (chỉ dùng trong phần sau dấu #). Null nếu chưa bật đồng bộ. */
  exportLink(): string | null {
    return this.cfg ? encodeLink({ endpoint: this.cfg.endpoint, keyHex: this.cfg.keyHex, token: this.cfg.token, vaultId: this.cfg.vaultId }) : null;
  }

  /**
   * Bước 2: bật đồng bộ.
   * - "download": thay dữ liệu máy này bằng dữ liệu trên máy chủ.
   * - "upload": ghi dữ liệu máy này lên (tạo kho mới hoặc thay dữ liệu trên máy chủ).
   */
  async enable(endpoint: string, keys: SyncKeys, remote: RemoteRecord | null, mode: 'download' | 'upload'): Promise<void> {
    const now = (this.deps.now?.() ?? new Date()).toISOString();
    if (mode === 'download') {
      if (!remote) throw new SyncError('Máy chủ chưa có dữ liệu.', 'server');
      const st = await this.decrypt(remote, keys);
      this.deps.apply(st);
      this.cfg = { endpoint, ...keys, version: remote.version, base: st, lastSyncAt: now };
    } else {
      const local = this.deps.getState();
      const r = await this.put(endpoint, keys, remote?.version ?? 0, local);
      if (!r.ok) throw new SyncError('Máy khác vừa ghi dữ liệu. Hãy thử lại.', 'conflict');
      this.cfg = { endpoint, ...keys, version: r.version, base: local, lastSyncAt: now };
    }
    await this.deps.save(this.cfg);
    this.set({ kind: 'idle', lastSyncAt: now });
  }

  async disable(): Promise<void> {
    this.cfg = null;
    await this.deps.save(null);
    this.set({ kind: 'off' });
  }

  // ───────────── Đồng bộ ─────────────

  /** Đồng bộ ngay; gọi chồng lúc đang chạy thì chạy thêm một lượt sau. */
  syncNow(): Promise<void> {
    if (!this.cfg) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.cycle();
      } while (this.again && this.cfg);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async cycle(): Promise<void> {
    const cfg = this.cfg;
    if (!cfg) return;
    const last = cfg.lastSyncAt;
    this.set({ kind: 'syncing', lastSyncAt: last });
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const remote = await this.getRemote(cfg.endpoint, cfg);
        let local = this.deps.getState();
        if (remote && remote.version !== cfg.version) {
          const remoteState = await this.decrypt(remote, cfg);
          const merged = this.deps.migrate(mergeStates(cfg.base, local, remoteState));
          if (!deepEqual(merged, local)) this.deps.apply(merged);
          cfg.base = remoteState;
          cfg.version = remote.version;
          local = merged;
        }
        if (remote && deepEqual(local, cfg.base)) break; // không có gì để đẩy
        const r = await this.put(cfg.endpoint, cfg, remote ? cfg.version : 0, local);
        if (!r.ok) continue; // máy khác vừa ghi → kéo về gộp lại
        cfg.version = r.version;
        cfg.base = local;
        break;
      }
      cfg.lastSyncAt = (this.deps.now?.() ?? new Date()).toISOString();
      await this.deps.save(cfg);
      this.set({ kind: 'idle', lastSyncAt: cfg.lastSyncAt });
    } catch (e) {
      const err = e instanceof SyncError ? e : new SyncError('Đồng bộ lỗi.', 'server');
      this.set(err.code === 'network' ? { kind: 'offline', lastSyncAt: last } : { kind: 'error', message: err.message, lastSyncAt: last });
    }
  }
}
