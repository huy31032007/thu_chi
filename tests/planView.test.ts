import { describe, expect, it } from 'vitest';
import { DEFAULT_GROUPS, makePlanItem, toGrouped } from '../src/core/plan';
import { DEFAULT_VIEW, dayKey, isFiltered, sortItems, tagCounts, viewItems } from '../src/core/planView';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const mk = (id: string, label: string, amount: number, extra: Partial<PlanItem> = {}, section: 'income' | 'expense' = 'expense'): PlanItem =>
  toGrouped({ ...makePlanItem({ section, sourceText: label, label, unitAmount: amount, quantity: 1, amount }, id), dateIsGuess: false, ...extra });

const items: PlanItem[] = [
  mk('hp', 'Học phí', 1375 * K, { dateRule: { kind: 'day', day: 10 } }),
  mk('claude', 'Claude', 600 * K, { autopay: true, dateRule: { kind: 'day', day: 2 } }),
  mk('xang', 'Xăng', 520 * K, { dateRule: { kind: 'weekly', weekday: 1 }, dateIsGuess: true }),
  mk('zoom', 'Zoom', 90 * K, { currency: 'USD', dateRule: { kind: 'last_day' } }),
  mk('abc', 'Ăn sáng', 90 * K, { dateRule: { kind: 'none' } }),
  mk('day', 'Học thêm 1', 640 * K, { bySession: true, quantity: 4, unitAmount: 160 * K, dateRule: { kind: 'day', day: 30 } }),
];
const ids = (xs: PlanItem[]) => xs.map((x) => x.id);

describe('sắp xếp', () => {
  it('theo số tiền, ổn định khi bằng nhau', () => {
    expect(ids(sortItems(items, 'amount-desc'))).toEqual(['hp', 'day', 'claude', 'xang', 'zoom', 'abc']);
    expect(ids(sortItems(items, 'amount-asc'))).toEqual(['zoom', 'abc', 'xang', 'claude', 'day', 'hp']);
  });
  it('theo tên có dấu tiếng Việt', () => {
    expect(ids(sortItems(items, 'name'))).toEqual(['abc', 'claude', 'hp', 'day', 'xang', 'zoom']);
  });
  it('theo ngày: ngày cố định → cuối tháng → hằng tuần → không ngày', () => {
    expect(ids(sortItems(items, 'date'))).toEqual(['claude', 'hp', 'day', 'zoom', 'xang', 'abc']);
    expect(items.map(dayKey)).toEqual([10, 2, 33, 32, 99, 30]);
  });
  it('mặc định giữ nguyên thứ tự, không đổi mảng gốc', () => {
    const before = ids(items);
    expect(ids(sortItems(items, 'default'))).toEqual(before);
    sortItems(items, 'amount-desc');
    expect(ids(items)).toEqual(before);
  });
});

describe('lọc', () => {
  const g = DEFAULT_GROUPS;
  it('theo nhãn', () => {
    const f = (tag: 'edu' | 'session' | 'autopay' | 'guess' | 'usd') => ids(viewItems(items, g, { ...DEFAULT_VIEW, tag }));
    expect(f('edu')).toEqual(['hp', 'day']);
    expect(f('session')).toEqual(['day']);
    expect(f('autopay')).toEqual(['claude']);
    expect(f('guess')).toEqual(['xang']);
    expect(f('usd')).toEqual(['zoom']);
  });
  it('kết hợp nhãn + sắp xếp', () => {
    expect(ids(viewItems(items, g, { tag: 'edu', sort: 'amount-asc' }))).toEqual(['day', 'hp']);
    expect(ids(viewItems(items, g, { tag: 'edu', sort: 'name' }))).toEqual(['hp', 'day']);
    expect(ids(viewItems(items, g, { tag: 'all', sort: 'default' }))).toEqual(ids(items));
    expect(viewItems(items, g, { tag: 'usd', sort: 'name' }).map((x) => x.id)).toEqual(['zoom']);
  });
  it('đếm theo nhãn và nhận biết đang lọc', () => {
    expect(tagCounts(items, g)).toEqual({ all: 6, edu: 2, session: 1, autopay: 1, guess: 1, usd: 1 });
    expect(isFiltered(DEFAULT_VIEW)).toBe(false);
    expect(isFiltered({ ...DEFAULT_VIEW, sort: 'name' })).toBe(false); // sắp xếp không phải lọc
    expect(isFiltered({ ...DEFAULT_VIEW, tag: 'usd' })).toBe(true);
  });
});
