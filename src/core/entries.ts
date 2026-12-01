// Buổi con của khoản thu: tổng tiền = Σ các buổi; tích "đã nhận" thì cộng tiền. Hàm thuần.

import { isValidISO, type ISODate, type MonthId } from './dates';
import type { ItemEntry, PlanItem } from './types';

export const MAX_ENTRY_NOTE = 200;
export const MAX_ENTRY_AMOUNT = 1_000_000_000;

/** id bút toán tiền vào của một buổi con đã nhận (tất định để hai máy gộp đúng). */
export const entryLedgerId = (entryId: string) => `ent:${entryId}`;

/** Lỗi nhập một buổi con (tiếng Việt) hoặc null nếu hợp lệ. */
export function validateEntry(date: string, amount: number | null): string | null {
  if (!isValidISO(date)) return 'Ngày không hợp lệ';
  if (amount === null || !Number.isSafeInteger(amount) || amount < 0) return 'Nhập số tiền nhận được, vd 160 hoặc 150k';
  if (amount > MAX_ENTRY_AMOUNT) return 'Số tiền quá lớn';
  return null;
}

export function makeEntry(id: string, itemId: string, monthId: MonthId, date: ISODate, amount: number, note?: string): ItemEntry {
  const err = validateEntry(date, amount);
  if (err) throw new RangeError(err);
  const n = note ? note.replace(/\s+/g, ' ').trim().slice(0, MAX_ENTRY_NOTE) : '';
  return { id, itemId, monthId, date, amount, received: false, ...(n ? { note: n } : {}) };
}

/** Mới nhất trước (theo ngày, rồi id). */
export function sortEntries(xs: readonly ItemEntry[]): ItemEntry[] {
  return xs.slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

export const entriesOfItem = (entries: readonly ItemEntry[], itemId: string, monthId: MonthId): ItemEntry[] =>
  sortEntries(entries.filter((e) => e.itemId === itemId && e.monthId === monthId));

export interface EntryStats {
  count: number;
  total: number;
  received: number;
  pending: number;
}

export function entryStats(xs: readonly ItemEntry[]): EntryStats {
  let total = 0;
  let received = 0;
  for (const e of xs) {
    total += e.amount;
    if (e.received) received += e.amount;
  }
  return { count: xs.length, total, received, pending: total - received };
}

/**
 * Áp các buổi con vào kế hoạch của một tháng: khoản thu CÓ buổi con thì tiền = Σ buổi (thay cho số dự kiến);
 * khoản chưa có buổi nào giữ số dự kiến. Gắn `entryCount/entryTotal/entryReceived` để hiển thị.
 * Không có gì đổi thì trả lại đúng mảng cũ (giữ tham chiếu cho memo).
 */
export function applyEntries(items: PlanItem[], entries: readonly ItemEntry[], monthId: MonthId): PlanItem[] {
  const by = new Map<string, ItemEntry[]>();
  for (const e of entries) {
    if (e.monthId !== monthId) continue;
    const l = by.get(e.itemId);
    if (l) l.push(e);
    else by.set(e.itemId, [e]);
  }
  let changed = false;
  const out = items.map((it) => {
    if (it.section !== 'income') return it;
    const xs = by.get(it.id);
    if (!xs) {
      if (it.entryCount === undefined) return it;
      changed = true;
      const { entryCount: _c, entryTotal: _t, entryReceived: _r, ...rest } = it;
      void _c, void _t, void _r;
      return rest;
    }
    const st = entryStats(xs);
    if (it.amount === st.total && it.entryCount === st.count && it.entryTotal === st.total && it.entryReceived === st.received) return it;
    changed = true;
    return { ...it, amount: st.total, entryCount: st.count, entryTotal: st.total, entryReceived: st.received };
  });
  return changed ? out : items;
}
