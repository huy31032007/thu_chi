// Lọc và sắp xếp các khoản trong kế hoạch. Hàm thuần, không đổi dữ liệu gốc.

import { groupIdOf, isEduGroup } from './plan';
import type { PlanGroup, PlanItem } from './types';

export type SortMode = 'default' | 'amount-desc' | 'amount-asc' | 'name' | 'date';
export const EDU_TAG_ID = 'tag:giao-duc';
export type FixedFilter = 'all' | 'edu' | 'session' | 'autopay' | 'guess' | 'usd';
/** Bộ lọc cố định hoặc nhãn người dùng (`tag:<id>`). */
export type TagFilter = FixedFilter | `tag:${string}`;

export interface PlanViewOptions {
  tag: TagFilter;
  sort: SortMode;
}

export const DEFAULT_VIEW: PlanViewOptions = { tag: 'all', sort: 'default' };

export const SORT_LABELS: Record<SortMode, string> = {
  default: 'Mặc định',
  'amount-desc': 'Số tiền cao → thấp',
  'amount-asc': 'Số tiền thấp → cao',
  name: 'Tên A → Z',
  date: 'Ngày trong tháng',
};

export const TAG_LABELS: Record<FixedFilter, string> = {
  all: 'Tất cả',
  edu: 'Giáo dục',
  session: 'Theo buổi',
  autopay: 'Auto-pay',
  guess: 'Ngày ví dụ',
  usd: 'USD',
};

export function isFiltered(o: PlanViewOptions): boolean {
  return o.tag !== 'all';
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
  if (tag.startsWith('tag:')) {
    if (it.tags?.includes(tag)) return true;
    // Nhãn "Giáo dục" mặc định cũng gồm các khoản giáo dục sẵn có (thư mục Giáo dục, khoản theo buổi).
    return tag === EDU_TAG_ID && matchesTag(it, groups, 'edu');
  }
  switch (tag as FixedFilter) {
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
    items.filter((it) => matchesTag(it, groups, o.tag)),
    o.sort,
  );
}

/** Số khoản khớp từng bộ lọc (để hiện trên nút lọc). Các bộ lọc khác nhau đếm độc lập. */
export function tagCounts(items: readonly PlanItem[], groups: readonly PlanGroup[], userTagIds: readonly string[] = []): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of [...(Object.keys(TAG_LABELS) as TagFilter[]), ...userTagIds] as TagFilter[]) out[t] = items.filter((it) => matchesTag(it, groups, t)).length;
  return out;
}
