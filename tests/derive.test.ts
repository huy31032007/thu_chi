import { describe, expect, it } from 'vitest';
import { summaryOf } from '../src/app/derive';
import { emptyState, type AppState } from '../src/app/migrate';
import { makePlanItem } from '../src/core/plan';
import type { TeachSession } from '../src/core/types';

const K = 1000;
const salary = makePlanItem({ section: 'income', sourceText: 'lương 5000', label: 'lương', unitAmount: 5000 * K, quantity: 1, amount: 5000 * K }, 'salary');
const rent = makePlanItem({ section: 'expense', sourceText: 'thuê nhà 2000', label: 'thuê nhà', unitAmount: 2000 * K, quantity: 1, amount: 2000 * K }, 'rent');
const ts = (id: string, date: string, extra: Partial<TeachSession> = {}): TeachSession => ({ id, studentId: 'st', date, rate: 160 * K, ...extra });

const stateOf = (teachSessions: TeachSession[]): AppState => ({
  ...emptyState(),
  months: { '2026-12': { id: '2026-12', items: [salary, rent] } },
  students: [{ id: 'st', name: 'An', rate: 160 * K, createdAt: '2026-11-01' }],
  teachSessions,
});

describe('summaryOf cộng thu nhập đi dạy', () => {
  it('chỉ tính buổi trong tháng, đã thu hay chưa đều tính; tháng khác không bị ảnh hưởng', () => {
    const s = stateOf([ts('a', '2026-12-02'), ts('b', '2026-12-09', { paymentId: 'p' }), ts('c', '2026-11-30'), ts('d', '2027-01-01')]);
    const m = summaryOf(s, '2026-12');
    expect(m.income).toBe(5000 * K + 320 * K);
    expect(m.surplus).toBe(3000 * K + 320 * K);
    expect(summaryOf(s, '2026-11').income).toBe(160 * K); // tháng 11 chỉ có thu đi dạy
  });

  it('buổi của học sinh không còn hồ sơ (vd bị xoá ở máy kia) không được cộng', () => {
    const s = stateOf([ts('a', '2026-12-02'), ts('o', '2026-12-03', { studentId: 'ghost' })]);
    expect(summaryOf(s, '2026-12').income).toBe(5000 * K + 160 * K);
  });

  it('không có buổi dạy thì tổng thu như cũ', () => {
    const m = summaryOf(stateOf([]), '2026-12');
    expect([m.income, m.surplus]).toEqual([5000 * K, 3000 * K]);
  });
});
