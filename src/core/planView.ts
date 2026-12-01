// Lọc và sắp xếp các khoản trong kế hoạch. Hàm thuần, không đổi dữ liệu gốc.

import { fold } from './money';
import { groupIdOf, isEduGroup } from './plan';
import type { PlanGroup, PlanItem } from './types';

export type SortMode = 'default' | 'amount-desc' | 'amount-asc' | 'name' | 'date';
export type TagFilter = 'all' | 'edu' | 'session' | 'autopay' | 'guess' | 'usd';

export interface PlanViewOptions {
  query: string;
  tag: TagFilter;
  sort: SortMode;
}

export const DEFAULT_VIEW: PlanViewOptions = { query: '', tag: 'all', sort: 'default' };

export const SORT_LABELS: Record<SortMode, string> = {
  default: 'Mặc định',
  'amount-desc': 'Số tiền cao → thấp',
  'amount-asc': 'Số tiền thấp → cao',
  name: 'Tên A → Z',
  date: 'Ngày trong tháng',
};

export const TAG_LABELS: Record<TagFilter, string> = {
  all: 'Tất cả',
  edu: 'Giáo dục',
  session: 'Theo buổi',
  autopay: 'Auto-pay',
  guess: 'Ngày ví dụ',
  usd: 'USD',
};

export function isFiltered(o: PlanViewOptions): boolean {
  return o.query.trim() !== '' || o.tag !== 'all';
}

/** Thứ tự theo ngày trong tháng: ngày cố định → số ngày; cuối tháng → 32; hằng tuần → 33; không có ngày → 99. */
export function dayKey(it: PlanItem): number {
  switch (it.dateRule.kind) {
    case 'day':
      return it.dateRule.day;
    case 'last_day':
      return 32;
    case 'weekly':
      return 33;
    default:
      return 99;
  }
}

export function matchesTag(it: PlanItem, groups: readonly PlanGroup[], tag: TagFilter): boolean {
  switch (tag) {
    case 'all':
      return true;
    case 'edu': {
      const gid = groupIdOf(it, groups);
      return (gid !== undefined && isEduGroup(gid)) || !!it.bySession;
    }
    case 'session':
      return !!it.bySession;
    case 'autopay':
      return it.autopay;
    case 'guess':
      return it.dateIsGuess;
    case 'usd':
      return it.currency === 'USD';
  }
}

export function matchesQuery(it: PlanItem, query: string): boolean {
  const q = fold(query);
  if (!q) return true;
  const hay = fold(`${it.label} ${it.sourceText}`);
  return q.split(/\s+/).every((w) => hay.includes(w));
}

/** Sắp xếp ổn định (cùng giá trị giữ nguyên thứ tự ban đầu). Trả về bản sao. */
export function sortItems(items: readonly PlanItem[], mode: SortMode): PlanItem[] {
  const idx = new Map(items.map((it, i) => [it.id, i]));
  const tie = (a: PlanItem, b: PlanItem) => (idx.get(a.id) ?? 0) - (idx.get(b.id) ?? 0);
  const out = items.slice();
  switch (mode) {
    case 'default':
      return out;
    case 'amount-desc':
      return out.sort((a, b) => b.amount - a.amount || tie(a, b));
    case 'amount-asc':
      return out.sort((a, b) => a.amount - b.amount || tie(a, b));
    case 'name':
      return out.sort((a, b) => a.label.localeCompare(b.label, 'vi', { sensitivity: 'base' }) || tie(a, b));
    case 'date':
      return out.sort((a, b) => dayKey(a) - dayKey(b) || tie(a, b));
  }
}

export function viewItems(items: readonly PlanItem[], groups: readonly PlanGroup[], o: PlanViewOptions): PlanItem[] {
  return sortItems(
    items.filter((it) => matchesTag(it, groups, o.tag) && matchesQuery(it, o.query)),
    o.sort,
  );
}

/** Số khoản khớp từng bộ lọc (để hiện trên nút lọc). Các bộ lọc khác nhau đếm độc lập, có áp từ khoá tìm kiếm. */
export function tagCounts(items: readonly PlanItem[], groups: readonly PlanGroup[], query: string): Record<TagFilter, number> {
  const base = items.filter((it) => matchesQuery(it, query));
  const out = {} as Record<TagFilter, number>;
  for (const t of Object.keys(TAG_LABELS) as TagFilter[]) out[t] = base.filter((it) => matchesTag(it, groups, t)).length;
  return out;
}
