import { describe, expect, it } from 'vitest';
import { buildMonthPack, monthStats, UNTAGGED, type PackInput } from '../src/core/analysis';
import { extractTags, tagIdOf, withTags } from '../src/core/tags';

describe('nhãn', () => {
  it('tách #nhãn khỏi dòng chi nhanh, không trùng', () => {
    expect(extractTags('cafe 45k #ăn-uống #Ăn-uống')).toEqual({ clean: 'cafe 45k', names: ['ăn-uống'] });
    expect(tagIdOf('Ăn-uống')).toBe('tag:an-uong');
  });
  it('withTags thêm nhãn mới, giữ nhãn cũ', () => {
    const r = withTags([{ id: 'tag:an', name: 'an' }], ['An', 'xe']);
    expect(r.tags.map((t) => t.id)).toEqual(['tag:an', 'tag:xe']);
    expect(r.ids).toEqual(['tag:an', 'tag:xe']);
  });
});

describe('gói phân tích', () => {
  const input: PackInput = {
    month: '2026-12',
    items: [],
    groups: [],
    occurrences: [],
    status: {},
    tags: [{ id: 'tag:an', name: 'ăn' }],
    ledger: [
      { kind: 'expense', id: 'a', date: '2026-12-02', monthId: '2026-12', amount: 45_000, label: 'cafe', sourceText: 'cafe 45k', tags: ['tag:an'] },
      { kind: 'expense', id: 'b', date: '2026-12-03', monthId: '2026-12', amount: 100_000, label: 'xăng', sourceText: 'xăng 100k' },
      { kind: 'expense', id: 'c', date: '2026-11-03', monthId: '2026-11', amount: 999_000, label: 'cũ', sourceText: 'cũ 999k' },
    ],
    close: { actualIncome: 0, plannedIncome: 0, actualFixed: 0, plannedExpense: 0, quickInBudget: 0, quickUnplanned: 145_000, actualNet: -145_000 },
  };
  it('cộng chi theo nhãn, khoản không nhãn vào nhóm riêng, chỉ tính đúng tháng', () => {
    const st = monthStats(input);
    expect(st.total).toBe(145_000);
    expect(st.byTag).toEqual([
      { tag: UNTAGGED, total: 100_000, count: 1 },
      { tag: 'ăn', total: 45_000, count: 1 },
    ]);
    const pack = buildMonthPack(input);
    expect(pack).toContain('Tổng kết chi tiêu tháng 12/2026');
    expect(pack).toContain('#ăn: 45k');
  });
});
