import { beforeEach, describe, expect, it } from 'vitest';
import { budgetLines, effectiveBudgets, incomeRatio, outsideBudget, parseLimit, type Budget, type SpendTxn } from '../src/core/budget';
import { emptyState } from '../src/app/migrate';
import { monthExpenseTxns, paidOf } from '../src/app/derive';
import { addQuickExpense, applyRemoteState, deleteBudget, deleteEntry, getState, setBudget } from '../src/app/state';

const K = 1000;
const b = (month: string, tagId: string, limit: number, extra: Partial<Budget> = {}): Budget => ({
  id: `${month}:${tagId}`,
  tagId,
  month,
  limit,
  isRecurring: true,
  ...extra,
});
const tx = (id: string, amount: number, tags: string[]): SpendTxn => ({ id, label: id, amount, source: 'quick', tags });

describe('effectiveBudgets: kế thừa theo tháng', () => {
  const tags = ['tag:an', 'tag:choi', 'tag:ny'];
  it('tháng sau kế thừa bản lặp lại gần nhất; bản riêng của tháng thắng', () => {
    const all = [b('2026-11', 'tag:an', 2000 * K), b('2026-12', 'tag:an', 1500 * K), b('2026-11', 'tag:choi', 500 * K)];
    const dec = effectiveBudgets(all, '2026-12', tags);
    expect(dec.find((x) => x.tagId === 'tag:an')).toMatchObject({ limit: 1500 * K, inherited: false });
    expect(dec.find((x) => x.tagId === 'tag:choi')).toMatchObject({ limit: 500 * K, inherited: true });
    expect(effectiveBudgets(all, '2026-10', tags)).toEqual([]);
  });
  it('không lặp lại thì không kế thừa; mốc xoá dừng kế thừa; nhãn đã xoá bị bỏ', () => {
    const all = [b('2026-11', 'tag:an', 2000 * K, { isRecurring: false }), b('2026-10', 'tag:choi', 500 * K), b('2026-12', 'tag:choi', 0, { removed: true }), b('2026-11', 'tag:mat', 9 * K)];
    expect(effectiveBudgets(all, '2026-12', tags)).toEqual([]);
    expect(effectiveBudgets(all, '2026-11', tags).map((x) => x.tagId).sort()).toEqual(['tag:an', 'tag:choi']);
  });
});

describe('budgetLines / outsideBudget', () => {
  const budgets = effectiveBudgets([b('2026-12', 'tag:an', 200 * K), b('2026-12', 'tag:choi', 100 * K)], '2026-12', ['tag:an', 'tag:choi']);
  const txns = [tx('a', 150 * K, ['tag:an']), tx('b', 120 * K, ['tag:choi']), tx('c', 30 * K, ['tag:xe']), tx('d', 20 * K, [])];
  it('đã chi, còn lại, %, mức; % cao nhất lên đầu', () => {
    const lines = budgetLines(budgets, txns);
    expect(lines.map((l) => [l.budget.tagId, l.spent, l.remaining, l.percent, l.level])).toEqual([
      ['tag:choi', 120 * K, -20 * K, 120, 'over'],
      ['tag:an', 150 * K, 50 * K, 75, 'warn'],
    ]);
  });
  it('chi ngoài ngân sách gồm nhãn chưa có ngân sách và giao dịch không nhãn', () => {
    const o = outsideBudget(['tag:an', 'tag:choi'], txns);
    expect(o.total).toBe(50 * K);
    expect(o.byTag).toEqual([
      { tagId: 'tag:xe', amount: 30 * K, count: 1 },
      { tagId: '', amount: 20 * K, count: 1 },
    ]);
  });
});

describe('incomeRatio', () => {
  it('ngưỡng màu và các trường hợp biên', () => {
    expect(incomeRatio(1000, 500)).toMatchObject({ percent: 50, bar: 50, level: 'ok' });
    expect(incomeRatio(1000, 700)).toMatchObject({ level: 'warn' });
    expect(incomeRatio(1000, 901)).toMatchObject({ level: 'over' });
    expect(incomeRatio(800, 900)).toMatchObject({ percent: 112.5, bar: 100, level: 'over' });
    expect(incomeRatio(0, 100)).toMatchObject({ percent: null, bar: 100, label: 'Chưa có nguồn thu' });
    expect(incomeRatio(0, 0)).toMatchObject({ percent: 0, bar: 0 });
  });
});

describe('parseLimit', () => {
  it('phân tách nghìn, k/tr, số trơn; từ chối âm và 0', () => {
    expect(parseLimit('500.000')).toBe(500_000);
    expect(parseLimit('1,500,000')).toBe(1_500_000);
    expect(parseLimit('500k')).toBe(500_000);
    expect(parseLimit('1tr5')).toBe(1_500_000);
    expect(parseLimit('500')).toBe(500_000);
    expect(parseLimit('250000')).toBe(250_000);
    expect(parseLimit('-5')).toBeNull();
    expect(parseLimit('0')).toBeNull();
    expect(parseLimit('abc')).toBeNull();
  });
});

describe('ngân sách trong state: đã chi tự nhảy theo giao dịch', () => {
  const M = '2026-12';
  const T = '2026-12-02';
  beforeEach(() => applyRemoteState({ ...emptyState(), tags: [{ id: 'tag:an-uong', name: 'Ăn uống' }] }));

  it('thêm / xoá chi nhanh có nhãn → đã chi cập nhật ngay; tổng chi khớp paidOf', () => {
    expect(setBudget(M, 'tag:an-uong', 200 * K)).toBeNull();
    addQuickExpense('bún 45k #Ăn-uống', T);
    addQuickExpense('xăng 50k', T);
    const lines = () => budgetLines(effectiveBudgets(getState().budgets, M, ['tag:an-uong']), monthExpenseTxns(getState(), M));
    expect(lines()[0]).toMatchObject({ spent: 45 * K, remaining: 155 * K, percent: 23 });
    expect(monthExpenseTxns(getState(), M).reduce((a, t) => a + t.amount, 0)).toBe(paidOf(getState(), M, 'expense'));
    for (const e of getState().ledger) deleteEntry(e.id);
    expect(lines()[0]).toMatchObject({ spent: 0, percent: 0 });
  });

  it('sửa hạn mức giữ nguyên đã chi; xoá ngân sách giữ nhãn và giao dịch; hạn mức ≤ 0 bị từ chối', () => {
    setBudget(M, 'tag:an-uong', 100 * K);
    addQuickExpense('bún 80k #Ăn-uống', T);
    setBudget(M, 'tag:an-uong', 50 * K);
    const l = budgetLines(effectiveBudgets(getState().budgets, M, ['tag:an-uong']), monthExpenseTxns(getState(), M))[0];
    expect([l.spent, l.remaining, l.percent, l.level]).toEqual([80 * K, -30 * K, 160, 'over']);
    expect(setBudget(M, 'tag:an-uong', 0)).toBe('Hạn mức phải lớn hơn 0');
    deleteBudget(M, 'tag:an-uong');
    expect(effectiveBudgets(getState().budgets, M, ['tag:an-uong'])).toEqual([]);
    expect(effectiveBudgets(getState().budgets, '2027-01', ['tag:an-uong'])).toEqual([]);
    expect(getState().tags).toHaveLength(1);
    expect(getState().ledger).toHaveLength(1);
  });
});
