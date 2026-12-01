import { describe, expect, it } from 'vitest';
import { emptyState, guessWallet, migrate, SCHEMA_VERSION, v3to4, v4to5, type AppState } from '../src/app/migrate';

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
      'Các khoản thu cố định', // "Giáo dục (dạy học)" rỗng nên v4 → v5 bỏ đi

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

  const v3fixture = () => {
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
    return v3;
  };

  it('v3 → v4 (đóng băng): thêm Giáo dục lên đầu, chuyển khoản dạy/học có sẵn, tính theo buổi', () => {
    const s = v3to4(v3fixture()) as unknown as AppState;
    expect(s.schemaVersion).toBe(4);
    expect(s.sessions).toEqual([]);
    const md = s.months['2026-12'];
    expect(md.groups?.map((g) => g.id)).toEqual(['thu-giao-duc', 'thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh', 'tu-tao']);
    const by = Object.fromEntries(md.items.map((i) => [i.id, i]));
    expect(by.d1).toMatchObject({ groupId: 'thu-giao-duc', bySession: true });
    expect(by.hp.groupId).toBe('chi-giao-duc');
    expect(by.hp.bySession).toBeUndefined(); // 1 lần → không phải theo buổi
    expect(by.bo.groupId).toBe('thu-co-dinh');
    expect(by.mine.groupId).toBe('tu-tao'); // thư mục do người dùng tạo: không bị động tới
  });

  it('v3 → v5 trọn đường: khoản thu dạy thêm thành học sinh, thư mục thu giáo dục rỗng bị bỏ, khoản chi giữ nguyên', () => {
    const s = migrate(v3fixture());
    expect(s.schemaVersion).toBe(SCHEMA_VERSION);
    expect(s.sessions).toEqual([]);
    const md = s.months['2026-12'];
    expect(md.groups?.map((g) => g.id)).toEqual(['thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh', 'tu-tao']);
    expect(md.items.map((i) => i.id)).toEqual(['hp', 'bo', 'mine']);
    expect(s.students).toEqual([{ id: 'st:day them 1:160000', name: 'dạy thêm 1', rate: 160000, createdAt: '2026-12-01' }]);
    expect(s.teachSessions).toEqual([]);
    expect(migrate(structuredClone(s))).toEqual(s);
  });

  describe('v4 → v5: khoản thu theo buổi thành học sinh Đi dạy', () => {
    const base = { sourceText: '', priority: 0, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false, isRemainder: false, foo: 'giữ' };
    const inc = (id: string, label: string, unit: number, extra: Record<string, unknown> = {}) => ({
      ...base, id, section: 'income', label, unitAmount: unit, quantity: 4, amount: unit * 4, groupId: 'thu-giao-duc', bySession: true, ...extra,
    });
    const GROUPS = [
      { id: 'thu-giao-duc', section: 'income', name: 'Giáo dục (dạy học)' },
      { id: 'thu-co-dinh', section: 'income', name: 'Các khoản thu cố định' },
      { id: 'chi-giao-duc', section: 'expense', name: 'Giáo dục (đi học)' },
      { id: 'chi-co-dinh', section: 'expense', name: 'Các khoản chi cố định' },
    ];
    const log = (id: string, itemId: string, monthId: string, date: string, count = 1) => ({ id, itemId, monthId, date, count });
    const v4 = () => ({
      schemaVersion: 4,
      lastSeen: 'trường lạ',
      months: {
        '2026-10': {
          id: '2026-10',
          groups: GROUPS.map((g) => ({ ...g })),
          items: [
            inc('a10', 'Dạy thêm 1', 160000),
            inc('b10', 'dạy  thêm 1', 200000), // cùng tên, giá khác → học sinh khác
            { ...base, id: 'hoc', section: 'expense', label: 'học thêm', unitAmount: 100000, quantity: 4, amount: 400000, groupId: 'chi-giao-duc', bySession: true },
            { ...base, id: 'bo', section: 'income', label: 'bố cho', unitAmount: 1600000, quantity: 1, amount: 1600000, groupId: 'thu-co-dinh' },
          ],
        },
        '2026-11': {
          id: '2026-11',
          groups: GROUPS.map((g) => ({ ...g })),
          items: [inc('a11', 'dạy thêm 1', 160000), inc('x11', 'Dạy lỗi', 0), inc('z11', 'Dạy chữ', 150000, { groupId: 'thu-co-dinh' })],
        },
        '2026-12': {
          id: '2026-12',
          groups: GROUPS.map((g) => ({ ...g })),
          items: [{ ...base, id: 'bo12', section: 'income', label: 'bố cho', unitAmount: 1600000, quantity: 1, amount: 1600000, groupId: 'thu-co-dinh' }],
        },
      },
      sessions: [
        log('l1', 'a10', '2026-10', '2026-10-05', 2),
        log('l2', 'a11', '2026-11', '2026-11-03'),
        log('l3', 'b10', '2026-10', '2026-10-07'),
        log('l4', 'hoc', '2026-10', '2026-10-09', 3),
        log('l5', 'a10', '2026-11', '2026-11-20'), // buổi tháng 11 ghi trên khoản mượn của tháng 10
        log('l6', 'x11', '2026-11', '2026-11-21'),
      ],
    });
    const run = () => migrate(v4());
    const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

    it('mọi khoản thu bySession thành học sinh; cùng tên + giá ở nhiều tháng chỉ một học sinh', () => {
      const s = run();
      expect(s.schemaVersion).toBe(SCHEMA_VERSION);
      expect(s.students).toEqual([
        { id: 'st:day them 1:160000', name: 'Dạy thêm 1', rate: 160000, createdAt: '2026-10-05' },
        { id: 'st:day them 1:200000', name: 'dạy thêm 1', rate: 200000, createdAt: '2026-10-07' },
        { id: 'st:day chu:150000', name: 'Dạy chữ', rate: 150000, createdAt: '2026-11-01' }, // chưa có buổi → ngày 1 của tháng
      ]);
    });

    it('count > 1 sinh nhiều buổi, id tất định, chưa thu, đơn giá = đơn giá khoản', () => {
      const s = run();
      expect(s.teachSessions).toEqual([
        { id: 'ts:l1:0', studentId: 'st:day them 1:160000', date: '2026-10-05', rate: 160000 },
        { id: 'ts:l1:1', studentId: 'st:day them 1:160000', date: '2026-10-05', rate: 160000 },
        { id: 'ts:l2:0', studentId: 'st:day them 1:160000', date: '2026-11-03', rate: 160000 },
        { id: 'ts:l3:0', studentId: 'st:day them 1:200000', date: '2026-10-07', rate: 200000 },
        { id: 'ts:l5:0', studentId: 'st:day them 1:160000', date: '2026-11-20', rate: 160000 },
      ]);
      expect(s.teachSessions.some((t) => t.paymentId)).toBe(false);
      expect(s.teachPayments).toEqual([]);
    });

    it('xoá khoản thu bySession và log của chúng; khoản chi bySession, khoản thu thường và log chi không bị đụng', () => {
      const s = run();
      expect(ids(s.months['2026-10'].items)).toEqual(['hoc', 'bo']);
      expect(ids(s.months['2026-11'].items)).toEqual([]);
      expect(ids(s.months['2026-12'].items)).toEqual(['bo12']);
      expect(s.months['2026-10'].items[0]).toMatchObject({ id: 'hoc', section: 'expense', bySession: true, groupId: 'chi-giao-duc', foo: 'giữ' });
      expect(s.sessions).toEqual([log('l4', 'hoc', '2026-10', '2026-10-09', 3)]);
    });

    it('đơn giá không hợp lệ: bỏ học sinh nhưng vẫn xoá khoản và log; không sinh buổi', () => {
      const s = run();
      expect(s.students.some((x) => x.name === 'Dạy lỗi')).toBe(false);
      expect(s.teachSessions.some((t) => t.id === 'ts:l6:0')).toBe(false);
      expect(s.months['2026-11'].items.some((i) => i.id === 'x11')).toBe(false);
      expect(s.sessions.some((l) => l.id === 'l6')).toBe(false);
    });

    it('thư mục thu giáo dục: rỗng thì xoá (mọi tháng), còn khoản thì giữ', () => {
      const raw = v4();
      raw.months['2026-12'].items.push(inc('keep', 'Dạy riêng', 100000, { bySession: false }) as never); // thu thường nằm trong thư mục cũ
      const s = migrate(raw);
      const gid = (m: string) => s.months[m].groups?.map((g) => g.id);
      expect(gid('2026-10')).toEqual(['thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh']);
      expect(gid('2026-11')).toEqual(['thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh']);
      expect(gid('2026-12')).toEqual(['thu-giao-duc', 'thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh']);
      expect(ids(s.months['2026-12'].items)).toEqual(['bo12', 'keep']);
    });

    it('giữ trường lạ; idempotent; dữ liệu v5 chạy lại không đổi', () => {
      const s = run();
      expect((s as unknown as Record<string, unknown>).lastSeen).toBe('trường lạ');
      expect(migrate(structuredClone(s))).toEqual(s);
      expect(migrate(migrate(v4()))).toEqual(s);
      // v5 đã có học sinh: khoản bySession (nếu ai đó tạo lại) không bị đụng
      const v5 = structuredClone(s);
      (v5.months['2026-12'].items as unknown[]).push(inc('again', 'Dạy mới', 100000));
      expect(ids(migrate(structuredClone(v5)).months['2026-12'].items)).toContain('again');
    });

    it('hai máy cùng migrate ra cùng học sinh (id tất định), kể cả khi thứ tự tháng/khoản khác nhau', () => {
      const a = run();
      const raw = v4();
      raw.months['2026-10'].items.reverse();
      raw.sessions.reverse();
      const b = migrate(raw);
      expect(ids(b.students).sort()).toEqual(ids(a.students).sort());
      expect(ids(b.teachSessions).sort()).toEqual(ids(a.teachSessions).sort());
    });

    it('tháng mà khoản thu theo buổi đã được đánh dấu "đã nhận" → buổi tháng đó thành "Đã thu" (lần thu cũ), không thu lại được', () => {
      const raw = v4() as Record<string, unknown>;
      raw.balance = 2_000_000;
      raw.status = {
        '2026-10:a10:0': { state: 'done', amount: 640000, at: '2026-10-30' }, // nhận đủ 4 buổi dự kiến dù mới ghi 2
        '2026-12:bo12:0': { state: 'done', amount: 1600000 },
      };
      const s = migrate(raw);
      const by = Object.fromEntries(s.teachSessions.map((t) => [t.id, t.paymentId]));
      expect(by).toEqual({ 'ts:l1:0': 'tp:2026-10:a10', 'ts:l1:1': 'tp:2026-10:a10', 'ts:l2:0': undefined, 'ts:l3:0': undefined, 'ts:l5:0': undefined });
      expect(s.teachPayments).toEqual([
        { id: 'tp:2026-10:a10', studentId: 'st:day them 1:160000', date: '2026-10-30', amount: 640000, sessionIds: ['ts:l1:0', 'ts:l1:1'], entryId: '', legacyOccIds: ['2026-10:a10:0'] },
      ]);
      expect(s.balance).toBe(2_000_000); // tiền đã có trong số dư, không cộng thêm
      expect(s.status).toEqual(raw.status); // giữ nguyên lịch sử đánh dấu
      expect(migrate(structuredClone(s))).toEqual(s);
    });

    it('log rác (null, ngày hỏng) không làm hỏng migrate; ngày hỏng giữ lại trong sổ buổi, không sinh buổi dạy', () => {
      const raw = v4();
      (raw.sessions as unknown[]).push(null, log('bad', 'a10', '2026-10', '2026-13-40'));
      const s = migrate(raw);
      expect(s.teachSessions.some((t) => t.id.startsWith('ts:bad'))).toBe(false);
      expect(s.sessions.map((l) => l.id)).toEqual(['l4', 'bad']);
    });

    it('dữ liệu v4 chưa có mảng Đi dạy và không có khoản thu theo buổi: thêm mảng rỗng, không đổi gì khác', () => {
      const raw = { schemaVersion: 4, months: { '2026-12': { id: '2026-12', groups: GROUPS, items: [] } }, sessions: [] };
      const s = migrate(raw);
      expect([s.students, s.teachSessions, s.teachPayments]).toEqual([[], [], []]);
      expect(v4to5({ ...raw }).schemaVersion).toBe(5);
    });
  });
});
