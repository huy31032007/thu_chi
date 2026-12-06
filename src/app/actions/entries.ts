import { isValidISO, monthOf, type ISODate, type MonthId } from '../../core/dates';
import { newId } from '../../core/plan';
import { entryAmount, entryLedgerId, foldMonthStatus, makeEntry, unfoldCarriedMonthStatus, validateEntry } from '../../core/entries';
import { effectiveItems } from '../derive';
import type { AppState } from '../migrate';
import { addEntry, removeEntries, parseAmount, findItem, getState, commit } from '../store';

// ───────────── Buổi con của khoản thu ─────────────

type EntryResult = { ok: true } | { ok: false; field: 'date' | 'amount'; message: string };

/** Ngày mặc định cho một buổi mới trong tháng m: hôm nay nếu cùng tháng, không thì mùng 1. */
function entryDate(m: MonthId, t: ISODate): ISODate {
  return monthOf(t) === m ? t : `${m}-01`;
}

/** Khoản đã có lần "đã nhận cả tháng" (đường `status` cũ) trong tháng m? Khi đó không thêm được buổi con (tránh đếm đôi). */
function hasMonthStatusDone(s: AppState, m: MonthId, itemId: string): boolean {
  const prefix = `${m}:${itemId}:`;
  // Phần sau tiền tố phải là chỉ số lần phát sinh (số), để id khoản có dấu ':' không bắt nhầm khoản khác.
  return Object.entries(s.status).some(([k, v]) => k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length)) && v?.state === 'done');
}

/**
 * Thêm một buổi con cho khoản thu. Số tiền hiểu như Math Notes ("160", "150k", "1tr2").
 * `received: true` = thêm buổi VÀ tích đã nhận trong một bước hoàn tác (ngày nhận = `t`).
 */
export function addItemEntry(
  itemId: string,
  m: MonthId,
  t: ISODate,
  amountText: string,
  opts: { date?: ISODate; note?: string; received?: boolean; count?: number } = {},
): EntryResult {
  const it = findItem(m, itemId);
  if (!it || it.section !== 'income') return { ok: false, field: 'amount', message: 'Không tìm thấy khoản thu' };
  const date = opts.date ?? entryDate(m, t);
  const amt = parseAmount(amountText);
  const count = opts.count ?? 1;
  const err = validateEntry(date, amt.ok ? amt.amount : null, count);
  if (err || !amt.ok) return { ok: false, field: !isValidISO(date) ? 'date' : 'amount', message: amt.ok ? (err as string) : amt.message };
  // Đơn giá 1 buổi chỉ được chốt khi tiền đúng bằng đơn giá × số buổi (không thì là số tự nhập, không có rate).
  const rate = it.unitAmount > 0 && amt.amount === entryAmount(it.unitAmount, count) ? it.unitAmount : undefined;
  let e = makeEntry(newId(), itemId, m, date, amt.amount, opts.note, { count, rate });
  if (opts.received) e = { ...e, received: true, receivedAt: t };
  const ent = e;
  commit(opts.received ? `Đã nhận ${it.label}.` : `Đã thêm buổi ${it.label}.`, (st) => {
    const next: AppState = {
      ...st,
      entries: [...st.entries, ent],
      // Khoản đã có buổi con thì hiện nút "+ buổi" nhanh ở Hôm nay và chép sang tháng sau.
      months: markTracks(st.months, itemId),
    };
    const withMoney = ent.received
      ? addEntry(next, { kind: 'income', id: entryLedgerId(ent.id), date: t, monthId: monthOf(t), amount: ent.amount, label: it.label })
      : next;
    // Khoản đang tích "đã nhận cả tháng": chuyển sang chế độ từng buổi. Dấu 0đ bỏ đi; dấu có tiền thành một buổi
    // "Đã nhận cả tháng" (số dư giữ nguyên), rồi buổi mới cộng thêm vào tổng.
    const prefix = `${m}:${itemId}:`;
    const status = { ...withMoney.status };
    for (const [k, v] of Object.entries(status)) if (k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length)) && v?.state === 'done' && !v.amount) delete status[k];
    // Dấu cả tháng của khoản đã ghi buổi từ tháng trước là tiền tháng trước → khoản thu thường, không thành buổi tháng này.
    return unfoldCarriedMonthStatus(foldMonthStatus({ ...withMoney, status }));
  });
  return { ok: true };
}

function markTracks(months: AppState['months'], itemId: string): AppState['months'] {
  let changed = false;
  const out: AppState['months'] = {};
  for (const [k, md] of Object.entries(months)) {
    const hit = md.items.some((i) => i.id === itemId && !i.tracksEntries);
    if (!hit) {
      out[k] = md;
      continue;
    }
    changed = true;
    out[k] = { ...md, items: md.items.map((i) => (i.id === itemId ? { ...i, tracksEntries: true } : i)) };
  }
  return changed ? out : months;
}

/** Sửa ngày / số tiền / ghi chú. Buổi đã nhận: đổi số tiền thì bút toán tiền vào đổi theo (số dư đúng). */
export function updateItemEntry(id: string, patch: { date?: ISODate; amountText?: string; note?: string; count?: number }): EntryResult {
  const cur = getState().entries.find((x) => x.id === id);
  if (!cur) return { ok: false, field: 'amount', message: 'Không tìm thấy buổi' };
  const date = patch.date ?? cur.date;
  let amount = cur.amount;
  if (patch.amountText !== undefined) {
    const r = parseAmount(patch.amountText);
    if (!r.ok) return { ok: false, field: 'amount', message: r.message };
    amount = r.amount;
  }
  const count = patch.count ?? cur.count ?? 1;
  // Đổi số buổi mà không gõ tiền riêng: tính lại theo đơn giá đã chốt của CHÍNH buổi này (không theo đơn giá hiện tại của khoản).
  if (patch.amountText === undefined && count !== (cur.count ?? 1) && cur.rate !== undefined && Number.isInteger(count) && count >= 1) amount = entryAmount(cur.rate, count);
  const err = validateEntry(date, amount, count);
  if (err) return { ok: false, field: !isValidISO(date) ? 'date' : 'amount', message: err };
  const note = patch.note !== undefined ? patch.note.replace(/\s+/g, ' ').trim().slice(0, 200) : cur.note;
  // Buổi thuộc tháng của NGÀY buổi (tiền kế hoạch tháng đó). Dời sang tháng khác chỉ khi khoản có trong kế hoạch tháng mới
  // (riêng hoặc mượn) và tháng mới chưa "nhận cả tháng" khoản này — không thì buổi bị ẩn hoặc tiền bị đếm đôi.
  // Bút toán tiền vào của buổi đã nhận giữ nguyên (tháng của nó là tháng NHẬN tiền).
  const monthId = monthOf(date);
  if (monthId !== cur.monthId) {
    const mm = Number(monthId.slice(5));
    if (!effectiveItems(getState(), monthId).some((i) => i.id === cur.itemId && i.section === 'income')) {
      return { ok: false, field: 'date', message: `Khoản này không có trong kế hoạch tháng ${mm}. Chọn ngày trong tháng ${Number(cur.monthId.slice(5))}.` };
    }
    if (hasMonthStatusDone(getState(), monthId, cur.itemId)) {
      return { ok: false, field: 'date', message: `Khoản này đã đánh dấu đã nhận cả tháng ${mm}. Bỏ tích trước khi dời buổi sang tháng đó.` };
    }
  }
  commit('Đã lưu buổi.', (st) => {
    const { note: _n, count: _c, rate: _r, ...rest } = cur;
    void _n, void _c, void _r;
    // Giữ đơn giá chốt chỉ khi tiền vẫn = rate × count.
    const keepRate = cur.rate !== undefined && amount === entryAmount(cur.rate, count);
    const nextEntry = { ...rest, date, monthId, amount, ...(count !== 1 ? { count } : {}), ...(keepRate ? { rate: cur.rate } : {}), ...(note ? { note } : {}) };
    let next: AppState = { ...st, entries: st.entries.map((x) => (x.id === id ? nextEntry : x)) };
    if (cur.received && amount !== cur.amount) {
      const lid = entryLedgerId(id);
      const old = st.ledger.find((e) => e.id === lid);
      next = removeEntries(next, (e) => e.id === lid);
      next = addEntry(next, { kind: 'income', id: lid, date: old?.date ?? cur.receivedAt ?? date, monthId: old?.monthId ?? monthOf(old?.date ?? cur.receivedAt ?? date), amount, label: labelOfEntry(st, cur) });
    }
    return next;
  });
  return { ok: true };
}

function labelOfEntry(s: AppState, e: { itemId: string; monthId?: MonthId }): string {
  // Tên trong kế hoạch tháng của buổi trước (khoản cùng id có thể đã đổi tên ở tháng khác).
  const own = e.monthId ? effectiveItems(s, e.monthId).find((i) => i.id === e.itemId) : undefined;
  if (own) return own.label;
  for (const md of Object.values(s.months)) {
    const it = md.items.find((i) => i.id === e.itemId);
    if (it) return it.label;
  }
  return 'Khoản thu';
}

/** Xoá một buổi con; đã nhận thì trả lại tiền. Hoàn tác được. */
export function deleteItemEntry(id: string): boolean {
  const cur = getState().entries.find((x) => x.id === id);
  if (!cur) return false;
  commit('Đã xoá buổi.', (st) => {
    const next = { ...st, entries: st.entries.filter((x) => x.id !== id) };
    return cur.received ? removeEntries(next, (e) => e.id === entryLedgerId(id)) : next;
  });
  return true;
}

/**
 * Nhận tiền cuối tháng: tích "đã nhận" mọi buổi CHƯA nhận của khoản trong tháng m trong một bước hoàn tác
 * (mỗi buổi một bút toán `ent:<id>`, cộng vào số dư). Phần chưa nhận về 0. Không có buổi nào chờ → false.
 */
export function receiveAllEntries(itemId: string, m: MonthId, t: ISODate): boolean {
  const pending = getState().entries.filter((e) => e.itemId === itemId && e.monthId === m && !e.received);
  if (!pending.length) return false;
  const ids = new Set(pending.map((e) => e.id));
  commit(`Đã nhận ${labelOfEntry(getState(), pending[0])}: ${pending.length} dòng buổi.`, (st) => {
    let next: AppState = { ...st, entries: st.entries.map((x) => (ids.has(x.id) && !x.received ? { ...x, received: true, receivedAt: t } : x)) };
    for (const e of pending) {
      const lid = entryLedgerId(e.id);
      if (next.ledger.some((l) => l.id === lid)) continue;
      next = addEntry(next, { kind: 'income', id: lid, date: t, monthId: monthOf(t), amount: e.amount, label: labelOfEntry(st, e) });
    }
    return next;
  });
  return true;
}

/** Tích / bỏ tích "đã nhận" của một buổi con: tích thì cộng tiền vào số dư (bút toán `ent:<id>`), bỏ tích thì trả lại. */
export function toggleEntryReceived(id: string, t: ISODate): boolean {
  const cur = getState().entries.find((x) => x.id === id);
  if (!cur) return false;
  const lid = entryLedgerId(id);
  if (cur.received) {
    commit(`Đã bỏ nhận buổi ${labelOfEntry(getState(), cur)}.`, (st) =>
      removeEntries({ ...st, entries: st.entries.map((x) => (x.id === id ? (({ receivedAt: _r, ...r }) => ({ ...r, received: false }))(x) : x)) }, (e) => e.id === lid),
    );
    return true;
  }
  commit(`Đã nhận ${labelOfEntry(getState(), cur)}.`, (st) => {
    const next = { ...st, entries: st.entries.map((x) => (x.id === id ? { ...x, received: true, receivedAt: t } : x)) };
    if (st.ledger.some((e) => e.id === lid)) return next; // đã có bút toán (đồng bộ lặp): không cộng lần hai
    return addEntry(next, { kind: 'income', id: lid, date: t, monthId: monthOf(t), amount: cur.amount, label: labelOfEntry(st, cur) });
  });
  return true;
}
