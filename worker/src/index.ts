// Cloudflare Worker: lớp lưu trữ D1 cho handler.ts.
import { handle, type VaultRecord, type VaultStore } from './handler';

// Kiểu tối thiểu của D1 (đủ dùng, không cần @cloudflare/workers-types).
interface D1Result {
  meta: { changes: number };
}
interface D1Prepared {
  bind(...values: unknown[]): D1Prepared;
  first<T>(): Promise<T | null>;
  run(): Promise<D1Result>;
}
interface D1Database {
  prepare(sql: string): D1Prepared;
}

interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS?: string;
}

function d1Store(db: D1Database): VaultStore {
  return {
    async get(id) {
      const row = await db
        .prepare('SELECT version, updated_at AS updatedAt, iv, data FROM vaults WHERE id = ?')
        .bind(id)
        .first<VaultRecord>();
      return row ?? null;
    },
    async insert(id, r) {
      const res = await db
        .prepare('INSERT INTO vaults (id, version, updated_at, iv, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
        .bind(id, r.version, r.updatedAt, r.iv, r.data)
        .run();
      return res.meta.changes === 1;
    },
    async update(id, baseVersion, r) {
      // Nguyên tử: chỉ ghi khi phiên bản đang lưu đúng bằng baseVersion.
      const res = await db
        .prepare('UPDATE vaults SET version = ?, updated_at = ?, iv = ?, data = ? WHERE id = ? AND version = ?')
        .bind(r.version, r.updatedAt, r.iv, r.data, id, baseVersion)
        .run();
      return res.meta.changes === 1;
    },
  };
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, { store: d1Store(env.DB), allowedOrigins: env.ALLOWED_ORIGINS });
  },
};
