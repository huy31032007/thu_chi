import { describe, expect, it } from 'vitest';
import { migrate, emptyState } from '../src/app/migrate';
import { todayView } from '../src/app/derive';
import { makePlanItem } from '../src/core/plan';
import { balanceEffect } from '../src/core/ledger';
import { safeToSpend, generateOccurrences } from '../src/core/cashflow';
import type { LedgerEntry } from '../src/core/types';

const K = 1000;
const T = '2026-12-11';
const M = '2026-12';

/** Dữ liệu từ thời còn "ngân sách linh hoạt": Đi chơi 500 (đã chia 500), chi gắn ngân sách và một bút toán gỡ hụt. */
function legacyRaw() {
  const item = (section: 'income' | 'expense' | 'allocation', label: string, amount: number, id: string) =>
    ({ ...makePlanItem({ section, sourceText: `${label} ${amount / K}`, label, unitAmount: amount, quantity: 1, amount }, id), dateRule: { kind: 'none' as const }, graceDays: 0 });
  const fun = { ...item('allocation', 'Đi chơi', 500 * K, 'fun'), isRemainder: false };
  const ledger = [
    { kind: 'expense', id: 'q1', date: '2026-12-05', monthId: M, amount: 45 * K, label: 'cafe', sourceText: 'cafe 45k', budgetItemId: 'fun' },
    { kind: 'release', id: 'r1', date: '2026-12-06', monthId: M, budgetItemId: 'fun', amount: 100 * K },
  ] as LedgerEntry[];
  return {
    ...emptyState(),
    balance: 2000 * K,
    balanceSetAt: '2026-12-01',
    months: { [M]: { id: M, items: [fun] } },
    ledger,
    splits: {
      s1: { inflowOccId: 'x', monthId: M, label: 'lương', received: 500 * K, rows: [{ key: 'alloc:fun', kind: 'alloc', label: 'Đi chơi', amount: 500 * K }], done: [], waiting: null, createdAt: '2026-12-01' },
    },
  };
}

describe('dữ liệu cũ có phong bì / gỡ hụt', () => {
  it('nạp lại: số dư giữ nguyên, release không đổi số dư, chi gắn ngân sách là chi thường', () => {
    const s = migrate(JSON.parse(JSON.stringify(legacyRaw())));
    expect(s.balance).toBe(2000 * K);
    expect(s.ledger.map((e) => [e.kind, balanceEffect(e)])).toEqual([['expense', -45 * K], ['release', 0]]);
    expect(s.ledger).toHaveLength(2);
  });

  it('Tiêu được hôm nay không còn trừ tiền đang giữ của ngân sách cũ', () => {
    const s = migrate(JSON.parse(JSON.stringify(legacyRaw())));
    const occ = generateOccurrences(s.months[M].items, M);
    const reserved = safeToSpend(occ, {}, T, s.balance, s.settings.floor).reserved;
    const v = todayView(s, T);
    // Trước đây: balance − floor − held − reserved, held = 500 − 45 − 100 = 355k. Nay bỏ held.
    expect(v.sts.safe).toBe(s.balance - s.settings.floor - reserved);
    expect(v.sts.safe - (s.balance - s.settings.floor - reserved - 355 * K)).toBe(355 * K);
  });
});
