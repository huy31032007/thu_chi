import type { MonthId } from '../../core/dates';
import { applyAlias, parseLine } from '../../core/parser/line';
import { parseNote } from '../../core/parser/note';
import { autoSession, composeSource, copyPlan, GROUP_EXPENSE_EXTRA, groupIdOf, makePlanItem, newId, toGrouped } from '../../core/plan';
import { paysNextMonth, remapSessions } from '../../core/sessions';
import type { PlanGroup, PlanItem, Section } from '../../core/types';
import type { AppState } from '../migrate';
import { patchMonth, patchGroups, monthGroups, parseOpts, parseAmount, dropRecordsOf, getState, commit } from '../store';

// ───────────── Kế hoạch ─────────────

export function addGroup(m: MonthId, section: 'income' | 'expense', name: string) {
  const g: PlanGroup = { id: newId(), section, name: name.trim() };
  commit(`Đã thêm thư mục "${g.name}".`, (st) => patchGroups(st, m, (gs) => [...gs, g]));
}

export function renameGroup(m: MonthId, id: string, name: string) {
  commit('Đã đổi tên thư mục.', (st) => patchGroups(st, m, (gs) => gs.map((g) => (g.id === id ? { ...g, name: name.trim() } : g))));
}

/** Xoá thư mục cùng các khoản bên trong. */
export function deleteGroup(m: MonthId, id: string) {
  const before = monthGroups(getState(), m);
  const g = before.find((x) => x.id === id);
  if (!g) return;
  const gone = new Set((getState().months[m]?.items ?? []).filter((i) => groupIdOf(i, before) === id).map((i) => i.id));
  commit(`Đã xoá thư mục "${g.name}".`, (st) => {
    const next = patchGroups(
      st,
      m,
      (gs) => gs.filter((x) => x.id !== id),
      (items) => items.filter((i) => groupIdOf(i, before) !== id),
    );
    // Buổi đã ghi của các khoản bị xoá cũng bỏ theo (hoàn tác khôi phục cả hai).
    return gone.size ? dropRecordsOf(next, gone) : next;
  });
}

export function addLine(
  m: MonthId,
  section: Section,
  text: string,
  day?: number,
  groupId?: string,
): { ok: true } | { ok: false; message: string } {
  const p = parseLine(text, parseOpts());
  if (!p.ok) return { ok: false, message: p.message };
  let item = makePlanItem({
    section,
    sourceText: text.replace(/\s*=.*$/, '').trim(),
    label: p.label,
    unitAmount: p.unitAmount,
    quantity: p.quantity,
    amount: p.amount,
  });
  if ((getState().months[m]?.items ?? []).some((i) => i.isRemainder)) item = { ...item, isRemainder: false };
  if (day && section !== 'allocation') item = { ...item, dateRule: { kind: 'day', day }, dateIsGuess: false };
  if (groupId) {
    item = { ...item, groupId };
    // Chi tiêu thêm: không bắt buộc, không có ngày cố định.
    if (groupId === GROUP_EXPENSE_EXTRA) item = { ...item, priority: 2, dateRule: day ? item.dateRule : { kind: 'none' }, dateIsGuess: false };
    item = autoSession(item);
  } else if (section !== 'allocation') item = toGrouped(item);
  commit(`Đã thêm "${item.sourceText}".`, (st) => patchMonth(st, m, (items) => [...items, item]));
  return { ok: true };
}

/**
 * Thêm khoản với tên và số tiền nhập riêng. Số tiền vẫn hiểu kiểu Math Notes:
 * "130x4" (đơn giá × số lần), "1tr6", "35k", "1.375".
 */
export function addItem(
  m: MonthId,
  section: Section,
  name: string,
  amountText: string,
  groupId?: string,
): { ok: true } | { ok: false; field: 'name' | 'amount'; message: string } {
  const label = name.trim();
  if (!label) return { ok: false, field: 'name', message: 'Nhập tên khoản' };
  const r = parseAmount(amountText);
  if (!r.ok) return { ok: false, field: 'amount', message: r.message };
  let item = makePlanItem({
    section,
    sourceText: `${label} ${amountText.trim()}`,
    label: applyAlias(label, getState().settings.aliases),
    unitAmount: r.unitAmount,
    quantity: r.quantity,
    amount: r.amount,
  });
  if ((getState().months[m]?.items ?? []).some((i) => i.isRemainder)) item = { ...item, isRemainder: false };
  if (groupId) {
    item = { ...item, groupId };
    if (groupId === GROUP_EXPENSE_EXTRA) item = { ...item, priority: 2, dateRule: { kind: 'none' }, dateIsGuess: false };
    item = autoSession(item);
  } else if (section !== 'allocation') item = toGrouped(item);
  commit(`Đã thêm "${item.label}".`, (st) => patchMonth(st, m, (items) => [...items, item]));
  return { ok: true };
}

export function importNote(m: MonthId, text: string) {
  const r = parseNote(text, parseOpts());
  const items = r.items.map((n) => toGrouped(makePlanItem(n)));
  commit(`Đã thêm ${items.length} dòng vào kế hoạch.`, (st) => patchMonth(st, m, (old) => [...old, ...items]));
  return r;
}

const DERIVED_ITEM_KEYS = ['sessionsDone', 'sessionsPrev', 'entryCount', 'entryTotal', 'entryReceived'] as const;

export function updateItem(m: MonthId, id: string, patch: Partial<PlanItem>, opts: { parse?: boolean } = {}): string | null {
  let p2: Partial<PlanItem> = { ...patch };
  // Trường CHỈ để hiển thị (suy ra từ sổ buổi / buổi con) không bao giờ được lưu vào kế hoạch.
  for (const k of DERIVED_ITEM_KEYS) delete p2[k];
  if (patch.sourceText !== undefined && opts.parse !== false) {
    const p = parseLine(patch.sourceText, parseOpts());
    if (!p.ok) return p.message;
    p2 = { ...p2, label: p.label, unitAmount: p.unitAmount, quantity: p.quantity, amount: p.amount };
  }
  const raw = getState().months[m]?.items.find((i) => i.id === id);
  if (raw && p2.section !== undefined && p2.section !== raw.section) {
    const blocked = sectionChangeBlocked(getState(), m, id);
    if (blocked) return blocked;
  }
  commit('Đã lưu thay đổi.', (st) =>
    patchMonth(st, m, (items) =>
      items.map((i) => {
        if (p2.isRemainder && i.id !== id) return { ...i, isRemainder: false };
        return i.id === id ? { ...i, ...p2 } : i;
      }),
    ),
  );
  return null;
}

/** Các tháng dùng kế hoạch riêng của tháng m: chính m và các tháng sau chưa có kế hoạch riêng đang mượn m. */
function monthsUsingPlanOf(s: AppState, m: MonthId): Set<MonthId> {
  const out = new Set<MonthId>([m]);
  const used = new Set<MonthId>([m, ...s.entries.map((e) => e.monthId), ...Object.keys(s.status).map((k) => k.slice(0, 7))]);
  for (const k of used) {
    if (k <= m || s.months[k]?.items.length) continue;
    const src = Object.keys(s.months)
      .filter((x) => x < k && s.months[x].items.length)
      .sort()
      .pop();
    if (src === m) out.add(k);
  }
  return out;
}

/**
 * Đổi Thu ↔ Chi (↔ phân bổ) của một khoản chỉ an toàn khi khoản chưa có buổi con và chưa đánh dấu đã nhận/đã trả
 * ở tháng dùng nó: tiền buổi đã nhận (`ent:*`) và dấu đã nhận/đã trả đã cộng/trừ vào số dư theo nhóm cũ; đổi nhóm làm chúng
 * mồ côi hoặc bị hiểu ngược (tiền vào thành tiền ra khi gộp đồng bộ, chốt tháng). Trả thông báo lỗi hoặc null.
 */
function sectionChangeBlocked(s: AppState, m: MonthId, id: string): string | null {
  const months = monthsUsingPlanOf(s, m);
  if (s.entries.some((e) => e.itemId === id && months.has(e.monthId))) {
    return 'Khoản này đang có buổi con. Xoá các buổi trước khi đổi sang nhóm khác.';
  }
  const done = Object.entries(s.status).some(([k, v]) => {
    if (v?.state !== 'done' || !months.has(k.slice(0, 7))) return false;
    const prefix = `${k.slice(0, 7)}:${id}:`;
    return k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length));
  });
  return done ? 'Khoản này đã đánh dấu đã nhận/đã trả. Bỏ đánh dấu trước khi đổi nhóm Thu/Chi.' : null;
}

/** Đổi nhanh số lần nhận/chi (giữ số tiền mỗi lần). */
export function setQuantity(m: MonthId, it: PlanItem, quantity: number) {
  const q = Math.max(1, Math.min(99, Math.round(quantity)));
  if (q === it.quantity) return;
  const unit = it.quantity > 0 && Number.isInteger(it.quantity) ? it.unitAmount : it.amount;
  updateItem(m, it.id, { quantity: q, unitAmount: unit, amount: unit * q, sourceText: composeSource(it.label, unit, q) }, { parse: false });
}

export function deleteItem(m: MonthId, it: PlanItem) {
  commit(`Đã xoá dòng "${it.sourceText}".`, (st) => dropRecordsOf(patchMonth(st, m, (items) => items.filter((i) => i.id !== it.id)), new Set([it.id])));
}

export function copyFromMonth(from: MonthId, to: MonthId) {
  const src = getState().months[from]?.items ?? [];
  // Tháng `to` đang MƯỢN đúng kế hoạch của `from` (chưa có kế hoạch riêng): giữ nguyên id khoản. Mọi thứ đã ghi trong tháng
  // `to` theo id cũ — dấu đã nhận/đã trả (`<tháng>:<khoản>:<k>`), dời ngày, bảng chia, chi nhanh gắn ngân sách — vẫn khớp;
  // đổi id thì các khoản đã nhận hiện lại "chờ" và tích lần nữa là cộng tiền hai lần. Hai máy cùng chép cũng không nhân đôi kế hoạch.
  const borrowing =
    !getState().months[to]?.items.length &&
    Object.keys(getState().months)
      .filter((k) => k < to && getState().months[k].items.length)
      .sort()
      .pop() === from;
  // Khoản học phí "nộp sau" giữ nguyên id: các buổi chưa nộp (đếm qua mọi tháng) vẫn thuộc đúng khoản ở tháng mới.
  const items = borrowing ? src.map((it) => ({ ...it })) : copyPlan(src).map((x, i) => (paysNextMonth(src[i]) ? { ...x, id: src[i].id } : x));
  // Tháng `to` chưa có kế hoạch riêng thì đang mượn kế hoạch tháng trước: buổi đã ghi (Hôm nay → +1)
  // mang id khoản cũ → chuyển sang id khoản mới, không thì số buổi và tiền "biến mất".
  const idMap: Record<string, string> = {};
  src.forEach((it, i) => (idMap[it.id] = items[i].id));
  commit(`Đã chép kế hoạch tháng ${Number(from.slice(5))}.`, (st) => ({
    ...st,
    months: { ...st.months, [to]: { id: to, items, groups: monthGroups(st, from), createdFrom: from } },
    sessions: remapSessions(st.sessions, to, idMap),
    // Buổi con ghi trên khoản mượn của tháng trước cũng theo id khoản mới.
    entries: st.entries.map((e) => (e.monthId === to && idMap[e.itemId] ? { ...e, itemId: idMap[e.itemId] } : e)),
  }));
}
