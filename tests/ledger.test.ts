import { describe, expect, it } from 'vitest';
import { computeUpcomingAutoPayAlert } from '../src/core/autopay';
import { forecast, generateOccurrences, safeToSpend, type StatusMap } from '../src/core/cashflow';
import { suggestDeficitFixes } from '../src/core/deficit';
import { computeMonth, emergencyFundProgress } from '../src/core/engine';
import { balanceEffect, envelopeStatus, makeQuickExpense, reconcileBalance, totalHeld } from '../src/core/ledger';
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
const fun = items.find((i) => i.label === 'Đi chơi unc')!;
const partner = items.find((i) => i.label === 'Người yêu')!;
const summary = computeMonth(items);
const occ = generateOccurrences(items, '2026-12');

function safeWith(balance: number, ledger: LedgerEntry[], funded: Record<string, number>) {
  const held = totalHeld(envelopeStatus(items, summary, ledger, '2026-12', funded));
  const days = forecast({ balance, today: '2026-12-11', occurrences: occ, status: {}, mode: 'safe', days: 20, floor: 200 * K, held });
  return safeToSpend(days, balance, 200 * K, held);
}

describe('Chi nhanh + ngân sách linh hoạt: không trừ kép', () => {
  const funded = { [fun.id]: 500 * K };
  const base = safeWith(2000 * K, [], funded);

  it('gắn ngân sách Đi chơi: số dư giảm 45k, Tiêu được KHÔNG đổi', () => {
    const p = parseLine('cafe 45k');
    if (!p.ok) throw new Error();
    const e = makeQuickExpense({ id: 'q1', date: '2026-12-11', amount: p.amount, label: p.label, sourceText: 'cafe 45k', budgetItemId: fun.id });
    expect(balanceEffect(e)).toBe(-45 * K);
    const after = safeWith(2000 * K + balanceEffect(e), [e], funded);
    expect(after.safe).toBe(base.safe);
    expect(after.held).toBe(base.held - 45 * K);
    const env = envelopeStatus(items, summary, [e], '2026-12', funded).find((x) => x.itemId === fun.id)!;
    expect([env.spent, env.remaining, env.held]).toEqual([45 * K, 455 * K, 455 * K]);
  });

  it('chi đột xuất: Tiêu được giảm ngay đúng 45k', () => {
    const e = makeQuickExpense({ id: 'q2', date: '2026-12-11', amount: 45 * K, label: 'cafe', sourceText: 'cafe 45k' });
    const after = safeWith(2000 * K - 45 * K, [e], funded);
    expect(after.safe).toBe(base.safe - 45 * K);
  });

  it('tiêu vượt phần đã chia: phần vượt mới trừ vào Tiêu được', () => {
    const e = makeQuickExpense({ id: 'q3', date: '2026-12-11', amount: 600 * K, label: 'du lịch', sourceText: 'du lịch 600', budgetItemId: fun.id });
    const after = safeWith(2000 * K - 600 * K, [e], funded);
    expect(after.safe).toBe(base.safe - 100 * K);
    const env = envelopeStatus(items, summary, [e], '2026-12', funded).find((x) => x.itemId === fun.id)!;
    expect(env.over).toBe(true);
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
    const r = suggestDeficitFixes({ forecast: { ...f, balance: 5000 * K }, envelopes: [], cutOrder: ['stocks', 'partner', 'fun'] });
    expect(r.shortfall).toBeNull();
    expect(r.fixes).toEqual([]);
  });

  it('hụt ngày 07/12 do xăng trước khi bố cho về muộn nhất 08/12 → dời xăng qua 09/12', () => {
    const r = suggestDeficitFixes({ forecast: f, envelopes: [], cutOrder: ['stocks', 'partner', 'fun'] });
    expect(r.shortfall?.date).toBe('2026-12-07');
    // Đợt hụt 07–08/12: thấp nhất ngày 08 (iCloud trừ trước khi bố cho về) → thiếu 120k
    expect(r.shortfall?.shortBy).toBe(120 * K);
    expect(r.shortfall?.end).toBe('2026-12-08');
    // Dời xăng 07/12 qua 09/12: đợt 07–08 còn thấp nhất 300 − 90 = 210k ≥ 200k → gỡ được
    expect(r.fixes[0]).toMatchObject({ kind: 'postpone', label: 'xăng', from: '2026-12-07', to: '2026-12-09', newLowest: 210 * K, resolves: true });
  });

  it('có tiền đang giữ: cắt theo thứ tự (người yêu trước đi chơi), tối đa 2 cách', () => {
    const envs = envelopeStatus(withFuel, computeMonth(withFuel), [], '2026-12', {
      [withFuel.find((i) => i.label === 'Đi chơi unc')!.id]: 100 * K,
      [withFuel.find((i) => i.label === 'Người yêu')!.id]: 100 * K,
    });
    const held = totalHeld(envs);
    // Số dư 600k, đang giữ 200k → ngày 08 còn 600 − 130 − 90 − 200 = 180k, thiếu 20k
    const r = suggestDeficitFixes({ forecast: { ...f, balance: 600 * K, held }, envelopes: envs, cutOrder: ['stocks', 'partner', 'fun'] });
    expect(r.fixes).toHaveLength(2);
    expect(r.fixes[0]).toMatchObject({ kind: 'cut', label: 'Người yêu', amount: 20 * K, newLowest: 200 * K, resolves: true });
    expect(r.fixes[1]).toMatchObject({ kind: 'cut', label: 'Đi chơi unc', amount: 20 * K });
    // Giữ 500k: cắt không đủ → cách dời xăng (gỡ hết) được xếp trước
    const r2 = suggestDeficitFixes({ forecast: { ...f, balance: 500 * K, held }, envelopes: envs, cutOrder: ['stocks', 'partner', 'fun'] });
    expect(r2.fixes[0]).toMatchObject({ kind: 'postpone', resolves: true });
    expect(r2.fixes[1]).toMatchObject({ kind: 'cut', label: 'Người yêu', amount: 100 * K, resolves: false });
  });
});

describe('closeMonth + emergencyFundProgress', () => {
  it('chốt tháng: thu/chi thực tế, đề xuất chia phần dư', () => {
    const status: StatusMap = {};
    for (const o of occ) status[o.id] = { state: 'done', amount: o.label === 'dạy thêm 2' ? 1400 * K : o.amount };
    const ledger: LedgerEntry[] = [
      makeQuickExpense({ id: 'a', date: '2026-12-05', amount: 300 * K, label: 'đi chơi', sourceText: '', budgetItemId: fun.id }),
      makeQuickExpense({ id: 'b', date: '2026-12-06', amount: 50 * K, label: 'sửa xe', sourceText: '' }),
      makeQuickExpense({ id: 'c', date: '2026-12-07', amount: 900 * K, label: 'quà', sourceText: '', budgetItemId: partner.id }),
      { kind: 'transfer', id: 't', date: '2026-12-08', monthId: '2026-12', target: 'buffer', amount: 100 * K },
      { kind: 'adjust', id: 'j', date: '2026-12-09', monthId: '2026-12', delta: -20 * K, actual: 0, computed: 20 * K },
      makeQuickExpense({ id: 'z', date: '2027-01-01', amount: 999 * K, label: 'khác tháng', sourceText: '' }),
    ];
    const c = closeMonth({ monthId: '2026-12', occurrences: occ, status, ledger, summary, bufferSaved: 100 * K, bufferPct: 50, maxTransferable: 10_000 * K });
    expect(c.actualIncome).toBe(4640 * K);
    expect(c.actualFixed).toBe(2100 * K); // không có quỹ & xăng (không có ngày)
    expect([c.quickInBudget, c.quickUnplanned]).toEqual([1200 * K, 50 * K]);
    expect(c.actualNet).toBe(4640 * K - 2100 * K - 1250 * K - 100 * K - 20 * K);
    expect(c.leftover).toBe(1170 * K);
    expect(c.suggestion).toEqual({ buffer: 585 * K, stocks: 585 * K });
    const capped = closeMonth({ monthId: '2026-12', occurrences: occ, status, ledger, summary, bufferSaved: 100 * K, bufferPct: 50, maxTransferable: 400 * K });
    expect(capped.leftover).toBe(400 * K);
  });

  it('tiến độ quỹ: 310k / 2.720k = 11%, làm tròn xuống', () => {
    expect(emergencyFundProgress(310 * K, 2720 * K, 310 * K)).toEqual({ saved: 310 * K, target: 2720 * K, pct: 11, monthsLeft: 8, done: false });
    expect(emergencyFundProgress(2719 * K, 2720 * K, 310 * K).pct).toBe(99);
    expect(emergencyFundProgress(3000 * K, 2720 * K, 0)).toMatchObject({ pct: 100, done: true, monthsLeft: 0 });
  });
});
