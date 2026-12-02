import { describe, expect, it } from 'vitest';
import { buildJournal, dailyNet, journalTotals } from '../src/core/journal';

describe('sổ thu chi', () => {
  const rows = buildJournal({
    month: '2026-12',
    ledger: [
      { kind: 'expense', id: 'q1', date: '2026-12-02', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45k' },
      { kind: 'income', id: 'ent:x', date: '2026-12-02', monthId: '2026-12', amount: 200_000, label: 'Dạy Nguyên' },
      { kind: 'expense', id: 'old', date: '2026-11-30', monthId: '2026-11', amount: 9_000, label: 'cũ', sourceText: 'cũ 9k' },
      { kind: 'adjust', id: 'a', date: '2026-12-05', monthId: '2026-12', delta: -10_000, actual: 0, computed: 0 },
    ],
    status: {
      '2026-12:bao:0': { state: 'done', amount: 424_000, at: '2026-12-01' },
      '2026-12:xang:0': { state: 'done', amount: 400_000, at: '2026-12-03' },
    },
    months: { '2026-12': { items: [{ id: 'bao', label: 'Dạy bảo', section: 'income' }, { id: 'xang', label: 'Xăng', section: 'expense' }] } },
  });
  it('gộp chi nhanh, bút toán và khoản kế hoạch đã tích; bỏ tháng khác', () => {
    expect(rows.map((r) => [r.date, r.label, r.thu, r.chi])).toEqual([
      ['2026-12-01', 'Dạy bảo', 424_000, 0],
      ['2026-12-02', 'cafe', 0, 45_000],
      ['2026-12-02', 'Dạy Nguyên', 200_000, 0],
      ['2026-12-03', 'Xăng', 0, 400_000],
      ['2026-12-05', 'Điều chỉnh đối soát', 0, 10_000],
    ]);
  });
  it('tổng và chênh lệch theo ngày', () => {
    expect(journalTotals(rows)).toEqual({ thu: 624_000, chi: 455_000, net: 169_000 });
    expect(dailyNet(rows).get('2026-12-02')).toBe(155_000);
  });
});
