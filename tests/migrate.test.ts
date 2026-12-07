import { describe, expect, it } from 'vitest';
import { emptyState, guessWallet, migrate, SCHEMA_VERSION, v3to4, v4to5, v5to6, type AppState } from '../src/app/migrate';
import { entryLedgerId } from '../src/core/entries';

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
    expect((s as unknown as Record<string, unknown>).bufferSaved).toBeUndefined();
    expect(s.settings).not.toHaveProperty('bufferPct');
    expect(s.settings).not.toHaveProperty('bufferTarget');
    expect(s.status).toEqual(V1.status);
    expect(s.settings.floor).toBe(300000);
    expect(s.settings.lastBackupAt).toBe('2026-12-01');
    const [claude, bo] = s.months['2026-12'].items;
    expect([claude.currency, claude.wallet, claude.fxBufferPct]).toEqual(['USD', 'card', 3]);
    expect([bo.currency, bo.wallet, bo.graceDays, bo.dateIsGuess]).toEqual(['VND', undefined, 3, true]);
    expect(s.overrides).toEqual({});
    expect(s.closedMonths).toEqual({});
  });

  it('dòng chia đã chuyển (quỹ) thành bút toán chứng khoán, số dư không bị trừ lần nữa', () => {
    const s = migrate(structuredClone(V1));
    expect(s.ledger).toEqual([
      { kind: 'transfer', id: 'split:2026-12:b:0:buffer', date: '2026-12-05', monthId: '2026-12', target: 'stocks', amount: 310000 },
    ]);
    expect(s.balance).toBe(1590000);
    // Hàng chia 'buffer' đã chuyển giữ key/số tiền (bỏ-chuyển vẫn gỡ đúng bút toán) nhưng thành hàng chứng khoán.
    expect(s.splits['2026-12:b:0'].rows.map((r) => [r.key, r.kind, r.amount])).toEqual([
      ['buffer', 'stocks', 310000],
      ['stocks', 'stocks', 200000],
    ]);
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

  it('v3 → v6 trọn đường: khoản thu dạy thêm thành khoản thu có buổi con, thư mục thu giáo dục rỗng bị bỏ, khoản chi giữ nguyên', () => {
    const s = migrate(v3fixture());
    expect(s.schemaVersion).toBe(SCHEMA_VERSION);
    expect(s.sessions).toEqual([]);
    const md = s.months['2026-12'];
    expect(md.groups?.map((g) => g.id)).toEqual(['thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh', 'tu-tao']);
    // Khoản thu bySession bị bỏ ở v5, học sinh không có buổi nào → không có gì để chuyển thành buổi con.
    expect(md.items.map((i) => i.id)).toEqual(['hp', 'bo', 'mine']);
    expect(s.entries).toEqual([]);
    expect(migrate(structuredClone(s))).toEqual(s);
  });

  describe('v4 → v5 (đóng băng): khoản thu theo buổi thành học sinh Đi dạy', () => {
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
    type V5 = {
      schemaVersion: number;
      balance: number;
      status: Record<string, unknown>;
      sessions: { id: string }[];
      students: { id: string; name: string; rate: number; createdAt: string }[];
      teachSessions: { id: string; studentId: string; date: string; rate: number; paymentId?: string }[];
      teachPayments: unknown[];
      months: Record<string, { items: { id: string }[]; groups?: { id: string }[] }>;
    };
    const to5 = (raw: unknown) => v4to5(raw as Record<string, unknown>) as unknown as V5;
    const run = () => to5(v4());
    const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

    it('mọi khoản thu bySession thành học sinh; cùng tên + giá ở nhiều tháng chỉ một học sinh', () => {
      const s = run();
      expect(s.schemaVersion).toBe(5);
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
      const s = to5(raw);
      const gid = (m: string) => s.months[m].groups?.map((g) => g.id);
      expect(gid('2026-10')).toEqual(['thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh']);
      expect(gid('2026-11')).toEqual(['thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh']);
      expect(gid('2026-12')).toEqual(['thu-giao-duc', 'thu-co-dinh', 'chi-giao-duc', 'chi-co-dinh']);
      expect(ids(s.months['2026-12'].items)).toEqual(['bo12', 'keep']);
    });

    it('giữ trường lạ', () => {
      expect((run() as unknown as Record<string, unknown>).lastSeen).toBe('trường lạ');
    });

    it('hai máy cùng migrate ra cùng học sinh (id tất định), kể cả khi thứ tự tháng/khoản khác nhau', () => {
      const a = run();
      const raw = v4();
      raw.months['2026-10'].items.reverse();
      raw.sessions.reverse();
      const b = to5(raw);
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
      const s = to5(raw);
      const by = Object.fromEntries(s.teachSessions.map((t) => [t.id, t.paymentId]));
      expect(by).toEqual({ 'ts:l1:0': 'tp:2026-10:a10', 'ts:l1:1': 'tp:2026-10:a10', 'ts:l2:0': undefined, 'ts:l3:0': undefined, 'ts:l5:0': undefined });
      expect(s.teachPayments).toEqual([
        { id: 'tp:2026-10:a10', studentId: 'st:day them 1:160000', date: '2026-10-30', amount: 640000, sessionIds: ['ts:l1:0', 'ts:l1:1'], entryId: '', legacyOccIds: ['2026-10:a10:0'] },
      ]);
      expect(s.balance).toBe(2_000_000); // tiền đã có trong số dư, không cộng thêm
      expect(s.status).toEqual(raw.status); // giữ nguyên lịch sử đánh dấu
    });

    it('log rác (null, ngày hỏng) không làm hỏng migrate; ngày hỏng giữ lại trong sổ buổi, không sinh buổi dạy', () => {
      const raw = v4();
      (raw.sessions as unknown[]).push(null, log('bad', 'a10', '2026-10', '2026-13-40'));
      const s = to5(raw);
      expect(s.teachSessions.some((t) => t.id.startsWith('ts:bad'))).toBe(false);
      expect(s.sessions.filter(Boolean).map((l) => l.id)).toEqual(['l4', 'bad']);
    });

    it('dữ liệu v4 chưa có mảng Đi dạy và không có khoản thu theo buổi: thêm mảng rỗng, không đổi gì khác', () => {
      const raw = { schemaVersion: 4, months: { '2026-12': { id: '2026-12', groups: GROUPS, items: [] } }, sessions: [] };
      const s = to5(raw);
      expect([s.students, s.teachSessions, s.teachPayments]).toEqual([[], [], []]);
      expect(v4to5({ ...raw }).schemaVersion).toBe(5);
    });
  });

  describe('v5 → v6: bỏ Đi dạy (thành buổi con) và Quỹ dự phòng', () => {
    const base = { sourceText: '', priority: 0, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false, isRemainder: false };
    const GROUPS = [
      { id: 'thu-co-dinh', section: 'income', name: 'Các khoản thu cố định' },
      { id: 'chi-co-dinh', section: 'expense', name: 'Các khoản chi cố định' },
    ];
    const ts = (id: string, studentId: string, date: string, extra: Record<string, unknown> = {}) => ({ id, studentId, date, rate: studentId === 'an' ? 160000 : 200000, ...extra });
    const v5 = () => ({
      schemaVersion: 5,
      lastSeen: 'trường lạ',
      balance: 5_000_000,
      bufferSaved: 100000,
      months: {
        '2026-11': {
          id: '2026-11',
          groups: GROUPS.map((g) => ({ ...g })),
          items: [
            { ...base, id: 'bo', section: 'income', label: 'bố cho', unitAmount: 1600000, quantity: 1, amount: 1600000, groupId: 'thu-co-dinh' },
            { ...base, id: 'dayan', section: 'income', label: 'Dạy  thêm An', unitAmount: 424000, quantity: 1, amount: 424000, groupId: 'thu-co-dinh' },
          ],
        },
      },
      status: { '2026-11:old:0': { state: 'done', amount: 200000, at: '2026-11-30' } },
      splits: {
        'extra:x1': {
          inflowOccId: 'extra:x1', monthId: '2026-11', label: 'Đi dạy · An', received: 330000, createdAt: '2026-11-12', waiting: null, extraEntryId: 'x1',
          rows: [{ key: 'stocks', kind: 'stocks', label: 'Chứng khoán', sub: '', amount: 100000 }],
          done: ['stocks'],
        },
        'bo-occ': {
          inflowOccId: 'bo-occ', monthId: '2026-11', label: 'bố cho', received: 1600000, createdAt: '2026-11-05', waiting: null,
          rows: [
            { key: 'buffer', kind: 'buffer', label: 'Quỹ dự phòng', sub: '', amount: 300000 },
            { key: 'alloc:z', kind: 'alloc', label: 'Đi chơi', sub: '', amount: 50000 },
            { key: 'stocks', kind: 'stocks', label: 'Chứng khoán', sub: '', amount: 20000 },
          ],
          done: ['stocks'],
        },
        'bo-occ2': {
          inflowOccId: 'bo-occ2', monthId: '2026-11', label: 'khác', received: 10, createdAt: '2026-11-06', waiting: null,
          rows: [{ key: 'buffer', kind: 'buffer', label: 'Quỹ dự phòng', sub: '', amount: 7000 }],
          done: ['buffer'],
        },
      },
      ledger: [
        { kind: 'income', id: 'x1', date: '2026-11-12', monthId: '2026-11', amount: 330000, label: 'Đi dạy · An' },
        { kind: 'transfer', id: 'split:extra:x1:stocks', date: '2026-11-12', monthId: '2026-11', target: 'stocks', amount: 100000 },
        { kind: 'transfer', id: 'close:2026-10:buffer', date: '2026-11-01', monthId: '2026-10', target: 'buffer', amount: 50000, note: 'chốt tháng' },
        { kind: 'transfer', id: 'split:bo-occ2:buffer', date: '2026-11-06', monthId: '2026-11', target: 'buffer', amount: 7000 },
      ],
      closedMonths: { '2026-10': { at: '2026-11-01', choice: 'split', leftover: 300000, buffer: 50000, stocks: 250000 }, '2026-09': { at: '2026-10-01', choice: 'carry', leftover: 1, stocks: 0 } },
      settings: { floor: 200000, bareUnit: 1000, aliases: {}, cutOrder: ['stocks', 'partner', 'fun'], bufferPct: 40, bufferTarget: 999, lastBackupAt: '2026-11-30' },
      students: [
        { id: 'an', name: 'Dạy thêm An', rate: 160000, createdAt: '2026-11-01' },
        { id: 'binh', name: 'Bình', rate: 200000, createdAt: '2026-11-01' },
        { id: 'trong', name: 'Không buổi', rate: 100000, createdAt: '2026-11-01' },
      ],
      teachSessions: [
        ts('s1', 'an', '2026-11-03', { paymentId: 'p1', note: ' dạy  bù ' }),
        ts('s2', 'an', '2026-11-10', { paymentId: 'p1' }),
        ts('s3', 'an', '2026-11-17'),
        ts('s4', 'binh', '2026-12-02'),
        ts('s5', 'binh', '2026-11-04', { paymentId: 'pL' }),
      ],
      teachPayments: [
        { id: 'p1', studentId: 'an', date: '2026-11-12', amount: 330000, sessionIds: ['s1', 's2'], entryId: 'x1' },
        { id: 'pL', studentId: 'binh', date: '2026-11-30', amount: 200000, sessionIds: ['s5'], entryId: '', legacyOccIds: ['2026-11:old:0'] },
      ],
    });
    const run = () => migrate(v5());
    const effect = (s: AppState) => s.ledger.reduce((a, e) => a + (e.kind === 'income' ? e.amount : e.kind === 'adjust' ? e.delta : e.kind === 'transfer' || e.kind === 'expense' ? -e.amount : 0), 0);
    const byId = (s: AppState) => Object.fromEntries(s.entries.map((e) => [e.id, e]));

    it('dọn khoá Đi dạy/quỹ; giữ trường lạ; schema 6', () => {
      const s = run() as unknown as Record<string, unknown>;
      expect(s.schemaVersion).toBe(SCHEMA_VERSION);
      for (const k of ['students', 'teachSessions', 'teachPayments', 'bufferSaved']) expect(s).not.toHaveProperty(k);
      expect(s.lastSeen).toBe('trường lạ');
      expect(s.settings).toEqual({ floor: 200000, bareUnit: 1000, aliases: {}, cutOrder: ['stocks', 'partner', 'fun'], lastBackupAt: '2026-11-30' });
    });

    it('mỗi buổi dạy thành buổi con: dùng lại khoản cùng tên (khớp chữ hoa/thường, khoảng trắng, dấu); ngày/đơn giá/ghi chú giữ nguyên', () => {
      const s = run();
      const e = byId(s);
      expect(e['te:s1']).toEqual({ id: 'te:s1', itemId: 'dayan', monthId: '2026-11', date: '2026-11-03', amount: 160000, note: 'dạy bù', received: true, receivedAt: '2026-11-12' });
      expect(e['te:s2']).toMatchObject({ itemId: 'dayan', received: true, receivedAt: '2026-11-12' });
      expect(e['te:s3']).toEqual({ id: 'te:s3', itemId: 'dayan', monthId: '2026-11', date: '2026-11-17', amount: 160000, received: false });
      expect(s.months['2026-11'].items.find((i) => i.id === 'dayan')).toMatchObject({ tracksEntries: true, amount: 424000, label: 'Dạy  thêm An' });
      expect(s.months['2026-11'].items.map((i) => i.id)).toEqual(['bo', 'dayan', 'ti:binh:2026-11']);
      expect(s.entries).toHaveLength(5);
    });

    it('không khớp tên → tạo khoản thu `ti:<hs>:<tháng>`; tháng chưa có kế hoạch riêng chép kế hoạch mượn rồi thêm khoản', () => {
      const s = run();
      const created = s.months['2026-11'].items.find((i) => i.id === 'ti:binh:2026-11')!;
      expect(created).toMatchObject({ section: 'income', label: 'Bình', unitAmount: 200000, quantity: 1, amount: 0, tracksEntries: true, groupId: 'thu-co-dinh', dateRule: { kind: 'none' }, priority: 0 });
      expect(byId(s)['te:s5']).toMatchObject({ itemId: 'ti:binh:2026-11', monthId: '2026-11', received: true });
      const dec = s.months['2026-12'];
      expect(dec.createdFrom).toBe('2026-11');
      expect(dec.items.map((i) => i.id)).toEqual(['bo', 'dayan', 'ti:binh:2026-12']); // khoản tháng 11 hiện tiếp ở tháng 12 như trước
      expect(dec.groups?.map((g) => g.id)).toEqual(['thu-co-dinh', 'chi-co-dinh']);
      expect(byId(s)['te:s4']).toMatchObject({ itemId: 'ti:binh:2026-12', monthId: '2026-12', received: false });
    });

    it('tháng không có kế hoạch nào trước đó: tạo tháng với thư mục mặc định', () => {
      const raw = v5();
      raw.teachSessions.push(ts('old', 'an', '2026-03-05'));
      const s = migrate(raw);
      const m = s.months['2026-03'];
      expect(m.items.map((i) => i.id)).toEqual(['ti:an:2026-03']);
      expect(m.groups?.map((g) => g.id)).toContain('thu-co-dinh');
      expect(m.items[0].groupId).toBe('thu-co-dinh');
    });

    it('SỐ DƯ KHÔNG ĐỔI; lần thu có bút toán gộp → bút toán từng buổi + điều chỉnh phần chênh', () => {
      const raw = v5();
      const s = migrate(raw);
      expect(s.balance).toBe(5_000_000);
      const ids = s.ledger.map((e) => e.id);
      expect(ids).not.toContain('x1');
      expect(ids).toEqual(expect.arrayContaining([entryLedgerId('te:s1'), entryLedgerId('te:s2'), 'conv:p1', 'split:extra:x1:stocks']));
      expect(s.ledger.find((e) => e.id === 'ent:te:s1')).toMatchObject({ kind: 'income', amount: 160000, date: '2026-11-12', monthId: '2026-11' });
      expect(s.ledger.find((e) => e.id === 'conv:p1')).toMatchObject({ kind: 'income', amount: 10000, label: 'Điều chỉnh khi chuyển đổi' });
      // Tổng ảnh hưởng của các bút toán thuộc lần thu cũ y như bút toán gộp (330k)
      const mine = s.ledger.filter((e) => e.id.startsWith('ent:te:s1') || e.id.startsWith('ent:te:s2') || e.id === 'conv:p1');
      expect(effect({ ...s, ledger: mine })).toBe(330000);
      expect(s.splits['extra:x1']).toBeUndefined();
    });

    it('Σ đơn giá lớn hơn số đã thu → bút toán điều chỉnh âm (adjust)', () => {
      const raw = v5();
      raw.ledger[0] = { ...raw.ledger[0], amount: 300000 } as never;
      raw.teachPayments[0].amount = 300000;
      const s = migrate(raw);
      expect(s.ledger.find((e) => e.id === 'conv:p1')).toMatchObject({ kind: 'adjust', delta: -20000 });
      const mine = s.ledger.filter((e) => e.id === 'ent:te:s1' || e.id === 'ent:te:s2' || e.id === 'conv:p1');
      expect(effect({ ...s, ledger: mine })).toBe(300000);
    });

    it('lần thu kiểu cũ (tiền đã nằm trong số dư qua status): buổi received + bút toán, KHÔNG đổi số dư, giữ status', () => {
      const s = run();
      expect(byId(s)['te:s5']).toMatchObject({ received: true, receivedAt: '2026-11-30' });
      expect(s.ledger.find((e) => e.id === 'ent:te:s5')).toMatchObject({ kind: 'income', amount: 200000, date: '2026-11-30', monthId: '2026-11' });
      expect(s.ledger.some((e) => e.id === 'conv:pL')).toBe(false);
      expect(s.balance).toBe(5_000_000);
      expect(s.status['2026-11:old:0']).toBeDefined();
    });

    it('lần thu không còn bút toán gộp (hỏng): buổi về "chưa nhận", không tạo tiền ma', () => {
      const raw = v5();
      raw.ledger.shift();
      const s = migrate(raw);
      expect(byId(s)['te:s1']).toMatchObject({ received: false });
      expect('receivedAt' in byId(s)['te:s1']).toBe(false);
      expect(s.ledger.some((e) => e.id.startsWith('ent:te:s1'))).toBe(false);
    });

    it('Quỹ dự phòng: bút toán chuyển đổi nhãn (vẫn trừ như cũ), hàng chia done thành chứng khoán, chưa done bị bỏ, closedMonths gộp', () => {
      const s = run();
      const t = s.ledger.filter((e) => e.kind === 'transfer');
      expect(t.every((e) => e.kind === 'transfer' && e.target === 'stocks')).toBe(true);
      expect(t.map((e) => e.id).sort()).toEqual(['close:2026-10:buffer', 'split:bo-occ2:buffer', 'split:extra:x1:stocks']);
      expect(s.splits['bo-occ'].rows.map((r) => [r.key, r.kind])).toEqual([['alloc:z', 'alloc'], ['stocks', 'stocks']]);
      expect(s.splits['bo-occ2'].rows).toEqual([{ key: 'buffer', kind: 'stocks', label: 'Quỹ dự phòng', sub: '', amount: 7000 }]);
      expect(s.splits['bo-occ2'].done).toEqual(['buffer']);
      expect(s.closedMonths['2026-10']).toEqual({ at: '2026-11-01', choice: 'split', leftover: 300000, stocks: 300000 });
      expect(s.closedMonths['2026-09']).toEqual({ at: '2026-10-01', choice: 'carry', leftover: 1, stocks: 0 });
    });

    it('idempotent: chạy lại v5to6 / migrate không đổi gì thêm', () => {
      const once = v5to6(v5() as never);
      expect(v5to6(structuredClone(once))).toEqual(once);
      const s = run();
      expect(migrate(structuredClone(s))).toEqual(s);
    });

    it('hai máy migrate ra cùng kết quả dù thứ tự buổi khác nhau', () => {
      const a = run();
      const raw = v5();
      raw.teachSessions.reverse();
      raw.students.reverse();
      const b = migrate(raw);
      expect(b.entries.map((e) => e.id).sort()).toEqual(a.entries.map((e) => e.id).sort());
      expect(b.ledger.map((e) => e.id).sort()).toEqual(a.ledger.map((e) => e.id).sort());
      expect(Object.keys(b.months['2026-12'].items).length).toBe(Object.keys(a.months['2026-12'].items).length);
    });

    it('dữ liệu rác: buổi ngày hỏng/thiếu học sinh/phần tử null không làm hỏng; không mất tiền', () => {
      const raw = v5();
      (raw.teachSessions as unknown[]).push(null, ts('bad', 'an', '2026-13-40'), ts('ghost', 'ghost', '2026-11-20'));
      (raw as Record<string, unknown>).entries = [null, { id: 'old', itemId: 'bo', monthId: '2026-11', date: '2026-11-01', amount: 1, received: false }];
      const s = migrate(raw);
      expect(s.entries.map((e) => e.id)).toEqual(expect.arrayContaining(['old', 'te:s1', 'te:ghost']));
      expect(s.entries.some((e) => e.id === 'te:bad')).toBe(false);
      expect(byId(s)['te:ghost']).toMatchObject({ itemId: 'ti:ghost:2026-11', amount: 200000 });
      expect(s.balance).toBe(5_000_000);
    });
  });

  it('v4 → v6 trọn đường: khoản thu theo buổi cũ thành khoản thu có buổi con, tiền đã nhận giữ nguyên số dư', () => {
    const base = { sourceText: '', priority: 0, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false, isRemainder: false };
    const raw = {
      schemaVersion: 4,
      balance: 2_000_000,
      months: {
        '2026-10': {
          id: '2026-10',
          groups: [
            { id: 'thu-giao-duc', section: 'income', name: 'Giáo dục (dạy học)' },
            { id: 'thu-co-dinh', section: 'income', name: 'Các khoản thu cố định' },
          ],
          items: [{ ...base, id: 'a10', section: 'income', label: 'Dạy thêm 1', unitAmount: 160000, quantity: 4, amount: 640000, groupId: 'thu-giao-duc', bySession: true }],
        },
      },
      status: { '2026-10:a10:0': { state: 'done', amount: 640000, at: '2026-10-30' } },
      sessions: [{ id: 'l1', itemId: 'a10', monthId: '2026-10', date: '2026-10-05', count: 2 }],
    };
    const s = migrate(raw);
    expect(s.schemaVersion).toBe(SCHEMA_VERSION);
    expect(s.balance).toBe(2_000_000);
    expect(s.months['2026-10'].items.map((i) => i.id)).toEqual(['ti:st:day them 1:160000:2026-10']);
    expect(s.months['2026-10'].items[0]).toMatchObject({ label: 'Dạy thêm 1', tracksEntries: true, groupId: 'thu-co-dinh' });
    expect(s.entries.map((e) => [e.id, e.date, e.amount, e.received, e.receivedAt])).toEqual([
      ['te:ts:l1:0', '2026-10-05', 160000, true, '2026-10-30'],
      ['te:ts:l1:1', '2026-10-05', 160000, true, '2026-10-30'],
    ]);
    // Tiền nhận 640k (dự kiến 4 buổi) nhưng mới ghi 2 buổi: phần chênh 320k thành bút toán điều chỉnh để bỏ nhận cả hai buổi trả lại đúng số đã vào.
    expect(s.ledger.map((e) => [e.id, e.kind === 'income' ? e.amount : 0])).toEqual([
      ['ent:te:ts:l1:0', 160000],
      ['ent:te:ts:l1:1', 160000],
      ['conv:tp:2026-10:a10', 320000],
    ]);
    expect(s.sessions).toEqual([]);
    expect(migrate(structuredClone(s))).toEqual(s);
  });
});

describe('schema 8: chốt đơn giá buổi', () => {
  it('buổi cũ không có rate được điền bằng đơn giá khoản ở tháng của buổi; buổi có rate giữ nguyên', async () => {
    const { fillSessionRates } = await import('../src/app/migrate');
    const item = (unitAmount: number) => ({ id: 'hoc', section: 'expense', label: 'Học', unitAmount, quantity: 0, amount: 0, bySession: true });
    const s = migrate({
      schemaVersion: 7,
      months: { '2026-10': { id: '2026-10', items: [item(150_000)] }, '2026-12': { id: '2026-12', items: [item(200_000)] } },
      sessions: [
        { id: 'a', itemId: 'hoc', monthId: '2026-10', date: '2026-10-03', count: 1 },
        { id: 'b', itemId: 'hoc', monthId: '2026-11', date: '2026-11-03', count: 2 },
        { id: 'c', itemId: 'hoc', monthId: '2026-12', date: '2026-12-03', count: 1, rate: 180_000 },
        { id: 'd', itemId: 'khac', monthId: '2026-12', date: '2026-12-03', count: 1 },
      ],
    });
    expect(s.schemaVersion).toBe(SCHEMA_VERSION);
    expect(s.sessions.map((l) => l.rate)).toEqual([150_000, 150_000, 180_000, undefined]);
    expect(fillSessionRates(s)).toBe(s);
  });
});
