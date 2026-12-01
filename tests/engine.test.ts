import { describe, expect, it } from 'vitest';
import { computeMonth, monthsToBufferTarget } from '../src/core/engine';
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

  it('chia đôi 310k quỹ dự phòng / 310k chứng khoán (quyết định 4)', () => {
    expect(s.split).toEqual({ buffer: 310_000, stocks: 310_000 });
    expect(s.bufferTarget).toBe(2_720_000);
    expect(monthsToBufferTarget(0, 2_720_000, 310_000)).toBe(9);
  });

  it('quỹ gần đủ: chỉ nạp phần thiếu, còn lại về chứng khoán', () => {
    const t = computeMonth(plan, { bufferSaved: 2_620_000 });
    expect(t.split).toEqual({ buffer: 100_000, stocks: 520_000 });
  });

  it('quỹ đủ: 100% về chứng khoán', () => {
    const t = computeMonth(plan, { bufferSaved: 2_720_000 });
    expect(t.split).toEqual({ buffer: 0, stocks: 620_000 });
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
    expect(s.split).toEqual({ buffer: 0, stocks: 0 });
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

describe('computeMonth — thu nhập đi dạy (extraIncome)', () => {
  const plan = items();
  const base = computeMonth(plan);

  it('cộng vào thu, phần còn lại và phần hứng dư; chi không đổi', () => {
    const t = computeMonth(plan, { extraIncome: 480_000 });
    expect(t.income).toBe(base.income + 480_000);
    expect(t.expense).toBe(base.expense);
    expect(t.surplus).toBe(base.surplus + 480_000);
    expect(t.remainder).toBe(base.remainder + 480_000);
    expect(t.allocations[t.remainderItemId!]).toBe(620_000 + 480_000);
    expect(t.split.buffer + t.split.stocks).toBe(620_000 + 480_000);
  });

  it('không có / bằng 0 thì y hệt cũ; giá trị âm bị bỏ qua', () => {
    expect(computeMonth(plan, { extraIncome: 0 })).toEqual(base);
    expect(computeMonth(plan, { extraIncome: undefined })).toEqual(base);
    expect(computeMonth(plan, { extraIncome: -5 })).toEqual(base);
  });

  it('giúp hết âm: chi vượt thu nhưng có thu đi dạy thì không còn cảnh báo', () => {
    const only = plan.filter((i) => i.section === 'expense');
    expect(computeMonth(only).warnings).toContain('chi_over_income');
    expect(computeMonth(only, { extraIncome: 3_000_000 }).warnings).not.toContain('chi_over_income');
  });
});
