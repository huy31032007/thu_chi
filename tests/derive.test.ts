import { describe, expect, it } from 'vitest';
import { effectiveItems, summaryOf } from '../src/app/derive';
import { emptyState, type AppState } from '../src/app/migrate';
import { makePlanItem } from '../src/core/plan';
import type { ItemEntry } from '../src/core/types';

const K = 1000;
const salary = makePlanItem({ section: 'income', sourceText: 'lương 5000', label: 'lương', unitAmount: 5000 * K, quantity: 1, amount: 5000 * K }, 'salary');
const day = makePlanItem({ section: 'income', sourceText: 'dạy 400', label: 'dạy', unitAmount: 400 * K, quantity: 1, amount: 400 * K }, 'day');
const rent = makePlanItem({ section: 'expense', sourceText: 'thuê nhà 2000', label: 'thuê nhà', unitAmount: 2000 * K, quantity: 1, amount: 2000 * K }, 'rent');
const en = (id: string, itemId: string, monthId: string, amount: number): ItemEntry => ({ id, itemId, monthId, date: `${monthId}-05`, amount, received: false });

const stateOf = (entries: ItemEntry[]): AppState => ({
  ...emptyState(),
  months: { '2026-12': { id: '2026-12', items: [salary, day, rent] } },
  entries,
});

describe('summaryOf cộng tiền các buổi con của khoản thu', () => {
  it('khoản có buổi con thì tiền = tổng buổi (thay số dự kiến); tháng khác không bị ảnh hưởng', () => {
    const s = stateOf([en('a', 'day', '2026-12', 160 * K), en('b', 'day', '2026-12', 150 * K), en('c', 'day', '2026-11', 999 * K)]);
    const m = summaryOf(s, '2026-12');
    expect(m.income).toBe(5000 * K + 310 * K);
    expect(m.surplus).toBe(3000 * K + 310 * K);
    expect(effectiveItems(s, '2026-12').find((i) => i.id === 'day')?.entryCount).toBe(2);
  });

  it('không có buổi thì giữ số dự kiến', () => {
    const m = summaryOf(stateOf([]), '2026-12');
    expect([m.income, m.surplus]).toEqual([5400 * K, 3400 * K]);
  });
});
