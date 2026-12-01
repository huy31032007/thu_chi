// Buổi con của khoản thu: tổng tiền = Σ các buổi; tích "đã nhận" thì cộng tiền. Hàm thuần.

import { isValidISO, monthOf, type ISODate, type MonthId } from './dates';
import type { ExtraIncome, ItemEntry, LedgerEntry, PlanItem } from './types';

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

/** Phần dữ liệu `repairEntries` đọc/ghi (AppState thoả cấu trúc này). */
export interface EntriesRepairable {
  entries: ItemEntry[];
  ledger: LedgerEntry[];
  months: Record<string, { items: readonly Pick<PlanItem, 'id' | 'label'>[] }>;
}

const ENT_PREFIX = 'ent:';

/**
 * Chuẩn hoá buổi con ↔ bút toán `ent:<id>` sau khi gộp dữ liệu hai máy (hàm thuần, idempotent, không đụng `balance`:
 * bên gọi tính lại số dư từ các bút toán đã chuẩn hoá).
 * 1. Buổi trỏ tới khoản không còn ở tháng nào → bỏ buổi (và bút toán của nó).
 * 2. Buổi đã nhận mà thiếu bút toán → thêm (ngày `receivedAt`); bút toán sai số tiền/loại → sửa theo buổi.
 * 3. Buổi chưa nhận mà còn bút toán → gỡ.
 * 4. Bút toán `ent:*` mồ côi (buổi đã bị xoá) → gỡ.
 * Không có gì đổi thì trả lại đúng đối tượng đầu vào.
 */
export function repairEntries<S extends EntriesRepairable>(s: S): S {
  const labels = new Map<string, string>();
  for (const md of Object.values(s.months)) for (const it of md?.items ?? []) if (!labels.has(it.id)) labels.set(it.id, it.label);

  const seen = new Set<string>();
  const entries = s.entries.filter((e) => {
    if (!labels.has(e.itemId) || seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
  const byLedgerId = new Map(entries.map((e) => [entryLedgerId(e.id), e]));

  const have = new Set<string>();
  let ledger: LedgerEntry[] = [];
  let changed = entries.length !== s.entries.length;
  for (const l of s.ledger) {
    if (!l.id.startsWith(ENT_PREFIX)) {
      ledger.push(l);
      continue;
    }
    const e = byLedgerId.get(l.id);
    if (!e || !e.received || have.has(l.id)) {
      changed = true; // mồ côi, buổi chưa nhận, hoặc trùng id
      continue;
    }
    have.add(l.id);
    if (l.kind !== 'income' || l.amount !== e.amount) {
      changed = true;
      ledger.push(l.kind === 'income' ? { ...l, amount: e.amount } : { kind: 'income', id: l.id, date: l.date, monthId: l.monthId, amount: e.amount, label: labels.get(e.itemId) ?? 'Khoản thu' });
    } else ledger.push(l);
  }
  const add: ExtraIncome[] = [];
  for (const e of entries) {
    const id = entryLedgerId(e.id);
    if (!e.received || have.has(id)) continue;
    const date = e.receivedAt && isValidISO(e.receivedAt) ? e.receivedAt : e.date;
    add.push({ kind: 'income', id, date, monthId: monthOf(date), amount: e.amount, label: labels.get(e.itemId) ?? 'Khoản thu' });
  }
  if (add.length) {
    changed = true;
    ledger = [...ledger, ...add];
  }
  return changed ? { ...s, entries, ledger } : s;
}
