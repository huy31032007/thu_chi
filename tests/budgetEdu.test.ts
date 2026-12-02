import { describe, expect, it } from 'vitest';
import { effectiveBudgets, outsideBudget, budgetLines } from '../src/core/budget';
import { emptyState } from '../src/app/migrate';
import { monthExpenseTxns } from '../src/app/derive';
import { addSession, applyRemoteState, getState, payTuition, setBudget } from '../src/app/state';
import type { PlanItem } from '../src/core/types';

const M = '2026-12';
const hoc: PlanItem = {
  id: 'hoc', section: 'expense', sourceText: 'Học tiếng Trung 275k', label: 'Học tiếng Trung', unitAmount: 275_000, quantity: 1, amount: 275_000,
  priority: 1, isRemainder: false, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false,
  groupId: 'hoc-folder', bySession: true,
};

describe('Học tiếng Trung (theo buổi) thuộc nhãn Giáo dục', () => {
  const setup = () => {
    applyRemoteState({
      ...emptyState(),
      tags: [{ id: 'tag:giao-duc', name: 'Giáo dục' }],
      months: { [M]: { id: M, items: [{ ...hoc, quantity: 1 }], groups: [{ id: 'hoc-folder', section: 'expense', name: 'Học' }] } },
    });
    addSession('hoc', 'Học tiếng Trung', M, '2026-12-01');
    payTuition('hoc', M, '2026-12-02');
  };
  it('chưa đặt hạn mức Giáo dục → nằm ở chi ngoài ngân sách, dưới nhãn Giáo dục', () => {
    setup();
    const tx = monthExpenseTxns(getState(), M);
    expect(tx).toHaveLength(1);
    expect(tx[0].tags).toContain('tag:giao-duc');
    expect(outsideBudget([], tx).byTag[0].tagId).toBe('tag:giao-duc');
  });
  it('đặt hạn mức Giáo dục → tính vào ngân sách Giáo dục, không còn ở ngoài', () => {
    setup();
    setBudget(M, 'tag:giao-duc', 1_000_000);
    const s = getState();
    const bs = effectiveBudgets(s.budgets, M, s.tags.map((t) => t.id));
    const tx = monthExpenseTxns(s, M);
    expect(budgetLines(bs, tx)[0].spent).toBeGreaterThan(0);
    expect(outsideBudget(bs.map((b) => b.tagId), tx).total).toBe(0);
  });
});
