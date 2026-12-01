import { describe, expect, it } from 'vitest';
import { emptyState, guessWallet, migrate, SCHEMA_VERSION } from '../src/app/migrate';

const V1 = {
  schemaVersion: 1,
  months: {
    '2026-12': {
      id: '2026-12',
      items: [
        { id: 'a', section: 'expense', sourceText: 'claude 600', label: 'claude', unitAmount: 600000, quantity: 1, amount: 600000, priority: 0, isRemainder: false, dateRule: { kind: 'day', day: 2 }, graceDays: 0, autopay: true, account: 'Thẻ Visa', fxBufferPct: 3, dateIsGuess: false },
        { id: 'b', section: 'income', sourceText: 'bố cho 1600', label: 'bố cho', unitAmount: 1600000, quantity: 1, amount: 1600000, priority: 0, isRemainder: false, dateRule: { kind: 'day', day: 5 }, graceDays: 3, autopay: false, fxBufferPct: 0, dateIsGuess: true },
      ],
    },
  },
  status: { '2026-12:b:0': { state: 'done', amount: 1600000, at: '2026-12-05' } },
  balance: 1590000,
  bufferSaved: 310000,
  splits: {
    '2026-12:b:0': {
      inflowOccId: '2026-12:b:0', monthId: '2026-12', label: 'bố cho', received: 1600000, createdAt: '2026-12-05', waiting: null,
      rows: [
        { key: 'buffer', kind: 'buffer', label: 'Quỹ dự phòng', sub: '', amount: 310000 },
        { key: 'stocks', kind: 'stocks', label: 'Chứng khoán', sub: '', amount: 200000 },
      ],
      done: ['buffer'],
    },
  },
  settings: { floor: 300000, bareUnit: 1000, aliases: { ngy: 'Người yêu' }, cutOrder: ['stocks', 'partner', 'fun'], bufferPct: 50, bufferTarget: null, lastBackupAt: '2026-12-01' },
};

describe('migrate', () => {
  it('rỗng → trạng thái mặc định', () => {
    expect(migrate(null)).toEqual(emptyState());
  });

  it('v1 → v2 không mất dữ liệu', () => {
    const s = migrate(structuredClone(V1));
    expect(s.schemaVersion).toBe(SCHEMA_VERSION);
    expect(s.balance).toBe(1590000);
    expect(s.bufferSaved).toBe(310000);
    expect(s.status).toEqual(V1.status);
    expect(s.settings.floor).toBe(300000);
    expect(s.settings.lastBackupAt).toBe('2026-12-01');
    const [claude, bo] = s.months['2026-12'].items;
    expect([claude.currency, claude.wallet, claude.fxBufferPct]).toEqual(['USD', 'card', 3]);
    expect([bo.currency, bo.wallet, bo.graceDays, bo.dateIsGuess]).toEqual(['VND', undefined, 3, true]);
    expect(s.overrides).toEqual({});
    expect(s.closedMonths).toEqual({});
  });

  it('dòng chia đã chuyển (quỹ) thành bút toán, số dư không bị trừ lần nữa', () => {
    const s = migrate(structuredClone(V1));
    expect(s.ledger).toEqual([
      { kind: 'transfer', id: 'split:2026-12:b:0:buffer', date: '2026-12-05', monthId: '2026-12', target: 'buffer', amount: 310000 },
    ]);
    expect(s.balance).toBe(1590000);
  });

  it('chạy lại migrate trên v2 là không đổi (idempotent)', () => {
    const once = migrate(structuredClone(V1));
    expect(migrate(structuredClone(once))).toEqual(once);
  });

  it('từ chối dữ liệu lạ hoặc phiên bản mới hơn', () => {
    expect(() => migrate({ foo: 1 })).toThrow();
    expect(() => migrate([1, 2])).toThrow();
    expect(() => migrate({ schemaVersion: 99 })).toThrow(/mới hơn/);
  });

  it('đoán ví từ tên cũ', () => {
    expect(guessWallet('Thẻ Visa', false)).toBe('card');
    expect(guessWallet('Tiền mặt', false)).toBe('cash');
    expect(guessWallet('Vietcombank', false)).toBe('bank');
    expect(guessWallet(undefined, true)).toBe('card');
    expect(guessWallet(undefined, false)).toBeUndefined();
  });

  it('v2 → v3: thêm thư mục, khoản linh hoạt chuyển sang "Các khoản chi tiêu thêm"', () => {
    const base = { id: 'x', sourceText: '', unitAmount: 500000, quantity: 1, amount: 500000, priority: 2, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false };
    const v2 = {
      ...migrate(structuredClone(V1)),
      schemaVersion: 2,
    } as unknown as Record<string, unknown>;
    const m = (v2.months as Record<string, { items: unknown[]; groups?: unknown }>)['2026-12'];
    delete m.groups;
    m.items = [
      ...m.items.map((i) => ({ ...(i as object), groupId: undefined })),
      { ...base, id: 'fun', section: 'allocation', label: 'Đi chơi', isRemainder: false, cutKey: 'fun' },
      { ...base, id: 'ck', section: 'allocation', label: 'Chứng khoán', isRemainder: true, priority: 3, cutKey: 'stocks' },
    ];
    const s = migrate(v2);
    const md = s.months['2026-12'];
    expect(md.groups?.map((g) => g.name)).toEqual([
      'Giáo dục (dạy học)',
      'Các khoản thu cố định',
      'Giáo dục (đi học)',
      'Các khoản chi cố định',
      'Các khoản chi tiêu thêm',
    ]);
    const by = Object.fromEntries(md.items.map((i) => [i.id, i]));
    expect(by.a.groupId).toBe('chi-co-dinh');
    expect(by.b.groupId).toBe('thu-co-dinh');
    expect(by.fun).toMatchObject({ section: 'expense', groupId: 'chi-them', priority: 2, cutKey: undefined });
    expect(by.ck).toMatchObject({ section: 'allocation', isRemainder: true });
    expect(md.items.filter((i) => i.section === 'allocation' && !i.isRemainder)).toEqual([]);
  });

  it('v3 → v4: thêm Giáo dục lên đầu, chuyển khoản dạy/học có sẵn, tính theo buổi', () => {
    const base = { sourceText: '', priority: 0, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false, isRemainder: false };
    const v3 = {
      ...structuredClone(V1),
      schemaVersion: 3,
      months: {
        '2026-12': {
          id: '2026-12',
          groups: [
            { id: 'thu-co-dinh', section: 'income', name: 'Các khoản thu cố định' },
            { id: 'chi-co-dinh', section: 'expense', name: 'Các khoản chi cố định' },
            { id: 'tu-tao', section: 'expense', name: 'Của tôi' },
          ],
          items: [
            { ...base, id: 'd1', section: 'income', label: 'dạy thêm 1', unitAmount: 160000, quantity: 4, amount: 640000, groupId: 'thu-co-dinh' },
            { ...base, id: 'hp', section: 'expense', label: 'học phí', unitAmount: 1375000, quantity: 1, amount: 1375000, groupId: 'chi-co-dinh' },
            { ...base, id: 'bo', section: 'income', label: 'bố cho', unitAmount: 1600000, quantity: 1, amount: 1600000, groupId: 'thu-co-dinh' },
            { ...base, id: 'mine', section: 'expense', label: 'học phí riêng', unitAmount: 100000, quantity: 3, amount: 300000, groupId: 'tu-tao' },
          ],
        },
      },
    };
    const s = migrate(v3);
    expect(s.schemaVersion).toBe(SCHEMA_VERSION);
    expect(s.sessions).toEqual([]);
    const md = s.months['2026-12'];
    expect(md.groups?.map((g) => g.id)).toEqual(['thu-giao-duc', 'thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh', 'tu-tao']);
    const by = Object.fromEntries(md.items.map((i) => [i.id, i]));
    expect(by.d1).toMatchObject({ groupId: 'thu-giao-duc', bySession: true });
    expect(by.hp.groupId).toBe('chi-giao-duc');
    expect(by.hp.bySession).toBeUndefined(); // 1 lần → không phải theo buổi
    expect(by.bo.groupId).toBe('thu-co-dinh');
    expect(by.mine.groupId).toBe('tu-tao'); // thư mục do người dùng tạo: không bị động tới
    expect(migrate(structuredClone(s))).toEqual(s);
  });
});
