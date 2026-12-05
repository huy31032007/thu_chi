import { describe, expect, it } from 'vitest';
import { computeUpcomingAutoPayAlert } from '../src/core/autopay';
import { generateOccurrences, safeToSpend, type StatusMap } from '../src/core/cashflow';
import { suggestDeficitFixes } from '../src/core/deficit';
import { computeMonth } from '../src/core/engine';
import { balanceEffect, makeQuickExpense, reconcileBalance } from '../src/core/ledger';
import { parseLine } from '../src/core/parser/line';
import { parseNote } from '../src/core/parser/note';
import { makePlanItem, normalizeRemainder } from '../src/core/plan';
import { closeMonth } from '../src/core/rollover';
import type { LedgerEntry, PlanItem } from '../src/core/types';
import { ORIGINAL_NOTE } from './fixtures';

const K = 1000;
let n = 0;
function plan(): PlanItem[] {
  return normalizeRemainder(parseNote(ORIGINAL_NOTE).items.map((i) => makePlanItem(i, `l${n++}`))).map((i) =>
    i.label === 'quỹ' || i.label === 'xăng' ? { ...i, dateRule: { kind: 'none' as const } } : { ...i, graceDays: 0 },
  );
}
const items = plan();
const summary = computeMonth(items);
const occ = generateOccurrences(items, '2026-12');

describe('Chi nhanh: trừ thẳng số dư và Tiêu được hôm nay', () => {
  const base = safeToSpend(occ, {}, '2026-12-11', 2000 * K, 200 * K);

  it('chi 45k: số dư giảm 45k, Tiêu được giảm đúng 45k', () => {
    const p = parseLine('cafe 45k');
    if (!p.ok) throw new Error();
    const e = makeQuickExpense({ id: 'q1', date: '2026-12-11', amount: p.amount, label: p.label, sourceText: 'cafe 45k' });
    expect(balanceEffect(e)).toBe(-45 * K);
    expect(safeToSpend(occ, {}, '2026-12-11', 2000 * K + balanceEffect(e), 200 * K).safe).toBe(base.safe - 45 * K);
  });

  it('từ chối số tiền không hợp lệ', () => {
    expect(() => makeQuickExpense({ id: 'x', date: '2026-12-11', amount: 0, label: 'a', sourceText: 'a 0' })).toThrow();
    expect(() => makeQuickExpense({ id: 'x', date: '2026-12-11', amount: 1.5, label: 'a', sourceText: 'a' })).toThrow();
  });
});

describe('reconcileBalance', () => {
  it('chênh dương/âm tạo bút toán, khớp thì null', () => {
    expect(reconcileBalance(2_500_000, 2_300_000, '2026-12-11', 'a')).toMatchObject({ delta: 200_000 });
    const neg = reconcileBalance(1_900_000, 2_300_000, '2026-12-11', 'b')!;
    expect(neg.delta).toBe(-400_000);
    expect(2_300_000 + balanceEffect(neg)).toBe(1_900_000);
    expect(reconcileBalance(5, 5, '2026-12-11', 'c')).toBeNull();
    expect(reconcileBalance(-50_000, 100_000, '2026-12-11', 'd')!.delta).toBe(-150_000);
  });
});

describe('computeUpcomingAutoPayAlert', () => {
  it('gộp thẻ tự trừ 3 ngày tới, gồm đệm tỷ giá USD', () => {
    const its = items.map((i) => (i.label === 'claude' ? { ...i, currency: 'USD' as const, fxBufferPct: 3, wallet: 'card' as const } : i));
    const o = generateOccurrences(its, '2026-12');
    const a = computeUpcomingAutoPayAlert({ occurrences: o, status: {}, today: '2026-11-30', available: 500 * K }, 3)!;
    // 30/11 + 3 ngày = 03/12 → chỉ Claude (02/12)
    expect(a.lines.map((l) => l.occ.label)).toEqual(['claude']);
    expect(a.total).toBe(618 * K);
    expect(a.fxBuffer).toBe(18 * K);
    expect(a.byWallet.card).toBe(618 * K);
    expect(a.shortBy).toBe(118 * K);
    // Khoản quá hạn chưa trả vẫn được cảnh báo (tính vào hôm nay)
    const overdue = computeUpcomingAutoPayAlert({ occurrences: o, status: {}, today: '2026-12-09' }, 3)!;
    expect(overdue.lines.map((l) => [l.occ.label, l.date])).toEqual([['claude', '2026-12-09'], ['icloud', '2026-12-09']]);
    const paid: StatusMap = Object.fromEntries(o.filter((x) => x.expected < '2026-12-09').map((x) => [x.id, { state: 'done' as const }]));
    expect(computeUpcomingAutoPayAlert({ occurrences: o, status: paid, today: '2026-12-09' }, 3)).toBeNull();
  });
});

describe('suggestDeficitFixes', () => {
  const withFuel = normalizeRemainder(parseNote(ORIGINAL_NOTE).items.map((i) => makePlanItem(i, `d${n++}`))).map((i) =>
    i.label === 'quỹ' ? { ...i, dateRule: { kind: 'none' as const } } : i,
  );
  const o2 = generateOccurrences(withFuel, '2026-12');
  const f = { balance: 300 * K, today: '2026-12-03', occurrences: o2.filter((x) => x.label !== 'claude'), status: {} as StatusMap, mode: 'safe' as const, days: 28, floor: 200 * K };

  it('không hụt → không gợi ý', () => {
    const r = suggestDeficitFixes({ forecast: { ...f, balance: 5000 * K } });
    expect(r.shortfall).toBeNull();
    expect(r.fixes).toEqual([]);
  });

  it('hụt ngày 07/12 do xăng trước khi bố cho về muộn nhất 08/12 → dời xăng qua 09/12', () => {
    const r = suggestDeficitFixes({ forecast: f });
    expect(r.shortfall?.date).toBe('2026-12-07');
    // Đợt hụt 07–08/12: thấp nhất ngày 08 (iCloud trừ trước khi bố cho về) → thiếu 120k
    expect(r.shortfall?.shortBy).toBe(120 * K);
    expect(r.shortfall?.end).toBe('2026-12-08');
    // Dời xăng 07/12 qua 09/12: đợt 07–08 còn thấp nhất 300 − 90 = 210k ≥ 200k → gỡ được
    expect(r.fixes[0]).toMatchObject({ kind: 'postpone', label: 'xăng', from: '2026-12-07', to: '2026-12-09', newLowest: 210 * K, resolves: true });
  });
});

describe('closeMonth', () => {
  it('chốt tháng: thu/chi thực tế, đề xuất chia phần dư', () => {
    const status: StatusMap = {};
    for (const o of occ) status[o.id] = { state: 'done', amount: o.label === 'dạy thêm 2' ? 1400 * K : o.amount };
    const ledger: LedgerEntry[] = [
      makeQuickExpense({ id: 'a', date: '2026-12-05', amount: 300 * K, label: 'đi chơi', sourceText: '' }),
      makeQuickExpense({ id: 'b', date: '2026-12-06', amount: 50 * K, label: 'sửa xe', sourceText: '' }),
      makeQuickExpense({ id: 'c', date: '2026-12-07', amount: 900 * K, label: 'quà', sourceText: '' }),
      { kind: 'transfer', id: 't', date: '2026-12-08', monthId: '2026-12', target: 'stocks', amount: 100 * K },
      { kind: 'adjust', id: 'j', date: '2026-12-09', monthId: '2026-12', delta: -20 * K, actual: 0, computed: 20 * K },
      makeQuickExpense({ id: 'z', date: '2027-01-01', amount: 999 * K, label: 'khác tháng', sourceText: '' }),
    ];
    const c = closeMonth({ monthId: '2026-12', occurrences: occ, status, ledger, summary, maxTransferable: 10_000 * K });
    expect(c.actualIncome).toBe(4640 * K);
    expect(c.actualFixed).toBe(2100 * K); // không có quỹ & xăng (không có ngày)
    expect(c.quickSpent).toBe(1250 * K);
    expect(c.actualNet).toBe(4640 * K - 2100 * K - 1250 * K - 100 * K - 20 * K);
    expect(c.leftover).toBe(1170 * K);
    expect(c.transferred).toEqual({ stocks: 100 * K });
    expect(c.suggestion).toEqual({ stocks: 1170 * K });
    const capped = closeMonth({ monthId: '2026-12', occurrences: occ, status, ledger, summary, maxTransferable: 400 * K });
    expect(capped.leftover).toBe(400 * K);
  });

  it('dữ liệu cũ còn bút toán chuyển target "buffer": vẫn tính vào đã chuyển, không ra NaN', () => {
    const old = { kind: 'transfer', id: 't', date: '2026-12-08', monthId: '2026-12', target: 'buffer', amount: 100 * K } as unknown as LedgerEntry;
    const c = closeMonth({ monthId: '2026-12', occurrences: [], status: {}, ledger: [old], summary, maxTransferable: 0 });
    expect(c.transferred).toEqual({ stocks: 100 * K });
    expect(Number.isFinite(c.actualNet)).toBe(true);
    expect(c.actualNet).toBe(-100 * K);
  });
});
