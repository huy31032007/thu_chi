import { describe, expect, it } from 'vitest';
import { deriveKeys, open, randomPassphrase, seal } from '../src/app/crypto';
import { emptyState, migrate, type AppState } from '../src/app/migrate';
import { decodeLink, encodeLink, mergeStates, SyncEngine, type SyncConfig } from '../src/app/sync';
import { deepEqual, merge3 } from '../src/core/merge3';
import { makePlanItem } from '../src/core/plan';
import { applyPayment, makePayment, makeStudent, makeTeachSession, planCollect } from '../src/core/teaching';
import { handle, type VaultRecord, type VaultStore } from '../worker/src/handler';

const IT = 1000; // giảm vòng PBKDF2 cho test nhanh

function memoryStore(): VaultStore & { rows: Map<string, VaultRecord> } {
  const rows = new Map<string, VaultRecord>();
  return {
    rows,
    get: async (id) => rows.get(id) ?? null,
    insert: async (id, r) => (rows.has(id) ? false : (rows.set(id, r), true)),
    update: async (id, base, r) => (rows.get(id)?.version === base ? (rows.set(id, r), true) : false),
  };
}

const ORIGIN = 'https://sync.test';
function serverFetch(store: VaultStore): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => handle(new Request(String(input), init), { store })) as typeof fetch;
}

function device(store: VaultStore, initial: AppState) {
  let st = initial;
  let cfg: SyncConfig | null = null;
  const engine = new SyncEngine({
    getState: () => st,
    apply: (s) => (st = s),
    migrate,
    fetch: serverFetch(store),
    load: async () => cfg,
    save: async (c) => void (cfg = c ? structuredClone(c) : null),
    iterations: IT,
  });
  return {
    engine,
    get: () => st,
    set: (fn: (s: AppState) => AppState) => (st = fn(st)),
  };
}

const item = (id: string, text: string, amount: number) =>
  makePlanItem({ section: 'expense', sourceText: text, label: text.split(' ')[0], unitAmount: amount, quantity: 1, amount }, id);

describe('merge3', () => {
  it('lấy bên đã đổi; cả hai đổi khác khoá thì gộp', () => {
    const b = { a: 1, b: 1 };
    expect(merge3(b, { a: 2, b: 1 }, { a: 1, b: 3 })).toEqual({ a: 2, b: 3 });
  });
  it('mảng theo id: thêm ở cả hai máy, xoá ở một máy', () => {
    const b = [{ id: 'x', v: 1 }, { id: 'y', v: 1 }];
    const l = [{ id: 'x', v: 1 }, { id: 'y', v: 1 }, { id: 'l', v: 1 }];
    const r = [{ id: 'y', v: 2 }, { id: 'r', v: 1 }]; // xoá x, sửa y, thêm r
    expect(merge3(b, l, r)).toEqual([{ id: 'y', v: 2 }, { id: 'r', v: 1 }, { id: 'l', v: 1 }]);
  });
  it('xoá vs sửa → giữ bản sửa', () => {
    expect(merge3([{ id: 'x', v: 1 }], [], [{ id: 'x', v: 2 }])).toEqual([{ id: 'x', v: 2 }]);
  });
  it('cộng dồn số dư', () => {
    expect(merge3({ balance: 1000 }, { balance: 955 }, { balance: 2600 }, { additive: ['balance'] })).toEqual({ balance: 2555 });
  });
  it('xung đột cùng giá trị → ưu tiên theo prefer', () => {
    expect(merge3({ n: 'a' }, { n: 'b' }, { n: 'c' })).toEqual({ n: 'b' });
    expect(merge3({ n: 'a' }, { n: 'b' }, { n: 'c' }, { prefer: 'remote' })).toEqual({ n: 'c' });
  });
});

describe('crypto', () => {
  it('cùng mật khẩu → cùng kho/khoá; mật khẩu khác → khác', async () => {
    const a = await deriveKeys('mat-khau-dong-bo', IT);
    const b = await deriveKeys('  mat-khau-dong-bo ', IT);
    const c = await deriveKeys('mat-khau-khac-123', IT);
    expect(a).toEqual(b);
    expect(a.vaultId).not.toBe(c.vaultId);
    expect(a.vaultId).toMatch(/^[0-9a-f]{64}$/);
  });
  it('mã hoá rồi giải mã; sai khoá hoặc đổi kho thì không mở được', async () => {
    const k = await deriveKeys('mat-khau-dong-bo', IT);
    const sealed = await seal({ x: 'tiền ₫' }, k);
    expect(sealed.data).not.toContain('ti');
    expect(await open(sealed, k)).toEqual({ x: 'tiền ₫' });
    const other = await deriveKeys('mat-khau-khac-123', IT);
    await expect(open(sealed, other)).rejects.toThrow();
    await expect(open(sealed, { ...k, vaultId: other.vaultId })).rejects.toThrow();
  });
  it('mật khẩu ngẫu nhiên: 5 nhóm × 4 ký tự', () => {
    expect(randomPassphrase()).toMatch(/^([a-z2-9]{4}-){4}[a-z2-9]{4}$/);
  });
});

describe('worker handler', () => {
  it('xác thực, tạo, xung đột phiên bản, cập nhật', async () => {
    const store = memoryStore();
    const f = serverFetch(store);
    const k = await deriveKeys('mat-khau-dong-bo', IT);
    const url = `${ORIGIN}/v1/vault/${k.vaultId}`;
    const auth = { Authorization: `Bearer ${k.token}` };
    expect((await f(url)).status).toBe(401);
    expect((await f(url, { headers: { Authorization: `Bearer ${'0'.repeat(64)}` } })).status).toBe(401);
    expect((await f(url, { headers: auth })).status).toBe(404);
    const put = (baseVersion: number) => f(url, { method: 'PUT', headers: auth, body: JSON.stringify({ baseVersion, iv: 'AAAA', data: 'QkJC' }) });
    expect(await (await put(0)).json()).toMatchObject({ version: 1 });
    expect((await put(0)).status).toBe(409);
    const ok = await put(1);
    expect(ok.status).toBe(200);
    const conflict = await put(1);
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).current.version).toBe(2);
    expect((await f(url, { method: 'PUT', headers: auth, body: '{"baseVersion":2,"iv":"<x>","data":"y"}' })).status).toBe(400);
    expect((await f(`${ORIGIN}/health`)).status).toBe(200);
    expect((await f(url, { method: 'OPTIONS' })).headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
  it('máy chủ chỉ thấy dữ liệu đã mã hoá', async () => {
    const store = memoryStore();
    const a = device(store, { ...emptyState(), balance: 777_000 });
    const { keys, remote } = await a.engine.probe(ORIGIN, 'mat-khau-dong-bo');
    await a.engine.enable(ORIGIN, keys, remote, 'upload');
    const row = [...store.rows.values()][0];
    expect(row.data).not.toMatch(/777000|balance|months/);
  });
});

describe('Đồng bộ 2 máy (máy tính ↔ điện thoại)', () => {
  const PASS = 'abcd-efgh-jkmn-pqrs-tuvw';

  async function setup() {
    const store = memoryStore();
    const base: AppState = {
      ...emptyState(),
      balance: 1_000_000,
      balanceSetAt: '2026-12-01',
      months: { '2026-12': { id: '2026-12', items: [item('claude', 'claude 600', 600_000)] } },
    };
    const pc = device(store, base);
    const p1 = await pc.engine.probe(ORIGIN, PASS);
    expect(p1.remote).toBeNull();
    await pc.engine.enable(ORIGIN, p1.keys, null, 'upload');

    const phone = device(store, emptyState());
    const p2 = await phone.engine.probe(ORIGIN, PASS);
    expect(p2.remote?.version).toBe(1);
    await phone.engine.enable(ORIGIN, p2.keys, p2.remote, 'download');
    expect(deepEqual(phone.get(), pc.get())).toBe(true);
    return { store, pc, phone };
  }

  it('điện thoại tải về đúng dữ liệu máy tính', async () => {
    const { phone } = await setup();
    expect(phone.get().balance).toBe(1_000_000);
    expect(phone.get().months['2026-12'].items[0].label).toBe('claude');
  });

  it('hai máy cùng sửa lúc offline → gộp đủ cả hai, số dư cộng dồn', async () => {
    const { pc, phone } = await setup();
    // Máy tính: thêm khoản xăng, nhận 1.600k (số dư +1.600k)
    pc.set((s) => ({
      ...s,
      balance: s.balance + 1_600_000,
      months: { '2026-12': { ...s.months['2026-12'], items: [...s.months['2026-12'].items, item('xang', 'xăng 130x4', 520_000)] } },
    }));
    // Điện thoại: chi nhanh 45k (số dư −45k), đổi mức giữ lại
    phone.set((s) => ({
      ...s,
      balance: s.balance - 45_000,
      ledger: [...s.ledger, { kind: 'expense', id: 'cafe', date: '2026-12-01', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45k' }],
      settings: { ...s.settings, floor: 300_000 },
    }));
    await pc.engine.syncNow();
    await phone.engine.syncNow();
    await pc.engine.syncNow();
    for (const d of [pc, phone]) {
      const s = d.get();
      expect(s.balance).toBe(1_000_000 + 1_600_000 - 45_000);
      expect(s.months['2026-12'].items.map((i) => i.id)).toEqual(['claude', 'xang']);
      expect(s.ledger.map((e) => e.id)).toEqual(['cafe']);
      expect(s.settings.floor).toBe(300_000);
    }
    expect(deepEqual(pc.get(), phone.get())).toBe(true);
    expect(pc.engine.getStatus().kind).toBe('idle');
  });

  it('xoá ở một máy được đồng bộ sang máy kia', async () => {
    const { pc, phone } = await setup();
    phone.set((s) => ({ ...s, months: { '2026-12': { ...s.months['2026-12'], items: [] } } }));
    await phone.engine.syncNow();
    await pc.engine.syncNow();
    expect(pc.get().months['2026-12'].items).toEqual([]);
  });

  it('không đổi gì → không ghi thêm phiên bản', async () => {
    const { store, pc, phone } = await setup();
    await pc.engine.syncNow();
    await phone.engine.syncNow();
    expect([...store.rows.values()][0].version).toBe(1);
  });

  it('mất mạng → trạng thái offline, dữ liệu máy không đổi', async () => {
    const store = memoryStore();
    const a = device(store, emptyState());
    const { keys } = await a.engine.probe(ORIGIN, PASS);
    await a.engine.enable(ORIGIN, keys, null, 'upload');
    (a.engine as unknown as { deps: { fetch: typeof fetch } }).deps.fetch = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    a.set((s) => ({ ...s, balance: 5 }));
    await a.engine.syncNow();
    expect(a.engine.getStatus().kind).toBe('offline');
    expect(a.get().balance).toBe(5);
  });

  it('máy chủ có dữ liệu từ phiên bản app mới hơn → báo cập nhật app, không báo sai mật khẩu, không ghi đè', async () => {
    const { store, pc, phone } = await setup();
    const keys = await deriveKeys(PASS, IT);
    const row = [...store.rows.entries()][0];
    const sealed = await seal({ ...pc.get(), schemaVersion: 999 }, keys);
    store.rows.set(row[0], { ...row[1], ...sealed, version: row[1].version + 1 });
    phone.set((s) => ({ ...s, balance: 1 }));
    await phone.engine.syncNow();
    const st = phone.engine.getStatus();
    expect(st.kind).toBe('error');
    expect(st.kind === 'error' && st.message).toMatch(/phiên bản app mới hơn/);
    expect([...store.rows.values()][0].version).toBe(row[1].version + 1);
    expect(phone.get().balance).toBe(1);
  });

  it('hai máy cùng ghi buổi dạy lúc offline → giữ đủ buổi của cả hai; không lưu sessionsDone', async () => {
    const { pc, phone } = await setup();
    const log = (id: string) => ({ id, itemId: 'claude', monthId: '2026-12', date: '2026-12-01', count: 1 });
    pc.set((s) => ({ ...s, sessions: [...s.sessions, log('p1')] }));
    phone.set((s) => ({ ...s, sessions: [...s.sessions, log('m1'), log('m2')] }));
    await pc.engine.syncNow();
    await phone.engine.syncNow();
    await pc.engine.syncNow();
    for (const d of [pc, phone]) expect(d.get().sessions.map((l) => l.id).sort()).toEqual(['m1', 'm2', 'p1']);
    expect(JSON.stringify(pc.get())).not.toMatch(/sessionsDone/);
  });

  // Mô phỏng thao tác "thu tiền" của state.ts ở mức dữ liệu thuần (không đụng store toàn cục).
  const collect = (s: AppState, studentId: string, sessionIds: string[], payId: string, date: string): AppState => {
    const plan = planCollect(s.teachSessions, studentId, sessionIds);
    if (!plan.ok) throw new Error(plan.message);
    const entryId = `e-${payId}`;
    const pay = makePayment(payId, studentId, date, plan, entryId);
    return {
      ...s,
      ledger: [...s.ledger, { kind: 'income', id: entryId, date, monthId: '2026-12', amount: plan.amount, label: 'Đi dạy' }],
      balance: s.balance + plan.amount,
      teachSessions: applyPayment(s.teachSessions, pay),
      teachPayments: [...s.teachPayments, pay],
    };
  };
  const withStudent = async () => {
    const st = makeStudent('st-an', 'An', 160_000, '2026-12-01');
    const base = { ...emptyState(), balance: 1_000_000, balanceSetAt: '2026-12-01', students: [st], teachSessions: [makeTeachSession('t0', st, '2026-12-01')] };
    const store = memoryStore();
    const pc = device(store, base);
    const p1 = await pc.engine.probe(ORIGIN, PASS);
    await pc.engine.enable(ORIGIN, p1.keys, null, 'upload');
    const phone = device(store, emptyState());
    const p2 = await phone.engine.probe(ORIGIN, PASS);
    await phone.engine.enable(ORIGIN, p2.keys, p2.remote, 'download');
    return { st, pc, phone };
  };
  const settle = async (a: { engine: SyncEngine }, b: { engine: SyncEngine }) => {
    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();
  };

  it('Đi dạy: hai máy thêm học sinh và ghi buổi lúc offline → giữ đủ cả hai', async () => {
    const { st, pc, phone } = await withStudent();
    const bao = makeStudent('st-bao', 'Bảo', 200_000, '2026-12-02');
    pc.set((s) => ({ ...s, teachSessions: [...s.teachSessions, makeTeachSession('t-pc', st, '2026-12-03')] }));
    phone.set((s) => ({
      ...s,
      students: [...s.students, bao],
      teachSessions: [...s.teachSessions, makeTeachSession('t-ph1', st, '2026-12-04'), makeTeachSession('t-ph2', bao, '2026-12-04', 'dạy bù')],
    }));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      expect(d.get().students.map((x) => x.id).sort()).toEqual(['st-an', 'st-bao']);
      expect(d.get().teachSessions.map((x) => x.id).sort()).toEqual(['t-pc', 't-ph1', 't-ph2', 't0']);
    }
  });

  it('Đi dạy: hai máy thu hai buổi KHÁC nhau → số dư cộng dồn đúng, mỗi buổi gắn đúng lần thu của nó', async () => {
    const { pc, phone } = await withStudent();
    const bao = makeStudent('st-bao', 'Bảo', 200_000, '2026-12-02'); // đơn giá khác để hai khoản cộng vào số dư khác nhau
    pc.set((s) => ({ ...s, students: [...s.students, bao], teachSessions: [...s.teachSessions, makeTeachSession('t1', bao, '2026-12-02')] }));
    await settle(pc, phone);
    pc.set((s) => collect(s, 'st-an', ['t0'], 'pay-pc', '2026-12-05'));
    phone.set((s) => collect(s, 'st-bao', ['t1'], 'pay-ph', '2026-12-05'));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      const x = d.get();
      expect(x.balance).toBe(1_000_000 + 160_000 + 200_000);
      expect(x.teachPayments.map((p) => p.id).sort()).toEqual(['pay-pc', 'pay-ph']);
      expect(x.ledger.filter((e) => e.kind === 'income')).toHaveLength(2);
      expect(Object.fromEntries(x.teachSessions.map((t) => [t.id, t.paymentId]))).toEqual({ t0: 'pay-pc', t1: 'pay-ph' });
    }
  });

  it('Đi dạy: một máy thu, máy kia thêm buổi mới → buổi mới còn "chưa thu", buổi đã thu giữ nguyên', async () => {
    const { st, pc, phone } = await withStudent();
    pc.set((s) => collect(s, 'st-an', ['t0'], 'pay-pc', '2026-12-05'));
    phone.set((s) => ({ ...s, teachSessions: [...s.teachSessions, makeTeachSession('t-new', st, '2026-12-06')] }));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      expect(d.get().balance).toBe(1_160_000);
      const by = Object.fromEntries(d.get().teachSessions.map((t) => [t.id, t.paymentId]));
      expect(by).toEqual({ t0: 'pay-pc', 't-new': undefined });
    }
  });

  it('mergeStates khi chưa có gốc → dùng bản máy chủ', () => {
    const r = { ...emptyState(), balance: 9 };
    expect(mergeStates(null, emptyState(), r)).toBe(r);
  });
});

describe('Link kết nối', () => {
  it('mã hoá/giải mã khứ hồi; link hỏng bị từ chối', async () => {
    const k = await deriveKeys('mat-khau-dong-bo', IT);
    const part = encodeLink({ endpoint: ORIGIN, keyHex: k.keyHex, token: k.token, vaultId: k.vaultId });
    expect(part).toMatch(/^sync=[A-Za-z0-9_-]+$/);
    expect(part).not.toContain('mat-khau');
    const back = await decodeLink('#' + part);
    expect(back).toEqual({ endpoint: ORIGIN, keyHex: k.keyHex, token: k.token, vaultId: k.vaultId });
    expect(await decodeLink('#hom-nay')).toBeNull();
    expect(await decodeLink('#sync=@@@')).toBeNull();
    expect(await decodeLink('#sync=' + btoa('{"v":1,"e":"ftp://x","k":"1","t":"2"}'))).toBeNull();
  });

  it('máy thứ hai kết nối bằng link, không cần mật khẩu, tải đúng dữ liệu', async () => {
    const store = memoryStore();
    const pc = device(store, { ...emptyState(), balance: 4_321_000 });
    const { keys } = await pc.engine.probe(ORIGIN, 'abcd-efgh-jkmn-pqrs-tuvw');
    await pc.engine.enable(ORIGIN, keys, null, 'upload');
    const link = await decodeLink('#' + pc.engine.exportLink()!);
    const phone = device(store, emptyState());
    const { keys: k2, remote } = await phone.engine.probeKeys(link!.endpoint, link!);
    await phone.engine.enable(link!.endpoint, k2, remote, 'download');
    expect(phone.get().balance).toBe(4_321_000);
    phone.set((s) => ({ ...s, balance: s.balance - 1000 }));
    await phone.engine.syncNow();
    await pc.engine.syncNow();
    expect(pc.get().balance).toBe(4_320_000);
  });

  it('chưa bật đồng bộ thì không có link', () => {
    expect(device(memoryStore(), emptyState()).engine.exportLink()).toBeNull();
  });
});
