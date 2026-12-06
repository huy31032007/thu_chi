// Buổi con của khoản thu: tổng tiền = Σ các buổi; tích "đã nhận" thì cộng tiền. Hàm thuần.

import { isValidISO, monthOf, type ISODate, type MonthId } from './dates';
import type { ExtraIncome, ItemEntry, LedgerEntry, PlanItem } from './types';

export const MAX_ENTRY_NOTE = 200;
export const MAX_ENTRY_AMOUNT = 1_000_000_000;

/** id bút toán tiền vào của một buổi con đã nhận (tất định để hai máy gộp đúng). */
export const entryLedgerId = (entryId: string) => `ent:${entryId}`;

export const MAX_ENTRY_COUNT = 200;

/** Tiền của một dòng buổi = đơn giá 1 buổi (đã chốt) × số buổi. */
export const entryAmount = (rate: number, count: number): number => rate * count;

/** Lỗi nhập một buổi con (tiếng Việt) hoặc null nếu hợp lệ. `count` bỏ trống = 1 buổi. */
export function validateEntry(date: string, amount: number | null, count?: number | null): string | null {
  if (!isValidISO(date)) return 'Ngày không hợp lệ';
  if (count !== undefined && count !== null && (!Number.isInteger(count) || count < 1 || count > MAX_ENTRY_COUNT)) return `Số buổi phải là số nguyên từ 1 đến ${MAX_ENTRY_COUNT}`;
  if (amount === null || !Number.isSafeInteger(amount) || amount < 0) return 'Nhập số tiền nhận được, vd 160 hoặc 150k';
  if (amount > MAX_ENTRY_AMOUNT) return 'Số tiền quá lớn';
  return null;
}

/**
 * Tạo một dòng buổi. `amount` null/undefined + có `rate` → tiền = rate × count (khoá đơn giá lúc ghi).
 * `count` = 1 thì không lưu (mặc định 1).
 */
export function makeEntry(
  id: string,
  itemId: string,
  monthId: MonthId,
  date: ISODate,
  amount: number | null | undefined,
  note?: string,
  opts: { count?: number; rate?: number } = {},
): ItemEntry {
  const count = opts.count ?? 1;
  const rate = opts.rate;
  const money = amount ?? (rate !== undefined ? entryAmount(rate, count) : null);
  const err = validateEntry(date, money, count);
  if (err || money === null) throw new RangeError(err ?? 'Nhập số tiền');
  const n = note ? note.replace(/\s+/g, ' ').trim().slice(0, MAX_ENTRY_NOTE) : '';
  return {
    id,
    itemId,
    monthId,
    date,
    amount: money,
    received: false,
    ...(count !== 1 ? { count } : {}),
    ...(rate !== undefined ? { rate } : {}),
    ...(n ? { note: n } : {}),
  };
}

/**
 * Mới nhất trước: theo ngày, cùng ngày thì buổi thêm sau đứng trước. "Thêm sau" = đứng sau trong mảng `entries`
 * (thêm buổi luôn nối vào cuối, sửa giữ nguyên chỗ, gộp hai máy giữ thứ tự máy chủ rồi nối buổi mới của máy này)
 * — không dựa vào id ngẫu nhiên, không cần thêm trường mới vào dữ liệu.
 */
export function sortEntries(xs: readonly ItemEntry[]): ItemEntry[] {
  return xs
    .map((e, i) => ({ e, i }))
    .sort((a, b) => b.e.date.localeCompare(a.e.date) || b.i - a.i)
    .map((x) => x.e);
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
  let lessons = 0;
  for (const e of xs) {
    total += e.amount;
    lessons += e.count ?? 1;
    if (e.received) received += e.amount;
  }
  return { count: lessons, total, received, pending: total - received };
}

/** Các buổi CHƯA nhận tiền của một khoản trong tháng (buổi nhận cuối tháng cộng dồn tới khi tích "đã nhận"). */
export const pendingEntryStats = (entries: readonly ItemEntry[], itemId: string, monthId: MonthId): EntryStats =>
  entryStats(entries.filter((e) => e.itemId === itemId && e.monthId === monthId && !e.received));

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
    // Khoản ghi theo buổi (dạy kèm): tiền tháng này CHỈ từ buổi của tháng này. Chưa dạy buổi nào = 0đ,
    // không dùng số dự kiến (thường là tiền tháng trước còn nằm trong kế hoạch được chép sang).
    if (!xs && it.tracksEntries) {
      if (it.amount === 0 && it.entryCount === 0 && it.entryTotal === 0 && it.entryReceived === 0) return it;
      changed = true;
      return { ...it, amount: 0, entryCount: 0, entryTotal: 0, entryReceived: 0 };
    }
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

/** Phần dữ liệu `foldMonthStatus` đọc/ghi (AppState thoả cấu trúc này). */
export interface StatusFoldable {
  entries: ItemEntry[];
  ledger: LedgerEntry[];
  status: Record<string, { state: string; amount?: number; at?: ISODate } | undefined>;
  months: Record<string, { items: readonly Pick<PlanItem, 'id' | 'label' | 'section'>[] }>;
}

type MonthsLike<T> = Record<string, { items: readonly T[] } | undefined>;

/**
 * Tra khoản theo kế hoạch của từng tháng (riêng, hoặc mượn tháng gần nhất trước đó có kế hoạch — như `effectiveItems`).
 * `get(m, id)` trả khoản của tháng m; tháng đó không có khoản ấy thì lấy theo tháng bất kỳ (khoản cùng id ở tháng đầu tiên).
 */
export function planLookup<T extends { id: string }>(months: MonthsLike<T>): (m: string, id: string) => T | undefined {
  const any = new Map<string, T>();
  for (const md of Object.values(months)) for (const it of md?.items ?? []) if (!any.has(it.id)) any.set(it.id, it);
  const keys = Object.keys(months)
    .filter((k) => months[k]?.items?.length)
    .sort();
  const per = new Map<string, Map<string, T>>();
  return (m, id) => {
    let map = per.get(m);
    if (!map) {
      const src = months[m]?.items?.length ? m : keys.filter((k) => k < m).pop();
      map = new Map((src ? months[src]!.items : []).map((it) => [it.id, it]));
      per.set(m, map);
    }
    return map.get(id) ?? any.get(id);
  };
}

/** Ghi chú của buổi chuyển từ dấu "đã nhận cả tháng". */
export const MONTH_STATUS_NOTE = 'Đã nhận cả tháng';

const OCC_RE = /^(\d{4}-\d{2}):(.+):(\d+)$/;

/**
 * Một khoản thu vừa có buổi con trong tháng m VỪA có dấu "đã nhận cả tháng" (`status` `<m>:<khoản>:<k>`) — chỉ xảy ra khi
 * gộp hai máy (máy này tích cả tháng, máy kia thêm buổi) hoặc dữ liệu cũ chuyển đổi. Khoản có buổi không còn lần phát sinh nên
 * dấu đó bị ẩn mà tiền vẫn nằm trong số dư (dễ thu lần hai, chốt tháng thiếu thu thực tế).
 * Chuẩn hoá: mỗi dấu như vậy thành một buổi ĐÃ NHẬN `ms:<occId>` (ghi chú "Đã nhận cả tháng") + bút toán `ent:ms:<occId>` cùng số tiền,
 * rồi bỏ dấu. Số dư không đổi (tiền chuyển từ dấu sang bút toán), id tất định → hai máy ra cùng kết quả; người dùng thấy và tự xoá
 * buổi nếu thật sự trùng. Idempotent; không có gì đổi thì trả lại đúng đối tượng đầu vào.
 */
export function foldMonthStatus<S extends StatusFoldable>(s: S): S {
  if (!s.entries.length) return s;
  const withEntries = new Set(s.entries.map((e) => `${e.monthId}:${e.itemId}`));
  const itemIn = planLookup(s.months);
  const haveEntry = new Set(s.entries.map((e) => e.id));
  const haveLedger = new Set(s.ledger.map((l) => l.id));
  let status: S['status'] | undefined;
  const addE: ItemEntry[] = [];
  const addL: ExtraIncome[] = [];
  for (const [occId, st] of Object.entries(s.status)) {
    const m = OCC_RE.exec(occId);
    if (!m || st?.state !== 'done' || !withEntries.has(`${m[1]}:${m[2]}`)) continue;
    const it = itemIn(m[1], m[2]);
    const amount = st.amount;
    if (it?.section !== 'income' || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0) continue;
    const at = st.at && isValidISO(st.at) ? st.at : `${m[1]}-01`;
    const id = `ms:${occId}`;
    const lid = entryLedgerId(id);
    if (!haveEntry.has(id)) addE.push({ id, itemId: m[2], monthId: m[1], date: monthOf(at) === m[1] ? at : `${m[1]}-01`, amount, note: MONTH_STATUS_NOTE, received: true, receivedAt: at });
    if (!haveLedger.has(lid)) addL.push({ kind: 'income', id: lid, date: at, monthId: monthOf(at), amount, label: it.label });
    status ??= { ...s.status };
    delete status[occId];
  }
  if (!status) return s;
  return { ...s, status, entries: [...s.entries, ...addE], ledger: [...s.ledger, ...addL] };
}

/** Phần dữ liệu `unfoldCarriedMonthStatus` đọc/ghi. */
export interface CarriedFoldable {
  entries: ItemEntry[];
  ledger: LedgerEntry[];
}

/**
 * Buổi "Đã nhận cả tháng" (`ms:<tháng>:<khoản>:<k>`) của khoản ĐÃ ghi theo buổi từ tháng trước: dấu "đã nhận" đó được tích
 * lúc tháng mới còn mượn số tiền của tháng trước (tiền dạy tháng trước), không phải buổi dạy của tháng này.
 * → bỏ buổi đó, giữ tiền thành một khoản thu thường `ms:<occId>` (cùng ngày, cùng số tiền): số dư không đổi,
 * buổi và tiền của tháng này chỉ còn các buổi thật. Khoản mới bắt đầu ghi buổi (tháng trước chưa có buổi) giữ nguyên.
 * Idempotent; không có gì đổi thì trả lại đúng đối tượng đầu vào.
 */
export function unfoldCarriedMonthStatus<S extends CarriedFoldable>(s: S): S {
  const carried = s.entries.filter(
    (e) => e.id.startsWith('ms:') && e.received && s.entries.some((x) => x.itemId === e.itemId && x.monthId < e.monthId && !x.id.startsWith('ms:')),
  );
  if (!carried.length) return s;
  const drop = new Set(carried.map((e) => e.id));
  const dropLedger = new Set(carried.map((e) => entryLedgerId(e.id)));
  const old = new Map(s.ledger.map((l) => [l.id, l]));
  const add: ExtraIncome[] = [];
  for (const e of carried) {
    if (old.has(e.id)) continue;
    const prev = old.get(entryLedgerId(e.id));
    const date = prev?.date ?? (e.receivedAt && isValidISO(e.receivedAt) ? e.receivedAt : e.date);
    const label = prev?.kind === 'income' ? prev.label : 'Khoản thu';
    add.push({ kind: 'income', id: e.id, date, monthId: monthOf(date), amount: e.amount, label });
  }
  return { ...s, entries: s.entries.filter((e) => !drop.has(e.id)), ledger: [...s.ledger.filter((l) => !dropLedger.has(l.id)), ...add] };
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
