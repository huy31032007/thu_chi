import { describe, expect, it } from 'vitest';
import { computeMonth } from '../src/core/engine';
import { parseNote } from '../src/core/parser/note';
import { makePlanItem, normalizeRemainder } from '../src/core/plan';
import { ORIGINAL_NOTE } from './fixtures';

let n = 0;
const items = () => normalizeRemainder(parseNote(ORIGINAL_NOTE).items.map((i) => makePlanItem(i, `i${n++}`)));

describe('computeMonth — số liệu ghi chú gốc', () => {
  const plan = items();
  const s = computeMonth(plan);

  it('thu 4.840k, chi 2.720k, còn lại 2.120k, chứng khoán 620k', () => {
    expect(s.income).toBe(4_840_000);
    expect(s.expense).toBe(2_720_000);
    expect(s.surplus).toBe(2_120_000);
    expect(s.allocatedFixed).toBe(1_500_000);
    expect(s.remainder).toBe(620_000);
    expect(s.warnings).toEqual([]);
  });

  it('khoản hứng dư là Chứng khoán', () => {
    const rem = plan.find((i) => i.isRemainder)!;
    expect(rem.label).toBe('Chứng khoán');
    expect(s.allocations[rem.id]).toBe(620_000);
  });

  it('phần còn lại 620k về 100% chứng khoán', () => {
    expect(s.split).toEqual({ stocks: 620_000 });
  });

  it('không có khoản hứng dư thì không chuyển gì', () => {
    const t = computeMonth(plan.map((i) => ({ ...i, isRemainder: false })));
    expect(t.split).toEqual({ stocks: 0 });
  });
});

describe('computeMonth — hụt tiền, cắt theo thứ tự (quyết định 5)', () => {
  it('dạy ít buổi hơn: cắt chứng khoán → người yêu → đi chơi, không động chi bắt buộc', () => {
    const plan = items().map((i) => (i.label === 'dạy thêm 2' ? { ...i, quantity: 3, amount: 600_000 } : i));
    const s = computeMonth(plan);
    expect(s.surplus).toBe(1_120_000);
    expect(s.remainder).toBe(-380_000);
    expect(s.warnings).toContain('alloc_over_surplus');
    expect(s.cuts.map((c) => [c.label, c.amount])).toEqual([['Người yêu', 380_000]]);
    const ny = plan.find((i) => i.label === 'Người yêu')!;
    const fun = plan.find((i) => i.label === 'Đi chơi unc')!;
    expect(s.allocations[ny.id]).toBe(620_000);
    expect(s.allocations[fun.id]).toBe(500_000);
    expect(s.split).toEqual({ stocks: 0 });
  });

  it('hụt lớn: cắt hết người yêu rồi tới đi chơi', () => {
    const plan = items().map((i) => (i.label === 'dạy thêm 2' ? { ...i, amount: 0 } : i));
    const s = computeMonth(plan);
    expect(s.remainder).toBe(-980_000);
    expect(s.cuts.map((c) => [c.key, c.amount])).toEqual([['partner', 980_000]]);
    const plan2 = items().map((i) => (i.section === 'income' && i.label !== 'bố cho' ? { ...i, amount: 0 } : i));
    const s2 = computeMonth(plan2);
    expect(s2.surplus).toBe(-1_120_000);
    expect(s2.warnings).toContain('chi_over_income');
    expect(s2.cuts.map((c) => [c.key, c.amount])).toEqual([['partner', 1_000_000], ['fun', 500_000]]);
  });

  it('thứ tự cắt đổi được trong cài đặt', () => {
    const plan = items().map((i) => (i.label === 'dạy thêm 2' ? { ...i, amount: 480_000 } : i));
    const s = computeMonth(plan, { cutOrder: ['stocks', 'fun', 'partner'] });
    expect(s.cuts.map((c) => [c.key, c.amount])).toEqual([['fun', 500_000]]);
  });
});
