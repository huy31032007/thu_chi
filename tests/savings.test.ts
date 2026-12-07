import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { monthFlow } from '../src/app/health';
import { emptyState, migrate, SCHEMA_VERSION } from '../src/app/migrate';
import { addSavingsGoal, applyRemoteState, buyWishItem, unbuyWishItem, deleteSavingMove, deleteSavingsGoal, depositSaving, getState, undo, onCommit, updateSavingsGoal, withdrawSaving } from '../src/app/state';
import { mergeStates } from '../src/app/sync';
import { buildJournal } from '../src/core/journal';
import { monthsBetween, savedOf, savingsFlowOf, savingsLines } from '../src/core/savings';

const T = '2026-12-07';
let lastToken = 0;
onCommit((e) => (lastToken = e.token));

beforeEach(() => applyRemoteState({ ...emptyState(), balance: 5_000_000, balanceSetAt: '2026-12-01' }));

const goalId = () => getState().savings[0].id;

describe('khoản tiết kiệm: tạo, gửi, rút', () => {
  it('tạo khoản kèm gửi trước: số dư KHÔNG đổi, đã để dành = số gửi', () => {
    expect(addSavingsGoal({ name: '  Mua  xe ', target: 20_000_000, deadline: '2027-05-31' }, T, 1_000_000)).toBeNull();
    const s = getState();
    expect(s.savings).toHaveLength(1);
    expect(s.savings[0]).toMatchObject({ name: 'Mua xe', target: 20_000_000, deadline: '2027-05-31', createdAt: T });
    expect(s.balance).toBe(5_000_000);
    expect(savedOf(s.ledger, goalId())).toBe(1_000_000);
  });

  it('gửi thêm rồi rút: số dư không đổi; không rút quá số đã để dành', () => {
    addSavingsGoal({ name: 'Quỹ', target: 3_000_000 }, T);
    expect(depositSaving(goalId(), 2_000_000, T)).toBeNull();
    expect(getState().balance).toBe(5_000_000);
    expect(withdrawSaving(goalId(), 2_500_000, T)).toMatch(/lớn hơn/);
    expect(withdrawSaving(goalId(), 500_000, T, 'sửa xe')).toBeNull();
    const s = getState();
    expect(s.balance).toBe(5_000_000);
    expect(savedOf(s.ledger, goalId())).toBe(1_500_000);
    expect(s.ledger.at(-1)).toMatchObject({ kind: 'saving', amount: -500_000, note: 'sửa xe' });
  });

  it('từ chối dữ liệu sai: tên trống, mục tiêu 0, hạn đã qua, số tiền âm', () => {
    expect(addSavingsGoal({ name: ' ', target: 1000 }, T)).toMatch(/tên/);
    expect(addSavingsGoal({ name: 'A', target: 0 }, T)).toMatch(/mục tiêu/);
    expect(addSavingsGoal({ name: 'A', target: 1000, deadline: '2026-11-30' }, T)).toMatch(/Hạn/);
    addSavingsGoal({ name: 'A', target: 1000 }, T);
    expect(depositSaving(goalId(), -5, T)).toMatch(/lớn hơn 0/);
    expect(getState().balance).toBe(5_000_000);
  });

  it('xoá một lần gửi trả lại số đã để dành; hoàn tác được', () => {
    addSavingsGoal({ name: 'A', target: 1_000_000 }, T);
    depositSaving(goalId(), 300_000, T);
    const id = getState().ledger.at(-1)!.id;
    deleteSavingMove(id);
    expect(savedOf(getState().ledger, goalId())).toBe(0);
    expect(undo(lastToken)).toBe(true);
    expect(savedOf(getState().ledger, goalId())).toBe(300_000);
    expect(getState().balance).toBe(5_000_000);
  });

  it('xoá khoản: ghi một lần rút hết, số dư không đổi, lịch sử giữ nguyên', () => {
    addSavingsGoal({ name: 'A', target: 1_000_000 }, T, 400_000);
    const id = goalId();
    deleteSavingsGoal(id, T);
    const s = getState();
    expect(s.savings).toHaveLength(0);
    expect(s.balance).toBe(5_000_000);
    expect(s.ledger.filter((e) => e.kind === 'saving').map((e) => e.amount)).toEqual([400_000, -400_000]);
  });

  it('sửa khoản giữ tiền đã gửi; hạn cũ đã qua vẫn lưu được nếu không đổi', () => {
    applyRemoteState({
      ...emptyState(),
      savings: [{ id: 'g', name: 'Cũ', target: 1_000_000, deadline: '2026-10-31', createdAt: '2026-09-01' }],
    });
    expect(updateSavingsGoal('g', { name: 'Mới', target: 2_000_000, deadline: '2026-10-31' }, T)).toBeNull();
    expect(getState().savings[0]).toMatchObject({ name: 'Mới', target: 2_000_000, deadline: '2026-10-31', createdAt: '2026-09-01' });
    expect(updateSavingsGoal('g', { name: 'Mới', target: 2_000_000 }, T)).toBeNull();
    expect(getState().savings[0].deadline).toBeUndefined();
  });
});

describe('tính tiến độ', () => {
  it('phần trăm, còn thiếu, mỗi tháng cần gửi để kịp hạn', () => {
    const goal = { id: 'g', name: 'Xe', target: 12_000_000, deadline: '2027-05-15', createdAt: T };
    const ledger = [{ kind: 'saving' as const, id: 'm1', date: T, monthId: '2026-12', goalId: 'g', amount: 3_000_000 }];
    const [l] = savingsLines([goal], ledger, T);
    expect(l).toMatchObject({ saved: 3_000_000, percent: 25, remaining: 9_000_000, done: false, monthsLeft: 6, perMonth: 1_500_000 });
    expect(monthsBetween('2026-12', '2026-12')).toBe(1);
    expect(monthsBetween('2026-12', '2026-11')).toBe(0);
  });

  it('đủ mục tiêu: done, không cần gửi thêm', () => {
    const goal = { id: 'g', name: 'Xe', target: 1_000_000, deadline: '2027-05-15', createdAt: T };
    const ledger = [{ kind: 'saving' as const, id: 'm1', date: T, monthId: '2026-12', goalId: 'g', amount: 1_200_000 }];
    expect(savingsLines([goal], ledger, T)[0]).toMatchObject({ done: true, remaining: 0, perMonth: null, percent: 120 });
  });
});

describe('sổ, tổng kết tháng, sức khoẻ tài chính', () => {
  it('gửi/rút không phải tiền vào/ra: không có dòng sổ, không tính thu/chi', () => {
    addSavingsGoal({ name: 'Xe', target: 5_000_000 }, T, 1_000_000);
    withdrawSaving(goalId(), 200_000, '2026-12-08');
    const s = getState();
    const rows = buildJournal({ month: '2026-12', ledger: s.ledger, status: s.status, months: s.months });
    expect(rows).toEqual([]);
    expect(monthFlow(s, '2026-12')).toMatchObject({ income: 0, spend: 0 });
    expect(savingsFlowOf(s.ledger, '2026-12')).toEqual({ deposited: 1_000_000, withdrawn: 200_000 });
  });
});

describe('schema 9 + đồng bộ', () => {
  it('dữ liệu schema 8 nạp lên có savings rỗng; bút toán tiết kiệm hỏng bị bỏ', () => {
    expect(SCHEMA_VERSION).toBe(10);
    const s = migrate({
      schemaVersion: 8,
      balance: 100,
      ledger: [
        { kind: 'saving', id: 'ok', date: T, monthId: '2026-12', goalId: 'g', amount: 50 },
        { kind: 'saving', id: 'bad', date: T, monthId: '2026-12', goalId: 'g', amount: 'x' },
        { kind: 'income', id: 'i', date: T, monthId: '2026-12', amount: 10, label: 'thưởng' },
      ],
      savings: [{ id: 'g', name: 'Xe', target: 1000, createdAt: T }, { id: 'h', name: 'Hỏng', target: -1, createdAt: T }],
    });
    expect(s.schemaVersion).toBe(SCHEMA_VERSION);
    expect(s.ledger.map((e) => e.id)).toEqual(['ok', 'i']);
    expect(s.savings.map((g) => g.id)).toEqual(['g']);
    expect(migrate({ schemaVersion: 8 }).savings).toEqual([]);
  });

  it('hai máy cùng gửi vào một khoản: gộp đủ cả hai lần, số dư không đổi', () => {
    addSavingsGoal({ name: 'Xe', target: 5_000_000 }, T);
    const base = getState();
    const id = goalId();
    depositSaving(id, 300_000, T);
    const local = getState();
    applyRemoteState(base);
    depositSaving(id, 700_000, T);
    const remote = getState();
    const m = mergeStates(base, local, remote);
    expect(savedOf(m.ledger, id)).toBe(1_000_000);
    expect(m.balance).toBe(5_000_000);
  });
});

describe('món muốn mua', () => {
  const items = [
    { id: 'a', name: ' Tai  nghe ', price: 1_500_000 },
    { id: 'b', name: 'Ốp lưng', price: 200_000 },
  ];

  it('có món: mục tiêu = tổng giá các món (bỏ qua số gõ tay); tên món được làm gọn', () => {
    expect(addSavingsGoal({ name: 'Quà', target: 1, items }, T)).toBeNull();
    const g = getState().savings[0];
    expect(g.target).toBe(1_700_000);
    expect(g.items?.map((x) => x.name)).toEqual(['Tai nghe', 'Ốp lưng']);
  });

  it('sửa: thêm/xoá món cập nhật mục tiêu; xoá hết món thì dùng số gõ tay', () => {
    addSavingsGoal({ name: 'Quà', target: 0, items }, T);
    const id = goalId();
    expect(updateSavingsGoal(id, { name: 'Quà', target: 0, items: [items[1], { id: 'c', name: 'Sạc', price: 300_000 }] }, T)).toBeNull();
    expect(getState().savings[0].target).toBe(500_000);
    expect(updateSavingsGoal(id, { name: 'Quà', target: 900_000, items: [] }, T)).toBeNull();
    expect(getState().savings[0]).toMatchObject({ target: 900_000 });
    expect(getState().savings[0].items).toBeUndefined();
  });

  it('không món, không mục tiêu → báo lỗi; món hỏng bị bỏ khi nạp', () => {
    expect(addSavingsGoal({ name: 'Quà', target: 0, items: [] }, T)).toMatch(/mục tiêu/);
    const s = migrate({
      schemaVersion: 9,
      savings: [{ id: 'g', name: 'Quà', target: 100, createdAt: T, items: [{ id: 'x', name: 'A', price: 100 }, { id: 'y', name: '', price: 5 }, { id: 'z', name: 'B', price: -1 }] }],
    });
    expect(s.savings[0].items).toEqual([{ id: 'x', name: 'A', price: 100 }]);
  });
});

describe('tích đã mua món', () => {
  const items = [
    { id: 'a', name: 'Tai nghe', price: 1_500_000 },
    { id: 'b', name: 'Hoa', price: 300_000 },
  ];
  const line = () => savingsLines(getState().savings, getState().ledger, T)[0];

  it('đủ tiền: trừ khỏi khoản, ghi chi đủ giá, số dư giảm đúng giá; tiến độ giữ nguyên', () => {
    addSavingsGoal({ name: 'Quà', target: 0, items }, T, 1_800_000);
    const id = goalId();
    expect(getState().balance).toBe(5_000_000);
    expect(buyWishItem(id, 'a', T)).toBeNull();
    const s = getState();
    expect(s.balance).toBe(3_500_000);
    expect(savedOf(s.ledger, id)).toBe(300_000);
    expect(s.ledger.filter((e) => e.kind === 'expense').map((e) => [e.label, e.amount])).toEqual([['Tai nghe', 1_500_000]]);
    expect(line()).toMatchObject({ saved: 300_000, spent: 1_500_000, percent: 100, done: true });
    expect(s.savings[0].items?.[0].bought).toMatchObject({ date: T });
    expect(buyWishItem(id, 'a', T)).toMatch(/đã mua/);
  });

  it('khoản không đủ: lấy hết khoản, số dư trừ đủ giá; bỏ tích hoàn lại đúng như trước', () => {
    addSavingsGoal({ name: 'Quà', target: 0, items }, T, 1_000_000);
    const id = goalId();
    const before = getState();
    buyWishItem(id, 'a', T);
    expect(getState().balance).toBe(3_500_000);
    expect(savedOf(getState().ledger, id)).toBe(0);
    expect(unbuyWishItem(id, 'a')).toBeNull();
    const s = getState();
    expect(s.balance).toBe(before.balance);
    expect(s.ledger).toEqual(before.ledger);
    expect(s.savings[0].items?.[0].bought).toBeUndefined();
  });

  it('khoản chưa có tiền: cả giá trừ số dư, không ghi lần rút; lần rút lúc mua không xoá lẻ được', () => {
    addSavingsGoal({ name: 'Quà', target: 0, items }, T);
    const id = goalId();
    buyWishItem(id, 'b', T);
    expect(getState().balance).toBe(4_700_000);
    expect(getState().ledger.some((e) => e.kind === 'saving')).toBe(false);
    depositSaving(id, 2_000_000, T);
    buyWishItem(id, 'a', T);
    const mv = getState().ledger.find((e) => e.kind === 'saving' && e.amount < 0)!;
    deleteSavingMove(mv.id);
    expect(getState().ledger.some((e) => e.id === mv.id)).toBe(true);
  });

  it('dấu đã mua hỏng bị bỏ khi nạp', () => {
    const s = migrate({ schemaVersion: 9, savings: [{ id: 'g', name: 'Q', target: 100, createdAt: T, items: [{ id: 'x', name: 'A', price: 100, bought: { date: 5 } }] }] });
    expect(s.savings[0].items?.[0]).toEqual({ id: 'x', name: 'A', price: 100 });
  });
});

describe('schema 10: gửi tiết kiệm không trừ số dư', () => {
  it('dữ liệu schema 9 (số dư đã bị trừ tiền gửi) được cộng lại phần gửi ròng; nạp lần nữa không cộng thêm', () => {
    const raw = {
      schemaVersion: 9,
      balance: 373_800,
      savings: [{ id: 'g', name: 'GF', target: 1_000_000, createdAt: T }],
      ledger: [
        { kind: 'saving', id: 'a', date: T, monthId: '2026-12', goalId: 'g', amount: 250_000 },
        { kind: 'saving', id: 'b', date: T, monthId: '2026-12', goalId: 'g', amount: -40_000 },
        { kind: 'expense', id: 'c', date: T, monthId: '2026-12', amount: 10_000, label: 'x', sourceText: 'x' },
      ],
    };
    const s = migrate(raw);
    expect(s.schemaVersion).toBe(10);
    expect(s.balance).toBe(583_800);
    expect(migrate(s).balance).toBe(583_800);
  });

  it('đồng bộ: máy chủ còn bản 9, máy này đã lên 10 → gộp ra số dư đúng, không cộng hai lần', () => {
    const v9 = { ...emptyState(), schemaVersion: 9, balance: 4_000_000, savings: [{ id: 'g', name: 'Xe', target: 5_000_000, createdAt: T }], ledger: [{ kind: 'saving' as const, id: 'a', date: T, monthId: '2026-12', goalId: 'g', amount: 1_000_000 }] };
    const base = migrate(v9);
    const local = migrate(v9);
    const remote = migrate({ ...v9, ledger: [...v9.ledger, { kind: 'expense', id: 'e', date: T, monthId: '2026-12', amount: 100_000, label: 'cafe', sourceText: 'cafe' }], balance: 3_900_000 });
    const m = migrate(mergeStates(base, local, remote));
    expect(m.balance).toBe(4_900_000);
  });
});
