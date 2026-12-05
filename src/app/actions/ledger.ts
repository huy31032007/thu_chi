import { safeAfterForecast, type Occurrence } from '../../core/cashflow';
import { isValidISO, monthOf, todayVN, type ISODate, type MonthId } from '../../core/dates';
import type { DeficitFix } from '../../core/deficit';
import { balanceEffect, makeQuickExpense, reconcileBalance } from '../../core/ledger';
import { parseLine } from '../../core/parser/line';
import { newId } from '../../core/plan';
import { closeMonth as computeClose } from '../../core/rollover';
import { extractTags, withTags } from '../../core/tags';
import type { LedgerEntry, WalletTag } from '../../core/types';
import { track } from '../usage';
import { effectiveItems, monthOccurrences, summaryOf, todayView } from '../derive';
import type { AppState } from '../migrate';
import { addEntry, removeEntries, parseOpts, parseAmount, buildSplit, dropSplit, isAutoDue, extraOccurrence, findItem, effectiveItemsOf, getState, commit } from '../store';

// ───────────── Đánh dấu đã trả / đã nhận + chia tiền ─────────────

/** Đánh dấu / bỏ đánh dấu. Trả về true nếu vừa nhận một khoản thu (UI mở bảng chia). */
export function toggleOccurrence(occ: Occurrence, t: ISODate): boolean {
  const cur = getState().status[occ.id];
  const sign = occ.section === 'income' ? 1 : -1;
  if (cur?.state === 'done') {
    const amt = cur.amount ?? occ.amount;
    const autoDue = isAutoDue(effectiveItemsOf(occ.monthId).find((x) => x.id === occ.itemId), occ.expected, t);
    commit(`Đã bỏ đánh dấu ${occ.label}.`, (st) => {
      const status = { ...st.status };
      // Auto-pay đã đến hạn: giữ dấu "bỏ qua" để autoSettleDue không tự trừ lại.
      if (autoDue) status[occ.id] = { state: 'skipped', at: t };
      else delete status[occ.id];
      return dropSplit({ ...st, status, balance: st.balance - sign * amt }, occ.id);
    });
    return false;
  }
  const verb = occ.section === 'income' ? 'đã nhận' : 'đã trả';
  const paid = occ.amount;
  commit(`Đã đánh dấu ${occ.label} ${verb}.`, (st) => {
    const next: AppState = {
      ...st,
      status: { ...st.status, [occ.id]: { state: 'done', amount: paid, at: t } },
      balance: st.balance + sign * paid,
    };
    // Tiền về chỉ cộng vào số dư, không tự chia vào các khoản (không tạo bảng chia).
    return next;
  });
  return false;
}

/** Tiền về ngoài kế hoạch: chỉ ghi bút toán, cộng vào số dư (không chia). Trả về id bút toán. */
export function receiveExtra(label: string, amount: number, t: ISODate): string {
  const e = { kind: 'income' as const, id: newId(), date: t, monthId: monthOf(t), amount, label };
  commit(`Đã ghi tiền về: ${label}.`, (st) => addEntry(st, e));
  return e.id;
}

/** Bỏ khoản tiền về ngoài kế hoạch (xoá bút toán, bảng chia và các lần chuyển của nó). */
export function unreceiveExtra(occId: string) {
  const sp = getState().splits[occId];
  if (!sp?.extraEntryId) return;
  commit(`Đã bỏ ${sp.label}.`, (st) => dropSplit(st, occId));
}

/**
 * Tích / bỏ tích "đã nhận" cho một khoản thu KHÔNG có buổi con trong tháng m. Dùng cùng id lần phát sinh
 * (`<tháng>:<khoản>:0`) với danh sách Sắp tới/Lịch nên hai nơi luôn khớp. Không mở bảng chia tiền.
 */
export function toggleItemReceived(itemId: string, m: MonthId, t: ISODate): boolean {
  const it = findItem(m, itemId);
  if (!it || (it.section !== 'income' && it.section !== 'expense') || it.entryCount || it.tracksEntries) return false;
  const sign = it.section === 'income' ? 1 : -1;
  const noun = it.section === 'income' ? 'nhận' : 'chi';
  const occId = `${m}:${itemId}:0`;
  // Khoản về nhiều lần trong tháng (hằng tuần): "nhận cả tháng" = mọi lần phát sinh của tháng, mỗi lần đúng số tiền của nó.
  // Chỉ tích lần đầu với cả số tiền tháng thì các lần sau vẫn "chờ" ở Sắp tới/dự phóng, tích tiếp ở đó là cộng tiền hai lần.
  // Khoản không có ngày (không sinh lần phát sinh) dùng id lần đầu `<tháng>:<khoản>:0` với cả số tiền.
  const occs = monthOccurrences(getState(), m).filter((o) => o.itemId === itemId);
  const parts: { id: string; amount: number; expected?: ISODate }[] = occs.length
    ? occs.map((o) => ({ id: o.id, amount: o.amount, expected: o.expected }))
    : [{ id: occId, amount: it.amount }];
  if (getState().status[occId]?.state === 'done') {
    const all = parts.some((x) => x.id === occId) ? parts : [...parts, { id: occId, amount: it.amount }];
    commit(`Đã bỏ ${noun} ${it.label}.`, (st) => {
      const status = { ...st.status };
      let balance = st.balance;
      for (const p of all) {
        const cur = st.status[p.id];
        if (cur?.state !== 'done') continue;
        balance -= sign * (cur.amount ?? p.amount);
        if (p.expected && isAutoDue(it, p.expected, t)) status[p.id] = { state: 'skipped', at: t };
        else delete status[p.id];
      }
      return all.reduce((acc, p) => dropSplit(acc, p.id), { ...st, status, balance } as AppState);
    });
    return true;
  }
  commit(`Đã ${noun} ${it.label}.`, (st) => {
    const status = { ...st.status };
    let balance = st.balance;
    for (const p of parts) {
      if (status[p.id]?.state === 'done') continue; // lần đã đánh dấu riêng ở Sắp tới: không cộng lại
      status[p.id] = { state: 'done', amount: p.amount, at: t };
      balance += sign * p.amount;
    }
    return { ...st, status, balance };
  });
  return true;
}

/** Sửa số tiền thật đã nhận (vd dạy ít buổi) → tính lại bảng chia. */
export function setReceivedAmount(occ: Occurrence, amount: number, t: ISODate) {
  const cur = getState().status[occ.id];
  if (!cur || occ.section !== 'income' || getState().splits[occ.id]?.done.length) return;
  const old = cur.amount ?? occ.amount;
  commit('Đã sửa số tiền nhận.', (st) => {
    const balanceBefore = st.balance - old;
    const next = { ...st, status: { ...st.status, [occ.id]: { ...cur, amount } }, balance: balanceBefore + amount };
    return buildSplit(next, occ, amount, balanceBefore, t);
  });
}

/** Đánh dấu đã chuyển một dòng trong bảng chia. Chứng khoán = chuyển ra khỏi ví chi tiêu. */
export function toggleSplitRow(occId: string, key: string, t: ISODate) {
  const sp = getState().splits[occId];
  const row = sp?.rows.find((r) => r.key === key);
  if (!sp || !row || row.kind === 'keep') return;
  const on = !sp.done.includes(key);
  const entryId = `split:${occId}:${key}`;
  commit(on ? `Đã chuyển ${row.label}.` : null, (st) => {
    const done = on ? [...sp.done, key] : sp.done.filter((k) => k !== key);
    let next: AppState = { ...st, splits: { ...st.splits, [occId]: { ...sp, done } } };
    if (row.kind === 'stocks') {
      next = on
        ? addEntry(next, { kind: 'transfer', id: entryId, date: t, monthId: sp.monthId, target: 'stocks', amount: row.amount })
        : removeEntries(next, (e) => e.id === entryId);
    }
    return next;
  });
}

// ───────────── Chi nhanh, đối soát, gỡ hụt, chốt tháng ─────────────

export function addQuickExpense(
  text: string,
  t: ISODate,
  wallet?: WalletTag,
  extraTags: readonly string[] = [],
  groupId?: string,
): { ok: true } | { ok: false; message: string } {
  const { clean, names } = extractTags(text);
  const p = parseLine(clean, parseOpts());
  if (!p.ok) return { ok: false, message: p.message };
  if (p.amount <= 0) return { ok: false, message: 'Số tiền chi phải lớn hơn 0' };
  const all = [...new Set([...names, ...extraTags.map((x) => x)])];
  track(t === todayVN() ? 'quick:live' : 'quick:backfill');
  commit(`Đã ghi chi ${p.label}.`, (st) => {
    const { tags, ids } = withTags(st.tags, all);
    const e = makeQuickExpense({ id: newId(), date: t, amount: p.amount, label: p.label, sourceText: clean, wallet, tags: ids, groupId });
    return { ...addEntry(st, e), tags };
  });
  return { ok: true };
}

/** Các dòng sổ sửa được: chi nhanh (trừ nộp học phí) và tiền về ngoài kế hoạch chưa có bảng chia. Buổi `ent:` do buổi quản lý. */
export function isEditableEntry(s: AppState, id: string): boolean {
  const e = s.ledger.find((x) => x.id === id);
  if (!e || id.startsWith('ent:')) return false;
  if (e.kind === 'expense') return !e.paysItemId;
  if (e.kind === 'income') return !Object.values(s.splits).some((sp) => sp.extraEntryId === id);
  return false;
}

/** Sửa nhãn / số tiền / ngày của một dòng sổ (số dư tự cập nhật theo chênh lệch). */
export function updateLedgerEntry(id: string, patch: { label: string; amountText: string; date: ISODate }): { ok: true } | { ok: false; field: 'label' | 'amount' | 'date'; message: string } {
  if (!isEditableEntry(getState(), id)) return { ok: false, field: 'amount', message: 'Dòng này không sửa trực tiếp được' };
  const label = patch.label.replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!label) return { ok: false, field: 'label', message: 'Nhập nội dung' };
  if (!isValidISO(patch.date)) return { ok: false, field: 'date', message: 'Chọn ngày hợp lệ' };
  const r = parseAmount(patch.amountText);
  if (!r.ok) return { ok: false, field: 'amount', message: r.message };
  if (r.amount <= 0) return { ok: false, field: 'amount', message: 'Số tiền phải lớn hơn 0' };
  commit('Đã sửa khoản.', (st) => {
    const idx = st.ledger.findIndex((x) => x.id === id);
    const old = st.ledger[idx];
    if (idx < 0 || (old.kind !== 'expense' && old.kind !== 'income')) return st;
    const upd = { ...old, label, amount: r.amount, date: patch.date, monthId: monthOf(patch.date) } as LedgerEntry;
    const ledger = st.ledger.slice();
    ledger[idx] = upd;
    return { ...st, ledger, balance: st.balance - balanceEffect(old) + balanceEffect(upd) };
  });
  return { ok: true };
}

export function deleteEntry(id: string) {
  const e = getState().ledger.find((x) => x.id === id);
  // Bút toán tiền vào của buổi con do buổi quản lý (bỏ tích / xoá buổi); xoá riêng thì buổi vẫn "đã nhận" mà tiền mất,
  // rồi lần đồng bộ sau tự thêm lại → số dư nhảy.
  if (!e || id.startsWith('ent:')) return;
  commit('Đã xoá khoản chi.', (st) => removeEntries(st, (x) => x.id === id));
}

/** Đặt số dư thật. Lần đầu = số dư mở đầu; sau đó tạo bút toán điều chỉnh minh bạch. */
export function reconcile(actual: number, t: ISODate) {
  if (!getState().balanceSetAt) {
    commit('Đã lưu số dư.', (st) => ({ ...st, balance: actual, balanceSetAt: t }));
    return;
  }
  const adj = reconcileBalance(actual, getState().balance, t, newId());
  if (!adj) return;
  commit('Đã đối soát số dư.', (st) => ({ ...addEntry(st, adj), balanceSetAt: t }));
}

export function applyDeficitFix(fix: DeficitFix) {
  commit(`Đã dời ${fix.label}.`, (st) => ({ ...st, overrides: { ...st.overrides, [fix.occId]: fix.to } }));
}

export function clearOverride(occId: string) {
  commit('Đã trả lại ngày cũ.', (st) => {
    const overrides = { ...st.overrides };
    delete overrides[occId];
    return { ...st, overrides };
  });
}

export function monthClose(m: MonthId, t: ISODate) {
  const s = getState();
  const v = todayView(s, t);
  const occ = monthOccurrences(s, m);
  const have = new Set(occ.map((o) => o.id));
  // Khoản thu không có ngày đã tích "đã nhận" (id `<tháng>:<khoản>:0`) không sinh lần phát sinh → thêm lần "ảo" để vào Thu thực tế.
  const virtual = effectiveItems(s, m)
    .filter((i) => (i.section === 'income' || i.section === 'expense') && !i.entryCount && s.status[`${m}:${i.id}:0`]?.state === 'done' && !have.has(`${m}:${i.id}:0`))
    .map((i): Occurrence => ({ ...extraOccurrence(i.id, i.label, i.amount, `${m}-01`), id: `${m}:${i.id}:0`, itemId: i.id, section: i.section as 'income' | 'expense' }));
  return computeClose({
    monthId: m,
    occurrences: virtual.length ? [...occ, ...virtual] : occ,
    status: s.status,
    ledger: s.ledger,
    summary: summaryOf(s, m),
    maxTransferable: Math.max(0, safeAfterForecast(v.days, s.balance, s.settings.floor).safe),
  });
}

export function applyMonthClose(m: MonthId, t: ISODate, choice: 'split' | 'carry') {
  const c = monthClose(m, t);
  commit(choice === 'split' ? 'Đã chốt tháng và chia phần dư.' : 'Đã chốt tháng, giữ phần dư.', (st) => {
    if (st.closedMonths[m]) return st; // đã chốt (vd bấm hai lần) → không chuyển tiền lần nữa
    let next = st;
    if (choice === 'split') {
      if (c.suggestion.stocks > 0)
        next = addEntry(next, { kind: 'transfer', id: `close:${m}:stocks`, date: t, monthId: m, target: 'stocks', amount: c.suggestion.stocks, note: 'chốt tháng' });
    }
    return {
      ...next,
      closedMonths: {
        ...next.closedMonths,
        [m]: { at: t, choice, leftover: c.leftover, stocks: choice === 'split' ? c.suggestion.stocks : 0 },
      },
    };
  });
}

/**
 * Khoản chi tự trừ (Thẻ tự trừ) có ngày rõ ràng — ngày đã xác nhận, không phải ngày ví dụ: đến ngày đó thì tự trừ tiền
 * và tính vào Chi. Cùng id lần phát sinh + ngày dự kiến nên hai máy ra cùng kết quả khi đồng bộ.
 * Chỉ xét tháng của `t`, bỏ qua tháng đã chốt và lần đã có dấu (kể cả "bỏ qua" do người dùng bỏ tích).
 */
export function autoSettleDue(t: ISODate): number {
  const m = monthOf(t);
  if (getState().closedMonths[m]) return 0;
  const items = new Map(effectiveItemsOf(m).map((i) => [i.id, i]));
  const due: Occurrence[] = [];
  for (const o of monthOccurrences(getState(), m)) {
    const it = items.get(o.itemId);
    if (o.section !== 'expense' || !it?.autopay || it.dateIsGuess || it.dateRule.kind === 'none') continue;
    if (o.expected <= t && !getState().status[o.id]) due.push(o);
  }
  if (!due.length) return 0;
  let n = 0;
  // Không có nhãn/Hoàn tác: hoàn tác sẽ xoá dấu và lần sau lại tự trừ; muốn bỏ thì bỏ tích khoản đó.
  commit(null, (st) => {
    const status = { ...st.status };
    let balance = st.balance;
    n = 0;
    for (const o of due) {
      if (status[o.id]) continue;
      status[o.id] = { state: 'done', amount: o.amount, at: o.expected };
      balance -= o.amount;
      n++;
    }
    return n ? { ...st, status, balance } : st;
  });
  return n;
}
