import { describe, expect, it } from 'vitest';
import { forecast, generateOccurrences } from '../src/core/cashflow';
import { computeMonth } from '../src/core/engine';
import { isEducationLabel } from '../src/core/classify';
import { parseLine } from '../src/core/parser/line';
import { autoSession, GROUP_EXPENSE_EDU, GROUP_INCOME_EDU, DEFAULT_GROUPS, isEduGroup, makePlanItem, toGrouped, withEducationGroups } from '../src/core/plan';
import { applySessions, logAmount, makeSession, sessionAmountMap, unpaidAmountMap, remapSessions, removeLatestSession, sessionsDoneMap } from '../src/core/sessions';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const item = (label: string, unit: number, qty: number, extra: Partial<PlanItem> = {}, section: 'income' | 'expense' = 'expense'): PlanItem => {
  const p = parseLine(`${label} ${unit / K}x${qty}`);
  if (!p.ok) throw new Error(p.message);
  return {
    ...makePlanItem({ section, sourceText: label, label: p.label, unitAmount: unit, quantity: qty, amount: unit * qty }, label),
    ...extra,
  };
};

describe('thư mục Giáo dục mặc định', () => {
  it('chỉ còn Giáo dục (đi học) đứng đầu nhóm Chi; nhóm Thu không còn thư mục giáo dục', () => {
    expect(DEFAULT_GROUPS.filter((g) => g.section === 'expense')[0].id).toBe(GROUP_EXPENSE_EDU);
    expect(DEFAULT_GROUPS.filter((g) => g.section === 'income').map((g) => g.id)).toEqual(['thu-co-dinh']);
    expect(DEFAULT_GROUPS.some((g) => g.id === GROUP_INCOME_EDU)).toBe(false);
  });
  it('isEduGroup vẫn nhận cả thư mục thu cũ để dữ liệu cũ còn lọc được', () => {
    expect(isEduGroup(GROUP_INCOME_EDU)).toBe(true);
    expect(isEduGroup(GROUP_EXPENSE_EDU)).toBe(true);
    expect(isEduGroup('thu-co-dinh')).toBe(false);
  });
  it('withEducationGroups: chỉ chèn thư mục Chi giáo dục khi thiếu, giữ thứ tự người dùng, không nhân đôi', () => {
    const mine = [{ id: 'x', section: 'expense' as const, name: 'Ăn uống' }, { id: 'y', section: 'income' as const, name: 'Thu khác' }];
    const g = withEducationGroups(mine);
    expect(g.map((x) => x.id)).toEqual(['chi-giao-duc', 'x', 'y']);
    expect(withEducationGroups(g)).toEqual(g);
  });
  it('nhãn nhận diện giáo dục', () => {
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
  it('toGrouped + autoSession: khoản CHI "học thêm 160x4" → Giáo dục (đi học), theo buổi', () => {
    const t = toGrouped(item('học thêm 1', 160 * K, 4));
    expect(t.groupId).toBe(GROUP_EXPENSE_EDU);
    expect(t.bySession).toBe(true);
    const one = toGrouped(item('học thêm lẻ', 200 * K, 1));
    expect(one.groupId).toBe(GROUP_EXPENSE_EDU);
    expect(one.bySession).toBeUndefined();
    expect(toGrouped(item('xăng', 130 * K, 4)).groupId).toBe('chi-co-dinh');
    expect(autoSession({ ...t, bySession: false }).bySession).toBe(false); // đã chọn tay → giữ
  });
  it('khoản THU không còn vào thư mục giáo dục và không tự theo buổi (Đi dạy thay thế)', () => {
    const t = toGrouped(item('học thêm 1', 160 * K, 4, {}, 'income'));
    expect(t.groupId).toBe('thu-co-dinh');
    expect(t.bySession).toBeUndefined();
    expect(autoSession({ ...t, groupId: GROUP_INCOME_EDU }).bySession).toBeUndefined(); // dữ liệu cũ cũng không tự bật
    expect(toGrouped(item('bố cho', 1600 * K, 1, {}, 'income')).groupId).toBe('thu-co-dinh');
  });
});

describe('sổ buổi: tiền tự nhảy lên', () => {
  const dayThem = { ...item('học thêm 1', 160 * K, 4), bySession: true, groupId: GROUP_EXPENSE_EDU };
  const logs = [
    makeSession('a', 'học thêm 1', '2026-12', '2026-12-02'),
    makeSession('b', 'học thêm 1', '2026-12', '2026-12-09', 2),
    makeSession('c', 'học thêm 1', '2026-11', '2026-11-20'),
  ];

  it('đếm theo tháng', () => {
    expect(sessionsDoneMap(logs, '2026-12')).toEqual({ 'học thêm 1': 3 });
    expect(sessionsDoneMap(logs, '2026-11')).toEqual({ 'học thêm 1': 1 });
    expect(sessionsDoneMap(logs, '2026-10')).toEqual({});
  });

  it('khoản chi theo buổi: tiền = số buổi chưa nộp × đơn giá, bỏ qua số buổi dự kiến', () => {
    const [x] = applySessions([dayThem], {}, { 'học thêm 1': 3 });
    expect([x.amount, x.sessionsDone]).toEqual([480 * K, 3]);
    expect(applySessions([dayThem], {}, { 'học thêm 1': 6 })[0].amount).toBe(960 * K);
    expect(applySessions([dayThem], { 'học thêm 1': 4 })[0].amount).toBe(0); // đã nộp hết → 0
    expect(applySessions([dayThem], { 'học thêm 1': 2 }, { 'học thêm 1': 5 })[0].amount).toBe(800 * K); // nợ cả tháng trước
  });

  it('không đổi gì thì giữ nguyên tham chiếu mảng; khoản thường không bị đụng', () => {
    const plain = item('bố cho', 1600 * K, 1, {}, 'income');
    const arr = [plain];
    expect(applySessions(arr, { x: 5 })).toBe(arr);
    const once = applySessions([dayThem], { 'học thêm 1': 3 });
    expect(applySessions(once, { 'học thêm 1': 3 })).toBe(once);
  });

  it('ảnh hưởng tổng tháng: thêm buổi thì chi tăng, phần còn lại giảm', () => {
    const salary = { ...item('lương', 5000 * K, 1, {}, 'income') };
    const base = computeMonth([salary, ...applySessions([dayThem], {}, { 'học thêm 1': 4 })]);
    const jumped = computeMonth([salary, ...applySessions([dayThem], {}, { 'học thêm 1': 6 })]);
    expect(base.expense).toBe(640 * K);
    expect(jumped.expense).toBe(960 * K);
    expect(base.surplus - jumped.surplus).toBe(320 * K);
  });

  it('bỏ 1 buổi gần nhất: giảm count hoặc xoá bản ghi, không đụng tháng khác', () => {
    const a = removeLatestSession(logs, 'học thêm 1', '2026-12');
    expect(sessionsDoneMap(a, '2026-12')).toEqual({ 'học thêm 1': 2 });
    expect(a.find((l) => l.id === 'b')?.count).toBe(1);
    const b = removeLatestSession(a, 'học thêm 1', '2026-12');
    const c = removeLatestSession(b, 'học thêm 1', '2026-12');
    expect(sessionsDoneMap(c, '2026-12')).toEqual({});
    expect(sessionsDoneMap(c, '2026-11')).toEqual({ 'học thêm 1': 1 });
    expect(removeLatestSession(c, 'học thêm 1', '2026-12')).toEqual(c); // không có gì để bỏ
    expect(logs).toHaveLength(3); // không đổi mảng gốc
  });

  it('remapSessions: chỉ đổi id trong đúng tháng, không có gì đổi thì giữ tham chiếu', () => {
    const r = remapSessions(logs, '2026-12', { 'học thêm 1': 'moi' });
    expect(sessionsDoneMap(r, '2026-12')).toEqual({ moi: 3 });
    expect(sessionsDoneMap(r, '2026-11')).toEqual({ 'học thêm 1': 1 });
    expect(remapSessions(logs, '2026-10', { 'học thêm 1': 'moi' })).toBe(logs);
  });

  it('từ chối số buổi không hợp lệ', () => {
    expect(() => makeSession('x', 'i', '2026-12', '2026-12-01', 0)).toThrow();
    expect(() => makeSession('x', 'i', '2026-12', '2026-12-01', 1.5)).toThrow();
  });
});

describe('dòng tiền với chi theo buổi (đi học)', () => {
  const base = { ...item('học thêm 1', 160 * K, 4), bySession: true, groupId: GROUP_EXPENSE_EDU, dateRule: { kind: 'day' as const, day: 30 } };

  it('khoản chi theo buổi không sinh lần chi theo ngày (nộp bằng nút xác nhận)', () => {
    expect(generateOccurrences(applySessions([base], { 'học thêm 1': 3 }), '2026-12')).toEqual([]);
    const weekly = { ...base, dateRule: { kind: 'weekly' as const, weekday: 1 } };
    expect(generateOccurrences([weekly], '2026-12')).toEqual([]);
    expect(forecast({ balance: 2000 * K, today: '2026-12-29', occurrences: [], status: {}, mode: 'safe', days: 3, floor: 0 })[1].end).toBe(2000 * K);
  });

  it('khoản thu thường: số tiền nhận = số tiền kế hoạch', () => {
    const o = generateOccurrences([{ ...item('bố cho', 1600 * K, 1, {}, 'income'), dateRule: { kind: 'day', day: 5 } }], '2026-12')[0];
    expect(o.amount).toBe(1600 * K);
  });
});

describe('đơn giá chốt theo buổi (rate)', () => {
  const it0 = { ...item('học', 100 * K, 0), bySession: true, groupId: GROUP_EXPENSE_EDU };
  const run = (items: typeof it0[], logs: ReturnType<typeof makeSession>[], ledger: never[] = []) =>
    applySessions(items, sessionsDoneMap(logs, '2026-12'), {}, sessionAmountMap(logs, items, '2026-12'), unpaidAmountMap(logs, ledger, items));

  it('đổi đơn giá sau khi ghi không đổi tiền buổi đã ghi; buổi mới theo giá mới; cộng đúng giá trộn', () => {
    const logs = [makeSession('a', 'học', '2026-12', '2026-12-01', 2, 100 * K)];
    const dear = { ...it0, unitAmount: 150 * K };
    expect(run([dear], logs)[0].amount).toBe(200 * K);
    logs.push(makeSession('b', 'học', '2026-12', '2026-12-05', 1, 150 * K));
    expect(run([dear], logs)[0].amount).toBe(350 * K);
  });

  it('khoản trả sau: tiền buổi chưa nộp dùng giá chốt, buổi đã nộp không tính', () => {
    const logs = [makeSession('a', 'học', '2026-11', '2026-11-01', 2, 100 * K), makeSession('b', 'học', '2026-12', '2026-12-01', 1, 150 * K)];
    const dear = { ...it0, unitAmount: 150 * K };
    const ledger = [{ kind: 'expense', id: 'p', date: '2026-11-30', monthId: '2026-11', amount: 200 * K, label: 'x', sourceText: 'x', sessionIds: ['a'] }] as never[];
    expect(unpaidAmountMap(logs, ledger, [dear])).toEqual({ học: 150 * K });
    expect(applySessions([dear], {}, { học: 1 }, {}, unpaidAmountMap(logs, ledger, [dear]))[0].amount).toBe(150 * K);
  });

  it('log cũ không có rate dùng đơn giá hiện tại; planned còn thiếu tính theo đơn giá', () => {
    const l = makeSession('a', 'học', '2026-12', '2026-12-01');
    expect(l.rate).toBeUndefined();
    expect(logAmount(l, 80 * K)).toBe(80 * K);
    expect(run([{ ...it0, section: 'income', quantity: 4 }], [l])[0].amount).toBe(100 * K + 3 * 100 * K);
    const locked = makeSession('b', 'học', '2026-12', '2026-12-01', 1, 60 * K);
    expect(run([{ ...it0, section: 'income', quantity: 4 }], [locked])[0].amount).toBe(60 * K + 300 * K);
  });
});
