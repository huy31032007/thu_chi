// API đồng bộ: lưu khối dữ liệu ĐÃ MÃ HOÁ của từng kho. Máy chủ không có khoá giải mã.
//
//   GET  /health                 → { ok: true }
//   GET  /v1/vault/:id           → { version, updatedAt, iv, data } | 404
//   PUT  /v1/vault/:id           body { baseVersion, iv, data } → { version, updatedAt } | 409 + bản hiện tại
//
// Xác thực: header "Authorization: Bearer <token>", hợp lệ khi SHA-256(token) = id.
// Ghi có kiểm tra phiên bản (optimistic concurrency): chỉ ghi khi baseVersion khớp bản đang lưu.

export interface VaultRecord {
  version: number;
  updatedAt: string;
  iv: string;
  data: string;
}

export interface VaultStore {
  get(id: string): Promise<VaultRecord | null>;
  /** Tạo mới; false nếu đã tồn tại. */
  insert(id: string, rec: VaultRecord): Promise<boolean>;
  /** Ghi đè khi version đang lưu = baseVersion; false nếu không khớp. */
  update(id: string, baseVersion: number, rec: VaultRecord): Promise<boolean>;
}

export interface HandlerEnv {
  store: VaultStore;
  /** Danh sách origin cho phép, cách nhau bởi dấu phẩy; "*" = mọi origin. */
  allowedOrigins?: string;
  now?: () => Date;
}

export const MAX_BODY = 1_500_000; // ~1,5 MB
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

async function sha256Hex(s: string): Promise<string> {
  const bytes = new Uint8Array(s.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function cors(req: Request, env: HandlerEnv): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = (env.allowedOrigins ?? '*').split(',').map((s) => s.trim());
  const ok = allowed.includes('*') || allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? (allowed.includes('*') ? '*' : origin) : 'null',
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export async function handle(req: Request, env: HandlerEnv): Promise<Response> {
  const h = cors(req, env);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...h, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  const url = new URL(req.url);
  if (url.pathname === '/health') return json({ ok: true });

  const m = /^\/v1\/vault\/([0-9a-f]{64})$/.exec(url.pathname);
  if (!m) return json({ error: 'not_found' }, 404);
  const id = m[1];

  const token = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('Authorization') ?? '')?.[1];
  if (!token || (await sha256Hex(token)) !== id) return json({ error: 'unauthorized' }, 401);

  if (req.method === 'GET') {
    const rec = await env.store.get(id);
    return rec ? json(rec) : json({ error: 'not_found' }, 404);
  }

  if (req.method === 'PUT') {
    // Từ chối sớm theo Content-Length (không đọc cả khối lớn vào bộ nhớ); vẫn kiểm lại sau khi đọc.
    if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BODY) return json({ error: 'too_large' }, 413);
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json({ error: 'too_large' }, 413);
    let body: { baseVersion?: unknown; iv?: unknown; data?: unknown };
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: 'bad_json' }, 400);
    }
    const { baseVersion, iv, data } = body;
    if (!Number.isSafeInteger(baseVersion) || (baseVersion as number) < 0 || typeof iv !== 'string' || typeof data !== 'string' || !B64.test(iv) || !B64.test(data)) {
      return json({ error: 'bad_request' }, 400);
    }
    const rec: VaultRecord = { version: (baseVersion as number) + 1, updatedAt: (env.now?.() ?? new Date()).toISOString(), iv, data };
    const ok = baseVersion === 0 ? await env.store.insert(id, rec) : await env.store.update(id, baseVersion as number, rec);
    if (!ok) {
      const cur = await env.store.get(id);
      return json({ error: 'conflict', current: cur }, 409);
    }
    return json({ version: rec.version, updatedAt: rec.updatedAt });
  }

  return json({ error: 'method_not_allowed' }, 405);
}

