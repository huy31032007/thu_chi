import { describe, expect, it } from 'vitest';
import { forecast, generateOccurrences, incomeAmount, receivedAmountOf } from '../src/core/cashflow';
import { computeMonth } from '../src/core/engine';
import { isEducationLabel } from '../src/core/classify';
import { parseLine } from '../src/core/parser/line';
import { autoSession, GROUP_EXPENSE_EDU, GROUP_INCOME_EDU, DEFAULT_GROUPS, makePlanItem, toGrouped, withEducationGroups } from '../src/core/plan';
import { applySessions, earnedOf, makeSession, remapSessions, removeLatestSession, sessionsDoneMap } from '../src/core/sessions';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const item = (label: string, unit: number, qty: number, extra: Partial<PlanItem> = {}): PlanItem => {
  const p = parseLine(`${label} ${unit / K}x${qty}`);
  if (!p.ok) throw new Error(p.message);
  return {
    ...makePlanItem({ section: 'income', sourceText: label, label: p.label, unitAmount: unit, quantity: qty, amount: unit * qty }, label),
    ...extra,
  };
};

describe('thư mục Giáo dục mặc định', () => {
  it('Giáo dục đứng đầu mỗi nhóm', () => {
    expect(DEFAULT_GROUPS.filter((g) => g.section === 'income')[0].id).toBe(GROUP_INCOME_EDU);
    expect(DEFAULT_GROUPS.filter((g) => g.section === 'expense')[0].id).toBe(GROUP_EXPENSE_EDU);
  });
  it('withEducationGroups: chèn khi thiếu, giữ thứ tự người dùng, không nhân đôi', () => {
    const mine = [{ id: 'x', section: 'expense' as const, name: 'Ăn uống' }, { id: 'y', section: 'income' as const, name: 'Thu khác' }];
    const g = withEducationGroups(mine);
    expect(g.map((x) => x.id)).toEqual(['chi-giao-duc', 'x', 'thu-giao-duc', 'y']);
    expect(withEducationGroups(g)).toEqual(g);
  });
  it('khoản dạy/học mới tự vào thư mục Giáo dục; khoản khác thì không', () => {
    expect(isEducationLabel('Dạy thêm 2')).toBe(true);
    expect(isEducationLabel('học phí')).toBe(true);
    expect(isEducationLabel('Xăng')).toBe(false);
    expect(isEducationLabel('Khoá học IELTS')).toBe(true); // bỏ dấu: "khoa hoc"
    expect(isEducationLabel('hoc phi')).toBe(true);
    expect(isEducationLabel('xang day them')).toBe(true); // khớp theo từ, vị trí nào cũng được
    expect(isEducationLabel('dayroom')).toBe(false);
    expect(isEducationLabel('Dạy học lớp 9')).toBe(true);
    expect(isEducationLabel('Đi học tiếng Anh')).toBe(true);
  });
  it('toGrouped + autoSession: "dạy thêm 160x4" → Giáo dục, theo buổi', () => {
    const t = toGrouped(item('dạy thêm 1', 160 * K, 4));
    expect(t.groupId).toBe(GROUP_INCOME_EDU);
    expect(t.bySession).toBe(true);
    const one = toGrouped(item('dạy thêm lẻ', 200 * K, 1));
    expect(one.groupId).toBe(GROUP_INCOME_EDU);
    expect(one.bySession).toBeUndefined();
    expect(toGrouped(item('bố cho', 1600 * K, 1)).groupId).toBe('thu-co-dinh');
    expect(autoSession({ ...t, bySession: false }).bySession).toBe(false); // đã chọn tay → giữ
  });
});

describe('sổ buổi: tiền tự nhảy lên', () => {
  const dayThem = { ...item('dạy thêm 1', 160 * K, 4), bySession: true, groupId: GROUP_INCOME_EDU };
  const logs = [
    makeSession('a', 'dạy thêm 1', '2026-12', '2026-12-02'),
    makeSession('b', 'dạy thêm 1', '2026-12', '2026-12-09', 2),
    makeSession('c', 'dạy thêm 1', '2026-11', '2026-11-20'),
  ];

  it('đếm theo tháng', () => {
    expect(sessionsDoneMap(logs, '2026-12')).toEqual({ 'dạy thêm 1': 3 });
    expect(sessionsDoneMap(logs, '2026-11')).toEqual({ 'dạy thêm 1': 1 });
    expect(sessionsDoneMap(logs, '2026-10')).toEqual({});
  });

  it('chưa vượt kế hoạch: tiền giữ 640k; vượt thì nhảy lên', () => {
    const [x] = applySessions([dayThem], { 'dạy thêm 1': 3 });
    expect([x.amount, x.sessionsDone, earnedOf(x)]).toEqual([640 * K, 3, 480 * K]);
    const [y] = applySessions([dayThem], { 'dạy thêm 1': 6 });
    expect([y.amount, earnedOf(y)]).toEqual([960 * K, 960 * K]); // 6 buổi × 160k
  });

  it('kế hoạch 0 buổi: tiền chỉ có khi ghi buổi (đúng ý "tính thêm sau khi dạy")', () => {
    const zero = { ...dayThem, quantity: 0, amount: 0 };
    expect(applySessions([zero], {})[0].amount).toBe(0);
    expect(applySessions([zero], { 'dạy thêm 1': 2 })[0].amount).toBe(320 * K);
  });

  it('không đổi gì thì giữ nguyên tham chiếu mảng; khoản thường không bị đụng', () => {
    const plain = item('bố cho', 1600 * K, 1);
    const arr = [plain];
    expect(applySessions(arr, { x: 5 })).toBe(arr);
    const once = applySessions([dayThem], { 'dạy thêm 1': 3 });
    expect(applySessions(once, { 'dạy thêm 1': 3 })).toBe(once);
  });

  it('ảnh hưởng tổng tháng: thu tăng, phần còn lại tăng', () => {
    const base = computeMonth([dayThem]);
    const jumped = computeMonth(applySessions([dayThem], { 'dạy thêm 1': 6 }));
    expect(base.income).toBe(640 * K);
    expect(jumped.income).toBe(960 * K);
    expect(jumped.surplus - base.surplus).toBe(320 * K);
  });

  it('bỏ 1 buổi gần nhất: giảm count hoặc xoá bản ghi, không đụng tháng khác', () => {
    const a = removeLatestSession(logs, 'dạy thêm 1', '2026-12');
    expect(sessionsDoneMap(a, '2026-12')).toEqual({ 'dạy thêm 1': 2 });
    expect(a.find((l) => l.id === 'b')?.count).toBe(1);
    const b = removeLatestSession(a, 'dạy thêm 1', '2026-12');
    const c = removeLatestSession(b, 'dạy thêm 1', '2026-12');
    expect(sessionsDoneMap(c, '2026-12')).toEqual({});
    expect(sessionsDoneMap(c, '2026-11')).toEqual({ 'dạy thêm 1': 1 });
    expect(removeLatestSession(c, 'dạy thêm 1', '2026-12')).toEqual(c); // không có gì để bỏ
    expect(logs).toHaveLength(3); // không đổi mảng gốc
  });

  it('remapSessions: chỉ đổi id trong đúng tháng, không có gì đổi thì giữ tham chiếu', () => {
    const r = remapSessions(logs, '2026-12', { 'dạy thêm 1': 'moi' });
    expect(sessionsDoneMap(r, '2026-12')).toEqual({ moi: 3 });
    expect(sessionsDoneMap(r, '2026-11')).toEqual({ 'dạy thêm 1': 1 });
    expect(remapSessions(logs, '2026-10', { 'dạy thêm 1': 'moi' })).toBe(logs);
  });

  it('từ chối số buổi không hợp lệ', () => {
    expect(() => makeSession('x', 'i', '2026-12', '2026-12-01', 0)).toThrow();
    expect(() => makeSession('x', 'i', '2026-12', '2026-12-01', 1.5)).toThrow();
  });
});

describe('dòng tiền với thu theo buổi', () => {
  const base = { ...item('dạy thêm 1', 160 * K, 4), bySession: true, groupId: GROUP_INCOME_EDU, dateRule: { kind: 'day' as const, day: 30 } };
  const occOf = (done: number) => generateOccurrences(applySessions([base], { 'dạy thêm 1': done }), '2026-12')[0];

  it('Bình thường dùng kế hoạch; Thận trọng chỉ tính buổi đã dạy', () => {
    const o = occOf(1);
    expect(o.amount).toBe(640 * K);
    expect(o.amountSafe).toBe(160 * K);
    expect(incomeAmount(o, 'normal')).toBe(640 * K);
    expect(incomeAmount(o, 'safe')).toBe(160 * K);
    const run = (mode: 'normal' | 'safe') =>
      forecast({ balance: 0, today: '2026-12-29', occurrences: [o], status: {}, mode, days: 3, floor: 0 })[1].end;
    expect(run('normal')).toBe(640 * K);
    expect(run('safe')).toBe(160 * K);
  });

  it('nhận tiền: theo buổi đã dạy; chưa dạy buổi nào thì theo kế hoạch', () => {
    expect(receivedAmountOf(occOf(3))).toBe(480 * K);
    expect(receivedAmountOf(occOf(0))).toBe(640 * K);
    expect(receivedAmountOf(occOf(6))).toBe(960 * K);
  });

  it('hằng tuần: Thận trọng chỉ tính buổi đã dạy, rải vào các lần sớm nhất', () => {
    const weekly = { ...base, dateRule: { kind: 'weekly' as const, weekday: 1 } };
    const occ = (done: number) => generateOccurrences(applySessions([weekly], { 'dạy thêm 1': done }), '2026-12');
    const o1 = occ(1);
    expect(o1.map((o) => o.amount)).toEqual([160 * K, 160 * K, 160 * K, 160 * K]);
    expect(o1.map((o) => o.amountSafe)).toEqual([160 * K, 0, 0, 0]);
    const o6 = occ(6); // dạy nhiều hơn kế hoạch: lần cuối gánh phần thêm
    expect(o6.map((o) => o.amountSafe)).toEqual(o6.map((o) => o.amount));
    expect(o6.reduce((a, o) => a + (o.amountSafe ?? 0), 0)).toBe(960 * K);
    const safeEnd = forecast({ balance: 0, today: '2026-12-01', occurrences: o1, status: {}, mode: 'safe', days: 31, floor: 0 }).at(-1)!.end;
    expect(safeEnd).toBe(160 * K);
  });

  it('khoản thường không có amountSafe', () => {
    const o = generateOccurrences([{ ...item('bố cho', 1600 * K, 1), dateRule: { kind: 'day', day: 5 } }], '2026-12')[0];
    expect(o.amountSafe).toBeUndefined();
    expect(receivedAmountOf(o)).toBe(1600 * K);
  });
});
