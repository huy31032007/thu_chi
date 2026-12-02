import { describe, expect, it } from 'vitest';
import { deriveKeys, open, randomPassphrase, seal } from '../src/app/crypto';
import { emptyState, migrate, type AppState } from '../src/app/migrate';
import { decodeLink, encodeLink, mergeStates, SyncEngine, type SyncConfig } from '../src/app/sync';
import { deepEqual, merge3 } from '../src/core/merge3';
import { makePlanItem } from '../src/core/plan';
import { entryLedgerId, makeEntry } from '../src/core/entries';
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
    expect(sealed.data).not.toContain('tiền');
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
    const big = JSON.stringify({ baseVersion: 2, iv: 'AAAA', data: 'A'.repeat(1_600_000) });
    expect((await f(url, { method: 'PUT', headers: auth, body: big })).status).toBe(413);
    expect((await f(url, { method: 'PUT', headers: { ...auth, 'Content-Length': '99999999' }, body: '{}' })).status).toBe(413);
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

  // Mô phỏng thao tác buổi con của state.ts ở mức dữ liệu thuần (không đụng store toàn cục).
  const IT_ID = 'dayan';
  const teachItem = (): AppState['months'][string]['items'][number] => ({
    ...makePlanItem({ section: 'income', sourceText: 'Dạy An', label: 'Dạy An', unitAmount: 160_000, quantity: 1, amount: 0 }, IT_ID),
    groupId: 'thu-co-dinh',
    dateRule: { kind: 'none' },
    tracksEntries: true,
  });
  const addEntry = (s: AppState, id: string, amount: number, received = false, at = '2026-12-05'): AppState => {
    const e = { ...makeEntry(id, IT_ID, '2026-12', '2026-12-02', amount), ...(received ? { received: true, receivedAt: at } : {}) };
    const next = { ...s, entries: [...s.entries, e] };
    return received
      ? { ...next, balance: next.balance + amount, ledger: [...next.ledger, { kind: 'income', id: entryLedgerId(id), date: at, monthId: '2026-12', amount, label: 'Dạy An' }] }
      : next;
  };
  const setReceived = (s: AppState, id: string, on: boolean, at = '2026-12-05'): AppState => {
    const e = s.entries.find((x) => x.id === id)!;
    const lid = entryLedgerId(id);
    if (on) {
      if (s.ledger.some((l) => l.id === lid)) return s;
      return {
        ...s,
        entries: s.entries.map((x) => (x.id === id ? { ...x, received: true, receivedAt: at } : x)),
        balance: s.balance + e.amount,
        ledger: [...s.ledger, { kind: 'income', id: lid, date: at, monthId: '2026-12', amount: e.amount, label: 'Dạy An' }],
      };
    }
    return { ...s, entries: s.entries.map((x) => (x.id === id ? { ...x, received: false, receivedAt: undefined } : x)), balance: s.balance - e.amount, ledger: s.ledger.filter((l) => l.id !== lid) };
  };
  const withItem = async () => {
    const base = {
      ...emptyState(),
      balance: 1_000_000,
      balanceSetAt: '2026-12-01',
      months: { '2026-12': { id: '2026-12', items: [teachItem()] } },
    };
    const store = memoryStore();
    const pc = device(store, addEntry(base, 'e0', 160_000));
    const p1 = await pc.engine.probe(ORIGIN, PASS);
    await pc.engine.enable(ORIGIN, p1.keys, null, 'upload');
    const phone = device(store, emptyState());
    const p2 = await phone.engine.probe(ORIGIN, PASS);
    await phone.engine.enable(ORIGIN, p2.keys, p2.remote, 'download');
    return { pc, phone };
  };
  const settle = async (a: { engine: SyncEngine }, b: { engine: SyncEngine }) => {
    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();
  };
  const ents = (s: AppState) => s.ledger.filter((l) => l.id.startsWith('ent:')).map((l) => l.id).sort();

  it('Buổi con: hai máy thêm buổi khác nhau lúc offline → giữ đủ cả hai, hai máy giống hệt', async () => {
    const { pc, phone } = await withItem();
    pc.set((s) => addEntry(s, 'e-pc', 100_000));
    phone.set((s) => addEntry(addEntry(s, 'e-ph1', 120_000), 'e-ph2', 130_000));
    await settle(pc, phone);
    for (const d of [pc, phone]) expect(d.get().entries.map((e) => e.id).sort()).toEqual(['e-pc', 'e-ph1', 'e-ph2', 'e0']);
    expect(deepEqual(pc.get(), phone.get())).toBe(true);
  });

  it('Buổi con: hai máy cùng tích MỘT buổi → chỉ cộng tiền một lần', async () => {
    const { pc, phone } = await withItem();
    pc.set((s) => setReceived(s, 'e0', true, '2026-12-05'));
    phone.set((s) => setReceived(s, 'e0', true, '2026-12-06'));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      expect(d.get().balance).toBe(1_160_000);
      expect(ents(d.get())).toEqual(['ent:e0']);
      expect(d.get().entries[0].received).toBe(true);
    }
    expect(deepEqual(pc.get(), phone.get())).toBe(true);
  });

  it('Buổi con: hai máy tích hai buổi KHÁC nhau → số dư cộng dồn đúng (+160k +200k)', async () => {
    const { pc, phone } = await withItem();
    pc.set((s) => addEntry(s, 'e1', 200_000));
    await settle(pc, phone);
    pc.set((s) => setReceived(s, 'e0', true));
    phone.set((s) => setReceived(s, 'e1', true));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      expect(d.get().balance).toBe(1_000_000 + 360_000);
      expect(ents(d.get())).toEqual(['ent:e0', 'ent:e1']);
    }
  });

  it('Buổi con: máy A tích, máy B sửa số tiền → bút toán và số dư theo số tiền mới', async () => {
    const { pc, phone } = await withItem();
    pc.set((s) => setReceived(s, 'e0', true));
    phone.set((s) => ({ ...s, entries: s.entries.map((e) => (e.id === 'e0' ? { ...e, amount: 150_000 } : e)) }));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      const x = d.get();
      expect(x.entries[0]).toMatchObject({ received: true, amount: 150_000 });
      const l = x.ledger.find((e) => e.id === 'ent:e0');
      expect(l).toMatchObject({ kind: 'income', amount: 150_000 });
      expect(x.balance).toBe(1_150_000);
    }
  });

  it('Buổi con: máy A xoá buổi đã nhận, máy B không đụng → buổi và tiền cùng mất ở cả hai', async () => {
    const { pc, phone } = await withItem();
    pc.set((s) => setReceived(s, 'e0', true));
    await settle(pc, phone);
    pc.set((s) => ({ ...s, entries: [], ledger: s.ledger.filter((l) => l.id !== 'ent:e0'), balance: s.balance - 160_000 }));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      expect(d.get().entries).toEqual([]);
      expect(ents(d.get())).toEqual([]);
      expect(d.get().balance).toBe(1_000_000);
    }
  });

  it('Buổi con: máy A xoá buổi đã nhận, máy B sửa ghi chú → giữ bản sửa, tiền vẫn nhất quán với buổi', async () => {
    const { pc, phone } = await withItem();
    pc.set((s) => setReceived(s, 'e0', true));
    await settle(pc, phone);
    pc.set((s) => ({ ...s, entries: [], ledger: s.ledger.filter((l) => l.id !== 'ent:e0'), balance: s.balance - 160_000 }));
    phone.set((s) => ({ ...s, entries: s.entries.map((e) => ({ ...e, note: 'dạy bù' })) }));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      const x = d.get();
      const hasEntry = x.entries.some((e) => e.id === 'e0');
      expect(ents(x)).toEqual(hasEntry ? ['ent:e0'] : []);
      expect(x.balance).toBe(hasEntry ? 1_160_000 : 1_000_000);
    }
    expect(deepEqual(pc.get(), phone.get())).toBe(true);
  });

  it('Buổi con: một máy tích, máy kia bỏ tích (đã nhận từ trước) → hai máy giống hệt, tiền khớp buổi', async () => {
    const { pc, phone } = await withItem();
    pc.set((s) => setReceived(s, 'e0', true));
    await settle(pc, phone);
    pc.set((s) => setReceived(s, 'e0', false));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      expect(d.get().entries[0].received).toBe(false);
      expect(ents(d.get())).toEqual([]);
      expect(d.get().balance).toBe(1_000_000);
    }
  });

  it('Buổi con: khoản thu bị xoá ở một máy, máy kia thêm buổi cho khoản đó → buổi mồ côi và tiền của nó bị gỡ', async () => {
    const { pc, phone } = await withItem();
    pc.set((s) => ({ ...s, months: { '2026-12': { id: '2026-12', items: [] } }, entries: [] }));
    phone.set((s) => addEntry(s, 'e-late', 90_000, true));
    await settle(pc, phone);
    for (const d of [pc, phone]) {
      expect(d.get().entries).toEqual([]);
      expect(ents(d.get())).toEqual([]);
      expect(d.get().balance).toBe(1_000_000);
    }
  });

  it('hai máy cùng chi nhanh 45k (hai bút toán khác nhau) → trừ đủ 90k', async () => {
    const { pc, phone } = await setup();
    const cafe = (id: string) => (s: AppState): AppState => ({
      ...s,
      balance: s.balance - 45_000,
      ledger: [...s.ledger, { kind: 'expense', id, date: '2026-12-01', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45k' }],
    });
    pc.set(cafe('c-pc'));
    phone.set(cafe('c-ph'));
    await pc.engine.syncNow();
    await phone.engine.syncNow();
    await pc.engine.syncNow();
    for (const d of [pc, phone]) expect(d.get().balance).toBe(1_000_000 - 90_000);
  });

  it('hai máy cùng đánh dấu MỘT khoản đã trả → chỉ trừ một lần', async () => {
    const { pc, phone } = await setup();
    const occ = '2026-12:claude:0';
    const pay = (s: AppState): AppState => ({ ...s, status: { ...s.status, [occ]: { state: 'done', amount: 600_000, at: '2026-12-01' } }, balance: s.balance - 600_000 });
    pc.set(pay);
    phone.set((s) => ({ ...pay(s), ledger: [{ kind: 'expense', id: 'x', date: '2026-12-01', monthId: '2026-12', amount: 5_000, label: 'gửi xe', sourceText: 'gửi xe 5' }], balance: pay(s).balance - 5_000 }));
    await pc.engine.syncNow();
    await phone.engine.syncNow();
    await pc.engine.syncNow();
    for (const d of [pc, phone]) expect(d.get().balance).toBe(1_000_000 - 600_000 - 5_000);
  });

  it('lần ghi tới máy chủ nhưng mất phản hồi, rồi máy ghi thêm → không cộng đôi', async () => {
    const { store, pc, phone } = await setup();
    const deps = (pc.engine as unknown as { deps: { fetch: typeof fetch } }).deps;
    const real = deps.fetch;
    // Máy chủ nhận PUT nhưng mạng rớt trước khi phản hồi về máy.
    deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await real(input, init);
      if (init?.method === 'PUT') throw new TypeError('mất mạng');
      return res;
    }) as typeof fetch;
    pc.set((s) => ({ ...s, balance: s.balance + 1_600_000, ledger: [{ kind: 'income', id: 'luong', date: '2026-12-01', monthId: '2026-12', amount: 1_600_000, label: 'thưởng' }] }));
    await pc.engine.syncNow();
    expect(pc.engine.getStatus().kind).toBe('offline');
    expect([...store.rows.values()][0].version).toBe(2); // đã lên máy chủ
    deps.fetch = real;
    pc.set((s) => ({ ...s, balance: s.balance - 45_000, ledger: [...s.ledger, { kind: 'expense', id: 'cafe', date: '2026-12-01', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45' }] }));
    await pc.engine.syncNow();
    await phone.engine.syncNow();
    for (const d of [pc, phone]) expect(d.get().balance).toBe(1_000_000 + 1_600_000 - 45_000);
  });

  it('máy khác ghi chen ở mọi lượt thử → báo lỗi, không báo đã đồng bộ; hết chen thì lần sau đẩy được', async () => {
    const { store, pc } = await setup();
    const before = pc.engine.getStatus();
    const realUpdate = store.update;
    // Mỗi lần máy này ghi, "máy khác" vừa ghi trước một bản (cùng dữ liệu, phiên bản mới hơn).
    store.update = async (id) => {
      const cur = store.rows.get(id)!;
      store.rows.set(id, { ...cur, version: cur.version + 1 });
      return false;
    };
    pc.set((s) => ({ ...s, balance: s.balance - 45_000, ledger: [{ kind: 'expense', id: 'cafe', date: '2026-12-01', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45' }] }));
    await pc.engine.syncNow();
    const st = pc.engine.getStatus();
    expect(st.kind).toBe('error');
    expect(st.kind !== 'off' && st.lastSyncAt).toBe(before.kind !== 'off' && before.lastSyncAt);
    store.update = realUpdate;
    await pc.engine.syncNow();
    expect(pc.engine.getStatus().kind).toBe('idle');
    const rec = [...store.rows.values()][0];
    expect(rec.version).toBeGreaterThan(1);
  });

  it('tắt app ngay sau khi ghi lên máy chủ → mở lại không cộng đôi; phiên bản đã được lưu ngay', async () => {
    const { store, pc } = await setup();
    const saved: (SyncConfig | null)[] = [];
    const deps = (pc.engine as unknown as { deps: { save: (c: SyncConfig | null) => Promise<void>; now?: () => Date } }).deps;
    const realSave = deps.save;
    deps.save = async (c) => {
      saved.push(c ? structuredClone(c) : null);
      await realSave(c);
    };
    // Bước cuối vòng đồng bộ hỏng (mô phỏng app bị tắt ngay sau khi PUT xong).
    deps.now = () => {
      throw new Error('app bị tắt');
    };
    pc.set((s) => ({ ...s, balance: s.balance + 500_000, ledger: [{ kind: 'income', id: 'i1', date: '2026-12-01', monthId: '2026-12', amount: 500_000, label: 'thưởng' }] }));
    await pc.engine.syncNow();
    delete deps.now;
    expect(saved.map((c) => c?.version)).toEqual([2]); // đã lưu ngay sau PUT
    // Mô phỏng: lần lưu đó chưa kịp xuống đĩa → mở lại với cấu hình cũ (version 1, gốc cũ).
    const old = { ...saved[0]!, version: 1, base: { ...pc.get(), balance: 1_000_000, ledger: [] } };
    deps.save = realSave;
    (pc.engine as unknown as { cfg: SyncConfig }).cfg = old;
    pc.set((s) => ({ ...s, balance: s.balance - 45_000, ledger: [...s.ledger, { kind: 'expense', id: 'c', date: '2026-12-01', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45' }] }));
    await pc.engine.syncNow();
    expect(pc.get().balance).toBe(1_000_000 + 500_000 - 45_000);
    expect([...store.rows.values()][0].version).toBe(3);
  });

  it('người dùng sửa dữ liệu đúng lúc đang giải mã bản máy chủ → không bị ghi đè mất', async () => {
    const { pc, phone } = await setup();
    phone.set((s) => ({ ...s, settings: { ...s.settings, floor: 123_000 } }));
    await phone.engine.syncNow();
    const deps = (pc.engine as unknown as { deps: { migrate: (raw: unknown) => AppState } }).deps;
    const realMigrate = deps.migrate;
    let fired = false;
    deps.migrate = (raw) => {
      // Lần gọi đầu nằm trong bước giải mã (sau await): mô phỏng người dùng vừa ghi một khoản chi.
      if (!fired) {
        fired = true;
        pc.set((s) => ({ ...s, balance: s.balance - 45_000, ledger: [...s.ledger, { kind: 'expense', id: 'cafe', date: '2026-12-01', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45' }] }));
      }
      return realMigrate(raw);
    };
    await pc.engine.syncNow();
    deps.migrate = realMigrate;
    expect(pc.get().ledger.map((e) => e.id)).toEqual(['cafe']);
    expect(pc.get().balance).toBe(955_000);
    expect(pc.get().settings.floor).toBe(123_000);
  });

  it('hai máy cùng chuyển chứng khoán 100k (hai lần khác nhau) → số dư −200k', async () => {
    const { pc, phone } = await setup();
    const tr = (id: string) => (s: AppState): AppState => ({
      ...s,
      balance: s.balance - 100_000,
      ledger: [...s.ledger, { kind: 'transfer', id, date: '2026-12-01', monthId: '2026-12', target: 'stocks', amount: 100_000 }],
    });
    pc.set(tr('b-pc'));
    phone.set(tr('b-ph'));
    await pc.engine.syncNow();
    await phone.engine.syncNow();
    await pc.engine.syncNow();
    for (const d of [pc, phone]) expect(d.get().balance).toBe(800_000);
  });

  it('mergeStates: đặt số dư lần đầu ở một máy + chi nhanh ở máy kia → giữ cả hai', () => {
    const base = { ...emptyState() };
    const local = { ...base, balance: 5_000_000, balanceSetAt: '2026-12-01' };
    const remote: AppState = { ...base, balance: -45_000, ledger: [{ kind: 'expense', id: 'c', date: '2026-12-01', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45' }] };
    expect(mergeStates(base, local, remote).balance).toBe(4_955_000);
  });

  it('mergeStates: xoá khoản đã đánh dấu ở một máy, máy kia đánh dấu khoản khác → số dư nhất quán', () => {
    const it2 = item('net', 'net 200', 200_000);
    const base: AppState = {
      ...emptyState(),
      balance: 400_000,
      months: { '2026-12': { id: '2026-12', items: [item('claude', 'claude 600', 600_000), it2] } },
      status: { '2026-12:claude:0': { state: 'done', amount: 600_000 } },
    };
    // Máy này xoá khoản claude (đã trả) — số dư không đổi; máy kia trả net 200k.
    const local: AppState = { ...base, months: { '2026-12': { id: '2026-12', items: [it2] } } };
    const remote: AppState = { ...base, balance: 200_000, status: { ...base.status, '2026-12:net:0': { state: 'done', amount: 200_000 } } };
    expect(mergeStates(base, local, remote).balance).toBe(200_000);
  });

  it('gốc đồng bộ lưu từ bản app cũ (schema 4) được nâng cấp trước khi gộp → thao tác xoá không bị hồi sinh', async () => {
    const v4raw = {
      schemaVersion: 4,
      months: {
        '2026-12': {
          id: '2026-12',
          items: [{ ...item('day', 'dạy An 160x4', 640_000), section: 'income', label: 'Dạy An', unitAmount: 160_000, quantity: 4, groupId: 'thu-giao-duc', bySession: true }],
        },
      },
      sessions: [{ id: 'l1', itemId: 'day', monthId: '2026-12', date: '2026-12-01', count: 1 }],
    };
    const store = memoryStore();
    const pc = device(store, migrate(structuredClone(v4raw)));
    const p1 = await pc.engine.probe(ORIGIN, PASS);
    await pc.engine.enable(ORIGIN, p1.keys, null, 'upload');
    (pc.engine as unknown as { cfg: SyncConfig }).cfg.base = structuredClone(v4raw) as unknown as AppState; // gốc lưu trước khi nâng cấp
    const phone = device(store, emptyState());
    const p2 = await phone.engine.probe(ORIGIN, PASS);
    await phone.engine.enable(ORIGIN, p2.keys, p2.remote, 'download');
    const itemId = phone.get().entries[0].itemId;
    phone.set((s) => ({ ...s, entries: [...s.entries, makeEntry('t-new', itemId, '2026-12', '2026-12-02', 160_000)] }));
    await phone.engine.syncNow();
    pc.set((s) => ({ ...s, entries: s.entries.filter((t) => t.id !== 'te:ts:l1:0') }));
    await pc.engine.syncNow();
    expect(pc.get().entries.map((t) => t.id)).toEqual(['t-new']);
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
