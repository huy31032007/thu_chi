import { useEffect, useState } from 'preact/hooks';
import { safeAfterForecast, splitInflow, waitingText, type Occurrence } from '../core/cashflow';
import { isValidISO, monthOf, todayVN, type ISODate, type MonthId } from '../core/dates';
import type { DeficitFix } from '../core/deficit';
import { balanceEffect, makeQuickExpense, reconcileBalance } from '../core/ledger';
import { evalExpr } from '../core/parser/expr';
import { applyAlias, parseLine } from '../core/parser/line';
import { parseNote } from '../core/parser/note';
import { autoSession, composeSource, copyPlan, GROUP_EXPENSE_EXTRA, groupIdOf, groupsOrDefault, makePlanItem, newId, normalizeRemainder, toGrouped } from '../core/plan';
import { closeMonth as computeClose } from '../core/rollover';
import { budgetId, type Budget } from '../core/budget';
import { extractTags, tagIdOf, withTags } from '../core/tags';
import { entryAmount, entryLedgerId, foldMonthStatus, makeEntry, validateEntry } from '../core/entries';
import { makeSession, MAX_SESSIONS_PER_ITEM, paysNextMonth, remapSessions, removeLatestSession, sessionsDoneMap, unpaidSessions } from '../core/sessions';
import { matchesTag } from '../core/planView';
import type { LedgerEntry, PlanGroup, PlanItem, QuickExpense, Section, Tag, WalletTag } from '../core/types';
import { track } from './usage';
import { allocDoneFor, horizonOccurrences, effectiveItems, monthOccurrences, summaryOf, todayView } from './derive';
import { emptyState, migrate, NewerSchemaError, type AppState, type Settings, type SplitSnapshot } from './migrate';
import { loadRaw, saveRaw } from './storage';

export type { AppState, Settings, SplitSnapshot } from './migrate';
export { migrate } from './migrate';

// ───────────── Store bất biến + undo ─────────────

type Listener = () => void;
let state: AppState = emptyState();
let loaded = false;
const listeners = new Set<Listener>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

interface UndoEntry {
  token: number;
  label: string;
  prev: AppState;
}
const undoStack: UndoEntry[] = [];
let tokenSeq = 0;

export interface CommitEvent {
  token: number;
  label: string;
}
const commitListeners = new Set<(e: CommitEvent) => void>();
/** Báo mỗi khi người dùng làm thay đổi dữ liệu (không gồm dữ liệu kéo từ máy chủ về). */
const changeListeners = new Set<() => void>();

export function onChange(cb: () => void): () => void {
  changeListeners.add(cb);
  return () => void changeListeners.delete(cb);
}

/** Áp dữ liệu đã gộp từ máy chủ: không tạo bước hoàn tác và xoá các bước cũ (tránh hoàn tác ngược mất dữ liệu máy khác). */
export function applyRemoteState(next: AppState): void {
  if (next === state) return;
  state = next;
  undoStack.length = 0;
  emit();
}

export function getState(): AppState {
  return state;
}

/** Khoá IndexedDB giữ bản dữ liệu không đọc được (vd do bản app mới hơn ghi, app cũ còn trong bộ nhớ đệm). */
export const UNREADABLE_KEY = 'state-unreadable';

function emit() {
  listeners.forEach((l) => l());
  clearTimeout(saveTimer);
  // Dữ liệu do bản app MỚI HƠN ghi: không ghi đè (tải lại trang để cập nhật app là đọc được lại).
  if (loadError instanceof NewerSchemaError) return;
  saveTimer = setTimeout(() => void saveRaw(state), 120);
}

/**
 * Mọi thay đổi dữ liệu đi qua đây. `label` có giá trị → lưu bước hoàn tác và báo cho UI hiện toast.
 */
export function commit(label: string | null, fn: (s: AppState) => AppState): void {
  const prev = state;
  const next = fn(prev);
  if (next === prev) return;
  state = next;
  changeListeners.forEach((l) => l());
  if (label) {
    const token = ++tokenSeq;
    undoStack.push({ token, label, prev });
    if (undoStack.length > 20) undoStack.shift();
    emit();
    commitListeners.forEach((l) => l({ token, label }));
  } else emit();
}

/** Hoàn tác đúng thao tác `token`, chỉ khi đó là thao tác gần nhất (không làm mất thay đổi sau nó). */
export function undo(token: number): boolean {
  const top = undoStack[undoStack.length - 1];
  if (!top || top.token !== token) return false;
  undoStack.pop();
  state = top.prev;
  changeListeners.forEach((l) => l());
  emit();
  return true;
}

export function onCommit(cb: (e: CommitEvent) => void): () => void {
  commitListeners.add(cb);
  return () => void commitListeners.delete(cb);
}

let loadError: Error | null = null;
/** Lỗi khi nạp dữ liệu đã lưu (null = nạp bình thường). Có lỗi thì KHÔNG bật đồng bộ (tránh đẩy dữ liệu rỗng đè máy chủ). */
export const loadFailure = () => loadError;

export async function initStore(): Promise<void> {
  const raw = await loadRaw();
  try {
    state = migrate(raw);
    if (!state.settings.eduSeeded && !state.settings.eduDeleted) {
      // Lần seed đầu: nhãn mặc định từng bị đặt tên "Giáo-dục" → đổi thành "Giáo dục" (cùng id nên không mất dữ liệu); chỉ chạy một lần.
      const renamed = state.tags.map((x) => (x.id === 'tag:giao-duc' && x.name !== 'Giáo dục' ? { ...x, name: 'Giáo dục' } : x));
      state = { ...state, tags: withTags(renamed, ['Giáo dục']).tags, settings: { ...state.settings, eduSeeded: true } };
      void saveRaw(state);
    }
    const rawLedger = (raw as { ledger?: unknown[] } | null)?.ledger;
    // Đổi schema, hoặc migrate vừa chuyển dấu "đã chi" kiểu cũ của học phí thành lần nộp → lưu ngay bản đã chuyển.
    if (raw && ((raw as { schemaVersion?: number }).schemaVersion !== state.schemaVersion || (Array.isArray(rawLedger) && rawLedger.length !== state.ledger.length))) void saveRaw(state);
  } catch (e) {
    // Không đọc được: giữ nguyên bản gốc ở khoá riêng TRƯỚC khi lần lưu tiếp theo ghi đè dữ liệu trống lên.
    loadError = e instanceof Error ? e : new Error(String(e));
    await saveRaw(raw, UNREADABLE_KEY);
    state = emptyState();
  }
  loaded = true;
  listeners.forEach((l) => l());
}

export function useAppState(): AppState {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((x) => x + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return state;
}

export const isLoaded = () => loaded;

/** Hôm nay theo giờ VN; ghi đè bằng ?today=YYYY-MM-DD để thử. */
export function today(): ISODate {
  const q = new URLSearchParams(location.search).get('today');
  return q && isValidISO(q) ? q : todayVN();
}

// ───────────── Bút toán ─────────────

function addEntry(s: AppState, e: LedgerEntry): AppState {
  return {
    ...s,
    ledger: [...s.ledger, e],
    balance: s.balance + balanceEffect(e),
  };
}

function removeEntries(s: AppState, pred: (e: LedgerEntry) => boolean): AppState {
  let balance = s.balance;
  const ledger = s.ledger.filter((e) => {
    if (!pred(e)) return true;
    balance -= balanceEffect(e);
    return false;
  });
  return ledger.length === s.ledger.length ? s : { ...s, ledger, balance };
}

// ───────────── Kế hoạch ─────────────

function patchMonth(s: AppState, m: MonthId, fn: (items: PlanItem[]) => PlanItem[]): AppState {
  const cur = s.months[m] ?? { id: m, items: [] };
  return { ...s, months: { ...s.months, [m]: { ...cur, groups: groupsOrDefault(cur.groups), items: normalizeRemainder(fn(cur.items)) } } };
}

function patchGroups(s: AppState, m: MonthId, fn: (groups: PlanGroup[]) => PlanGroup[], fnItems: (items: PlanItem[]) => PlanItem[] = (x) => x): AppState {
  const cur = s.months[m] ?? { id: m, items: [] };
  return { ...s, months: { ...s.months, [m]: { ...cur, groups: fn(groupsOrDefault(cur.groups)), items: fnItems(cur.items) } } };
}

/** Thư mục của tháng (mặc định nếu tháng chưa có). */
export function monthGroups(s: AppState, m: MonthId): PlanGroup[] {
  return groupsOrDefault(s.months[m]?.groups);
}

export function addGroup(m: MonthId, section: 'income' | 'expense', name: string) {
  const g: PlanGroup = { id: newId(), section, name: name.trim() };
  commit(`Đã thêm thư mục "${g.name}".`, (st) => patchGroups(st, m, (gs) => [...gs, g]));
}

export function renameGroup(m: MonthId, id: string, name: string) {
  commit('Đã đổi tên thư mục.', (st) => patchGroups(st, m, (gs) => gs.map((g) => (g.id === id ? { ...g, name: name.trim() } : g))));
}

/** Xoá thư mục cùng các khoản bên trong. */
export function deleteGroup(m: MonthId, id: string) {
  const before = monthGroups(state, m);
  const g = before.find((x) => x.id === id);
  if (!g) return;
  const gone = new Set((state.months[m]?.items ?? []).filter((i) => groupIdOf(i, before) === id).map((i) => i.id));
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

const parseOpts = () => ({ bareUnit: state.settings.bareUnit, aliases: state.settings.aliases });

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
  if ((state.months[m]?.items ?? []).some((i) => i.isRemainder)) item = { ...item, isRemainder: false };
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
    label: applyAlias(label, state.settings.aliases),
    unitAmount: r.unitAmount,
    quantity: r.quantity,
    amount: r.amount,
  });
  if ((state.months[m]?.items ?? []).some((i) => i.isRemainder)) item = { ...item, isRemainder: false };
  if (groupId) {
    item = { ...item, groupId };
    if (groupId === GROUP_EXPENSE_EXTRA) item = { ...item, priority: 2, dateRule: { kind: 'none' }, dateIsGuess: false };
    item = autoSession(item);
  } else if (section !== 'allocation') item = toGrouped(item);
  commit(`Đã thêm "${item.label}".`, (st) => patchMonth(st, m, (items) => [...items, item]));
  return { ok: true };
}

/** Đọc ô số tiền: kết quả đồng (số nguyên) hoặc thông báo lỗi. */
export function parseAmount(
  text: string,
): { ok: true; amount: number; unitAmount: number; quantity: number; isProduct: boolean } | { ok: false; message: string } {
  if (!text.trim()) return { ok: false, message: 'Nhập số tiền, vd 45 hoặc 130x4' };
  try {
    const r = evalExpr(text.trim(), state.settings.bareUnit);
    if (r.amount < 0) return { ok: false, message: 'Số tiền không được âm' };
    return { ok: true, ...r };
  } catch {
    return { ok: false, message: 'Không hiểu số tiền, vd 45, 35k, 1tr6, 130x4' };
  }
}

export function importNote(m: MonthId, text: string) {
  const r = parseNote(text, parseOpts());
  const items = r.items.map((n) => toGrouped(makePlanItem(n)));
  commit(`Đã thêm ${items.length} dòng vào kế hoạch.`, (st) => patchMonth(st, m, (old) => [...old, ...items]));
  return r;
}

export function updateItem(m: MonthId, id: string, patch: Partial<PlanItem>, opts: { parse?: boolean } = {}): string | null {
  let p2: Partial<PlanItem> = { ...patch };
  if (patch.sourceText !== undefined && opts.parse !== false) {
    const p = parseLine(patch.sourceText, parseOpts());
    if (!p.ok) return p.message;
    p2 = { ...p2, label: p.label, unitAmount: p.unitAmount, quantity: p.quantity, amount: p.amount };
  }
  const raw = state.months[m]?.items.find((i) => i.id === id);
  if (raw && p2.section !== undefined && p2.section !== raw.section) {
    const blocked = sectionChangeBlocked(state, m, id);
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

/**
 * Sau khi xoá khoản: bỏ buổi ghi (sổ buổi) và buổi con của các khoản đó ở những tháng mà kế hoạch (riêng hoặc mượn) KHÔNG còn
 * khoản ấy; buổi con đã nhận thì trả lại tiền (gỡ bút toán tiền vào tương ứng).
 * Tháng mượn kế hoạch của tháng vừa xoá (cùng id) cũng mất khoản nên buổi ở đó bỏ theo; tháng khác còn giữ khoản cùng id
 * (vd kế hoạch chép giữ id, dữ liệu chuyển đổi) thì buổi và tiền ở tháng đó giữ nguyên.
 */
function dropRecordsOf(s: AppState, itemIds: ReadonlySet<string>): AppState {
  const has = new Map<string, Set<string>>();
  const gone = (x: { itemId: string; monthId: MonthId }) => {
    if (!itemIds.has(x.itemId)) return false;
    let ids = has.get(x.monthId);
    if (!ids) has.set(x.monthId, (ids = new Set(effectiveItems(s, x.monthId).map((i) => i.id))));
    return !ids.has(x.itemId);
  };
  const sessions = s.sessions.some(gone) ? s.sessions.filter((l) => !gone(l)) : s.sessions;
  const dropped = s.entries.filter(gone);
  let next: AppState = sessions === s.sessions ? s : { ...s, sessions };
  if (!dropped.length) return next;
  const ids = new Set(dropped.map((e) => e.id));
  next = { ...next, entries: s.entries.filter((e) => !ids.has(e.id)) };
  const ledgerIds = new Set(dropped.filter((e) => e.received).map((e) => entryLedgerId(e.id)));
  return ledgerIds.size ? removeEntries(next, (e) => ledgerIds.has(e.id)) : next;
}

/** Ngày ghi cho một buổi trong tháng m: hôm nay nếu cùng tháng, không thì mùng 1 của tháng đó. */
function sessionDate(m: MonthId, t: ISODate): ISODate {
  return monthOf(t) === m ? t : `${m}-01`;
}

/** Ghi thêm `count` buổi cho khoản theo buổi: tiền của khoản tự tăng theo. */
export function addSession(itemId: string, label: string, m: MonthId, t: ISODate, count = 1): boolean {
  const done = sessionsDoneMap(state.sessions, m)[itemId] ?? 0;
  if (done + count > MAX_SESSIONS_PER_ITEM) return false;
  const log = makeSession(newId(), itemId, m, sessionDate(m, t), count);
  commit(`Đã ghi ${count} buổi ${label}.`, (st) => ({ ...st, sessions: [...st.sessions, log] }));
  return true;
}

/** Bỏ 1 buổi gần nhất của khoản trong tháng. */
export function removeSession(itemId: string, label: string, m: MonthId): boolean {
  const it = findItem(m, itemId);
  if (it && paysNextMonth(it)) {
    // Học trước, trả sau: bỏ buổi CHƯA NỘP gần nhất (buổi đã nộp thì giữ nguyên trong lịch sử).
    const last = unpaidSessions(state.sessions, state.ledger, itemId).pop();
    if (!last) return false;
    commit(`Đã bỏ 1 buổi ${label}.`, (st) => ({
      ...st,
      sessions: last.count > 1 ? st.sessions.map((l) => (l.id === last.id ? { ...l, count: l.count - 1 } : l)) : st.sessions.filter((l) => l.id !== last.id),
    }));
    return true;
  }
  if (!(sessionsDoneMap(state.sessions, m)[itemId] > 0)) return false;
  commit(`Đã bỏ 1 buổi ${label}.`, (st) => ({ ...st, sessions: removeLatestSession(st.sessions, itemId, m) }));
  return true;
}

export function copyFromMonth(from: MonthId, to: MonthId) {
  const src = state.months[from]?.items ?? [];
  // Tháng `to` đang MƯỢN đúng kế hoạch của `from` (chưa có kế hoạch riêng): giữ nguyên id khoản. Mọi thứ đã ghi trong tháng
  // `to` theo id cũ — dấu đã nhận/đã trả (`<tháng>:<khoản>:<k>`), dời ngày, bảng chia, chi nhanh gắn ngân sách — vẫn khớp;
  // đổi id thì các khoản đã nhận hiện lại "chờ" và tích lần nữa là cộng tiền hai lần. Hai máy cùng chép cũng không nhân đôi kế hoạch.
  const borrowing =
    !state.months[to]?.items.length &&
    Object.keys(state.months)
      .filter((k) => k < to && state.months[k].items.length)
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

// ───────────── Đánh dấu đã trả / đã nhận + chia tiền ─────────────

function buildSplit(s: AppState, occ: Occurrence, received: number, balanceBefore: number, t: ISODate, extraEntryId?: string): AppState {
  const r = splitInflow({
    inflow: occ,
    received,
    balanceBefore,
    floor: s.settings.floor,
    today: t,
    occurrences: horizonOccurrences(s, t),
    status: s.status,
    items: effectiveItems(s, occ.monthId),
    summary: summaryOf(s, occ.monthId),
    allocDone: allocDoneFor(s, occ.monthId, occ.id),
  });
  const snap: SplitSnapshot = {
    inflowOccId: occ.id,
    monthId: occ.monthId,
    label: occ.label,
    received,
    rows: r.rows,
    done: [],
    waiting: waitingText(r),
    windowEnd: r.windowEnd,
    createdAt: t,
    extraEntryId,
  };
  return { ...s, splits: { ...s.splits, [occ.id]: snap } };
}

function dropSplit(s: AppState, occId: string): AppState {
  if (!s.splits[occId]) return s;
  const splits = { ...s.splits };
  const extra = splits[occId].extraEntryId;
  delete splits[occId];
  const prefix = `split:${occId}:`;
  return removeEntries({ ...s, splits }, (e) => e.id.startsWith(prefix) || e.id === extra);
}

/** Khoản chi Auto-pay có ngày rõ ràng và đã đến hạn tại `t`. */
function isAutoDue(it: PlanItem | undefined, expected: ISODate, t: ISODate): boolean {
  return !!it && it.section === 'expense' && !!it.autopay && !it.dateIsGuess && it.dateRule.kind !== 'none' && expected <= t;
}

/** Đánh dấu / bỏ đánh dấu. Trả về true nếu vừa nhận một khoản thu (UI mở bảng chia). */
export function toggleOccurrence(occ: Occurrence, t: ISODate): boolean {
  const cur = state.status[occ.id];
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

/** Lần phát sinh "ảo" cho tiền về ngoài kế hoạch (id `extra:<entryId>`), dùng để tạo bảng chia. */
function extraOccurrence(entryId: string, label: string, amount: number, t: ISODate): Occurrence {
  return {
    id: `extra:${entryId}`,
    itemId: '',
    monthId: monthOf(t),
    label,
    section: 'income',
    expected: t,
    latest: t,
    amount,
    amountMax: amount,
    priority: 0,
    autopay: false,
    currency: 'VND',
    index: 0,
    count: 1,
  };
}

/** Bỏ khoản tiền về ngoài kế hoạch (xoá bút toán, bảng chia và các lần chuyển của nó). */
export function unreceiveExtra(occId: string) {
  const sp = state.splits[occId];
  if (!sp?.extraEntryId) return;
  commit(`Đã bỏ ${sp.label}.`, (st) => dropSplit(st, occId));
}

// ───────────── Buổi con của khoản thu ─────────────

type EntryResult = { ok: true } | { ok: false; field: 'date' | 'amount'; message: string };

/** Ngày mặc định cho một buổi mới trong tháng m: hôm nay nếu cùng tháng, không thì mùng 1. */
function entryDate(m: MonthId, t: ISODate): ISODate {
  return monthOf(t) === m ? t : `${m}-01`;
}

function findItem(m: MonthId, id: string): PlanItem | undefined {
  return effectiveItemsOf(m).find((i) => i.id === id);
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
    return foldMonthStatus({ ...withMoney, status });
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
  const cur = state.entries.find((x) => x.id === id);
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
    if (!effectiveItems(state, monthId).some((i) => i.id === cur.itemId && i.section === 'income')) {
      return { ok: false, field: 'date', message: `Khoản này không có trong kế hoạch tháng ${mm}. Chọn ngày trong tháng ${Number(cur.monthId.slice(5))}.` };
    }
    if (hasMonthStatusDone(state, monthId, cur.itemId)) {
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
  const cur = state.entries.find((x) => x.id === id);
  if (!cur) return false;
  commit('Đã xoá buổi.', (st) => {
    const next = { ...st, entries: st.entries.filter((x) => x.id !== id) };
    return cur.received ? removeEntries(next, (e) => e.id === entryLedgerId(id)) : next;
  });
  return true;
}

/** Tích / bỏ tích "đã nhận" của một buổi con: tích thì cộng tiền vào số dư (bút toán `ent:<id>`), bỏ tích thì trả lại. */
export function toggleEntryReceived(id: string, t: ISODate): boolean {
  const cur = state.entries.find((x) => x.id === id);
  if (!cur) return false;
  const lid = entryLedgerId(id);
  if (cur.received) {
    commit(`Đã bỏ nhận buổi ${labelOfEntry(state, cur)}.`, (st) =>
      removeEntries({ ...st, entries: st.entries.map((x) => (x.id === id ? (({ receivedAt: _r, ...r }) => ({ ...r, received: false }))(x) : x)) }, (e) => e.id === lid),
    );
    return true;
  }
  commit(`Đã nhận ${labelOfEntry(state, cur)}.`, (st) => {
    const next = { ...st, entries: st.entries.map((x) => (x.id === id ? { ...x, received: true, receivedAt: t } : x)) };
    if (st.ledger.some((e) => e.id === lid)) return next; // đã có bút toán (đồng bộ lặp): không cộng lần hai
    return addEntry(next, { kind: 'income', id: lid, date: t, monthId: monthOf(t), amount: cur.amount, label: labelOfEntry(st, cur) });
  });
  return true;
}

/**
 * Tích / bỏ tích "đã nhận" cho một khoản thu KHÔNG có buổi con trong tháng m. Dùng cùng id lần phát sinh
 * (`<tháng>:<khoản>:0`) với danh sách Sắp tới/Lịch nên hai nơi luôn khớp. Không mở bảng chia tiền.
 */
export function toggleItemReceived(itemId: string, m: MonthId, t: ISODate): boolean {
  const it = findItem(m, itemId);
  if (!it || (it.section !== 'income' && it.section !== 'expense') || it.entryCount) return false;
  const sign = it.section === 'income' ? 1 : -1;
  const noun = it.section === 'income' ? 'nhận' : 'chi';
  const occId = `${m}:${itemId}:0`;
  // Khoản về nhiều lần trong tháng (hằng tuần): "nhận cả tháng" = mọi lần phát sinh của tháng, mỗi lần đúng số tiền của nó.
  // Chỉ tích lần đầu với cả số tiền tháng thì các lần sau vẫn "chờ" ở Sắp tới/dự phóng, tích tiếp ở đó là cộng tiền hai lần.
  // Khoản không có ngày (không sinh lần phát sinh) dùng id lần đầu `<tháng>:<khoản>:0` với cả số tiền.
  const occs = monthOccurrences(state, m).filter((o) => o.itemId === itemId);
  const parts: { id: string; amount: number; expected?: ISODate }[] = occs.length
    ? occs.map((o) => ({ id: o.id, amount: o.amount, expected: o.expected }))
    : [{ id: occId, amount: it.amount }];
  if (state.status[occId]?.state === 'done') {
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
  const cur = state.status[occ.id];
  if (!cur || occ.section !== 'income' || state.splits[occ.id]?.done.length) return;
  const old = cur.amount ?? occ.amount;
  commit('Đã sửa số tiền nhận.', (st) => {
    const balanceBefore = st.balance - old;
    const next = { ...st, status: { ...st.status, [occ.id]: { ...cur, amount } }, balance: balanceBefore + amount };
    return buildSplit(next, occ, amount, balanceBefore, t);
  });
}

/** Đánh dấu đã chuyển một dòng trong bảng chia. Chứng khoán = chuyển ra khỏi ví chi tiêu. */
export function toggleSplitRow(occId: string, key: string, t: ISODate) {
  const sp = state.splits[occId];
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
  budgetItemId?: string,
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
    const e = makeQuickExpense({ id: newId(), date: t, amount: p.amount, label: p.label, sourceText: clean, budgetItemId, wallet, tags: ids, groupId });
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
  if (!isEditableEntry(state, id)) return { ok: false, field: 'amount', message: 'Dòng này không sửa trực tiếp được' };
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
  const e = state.ledger.find((x) => x.id === id);
  // Bút toán tiền vào của buổi con do buổi quản lý (bỏ tích / xoá buổi); xoá riêng thì buổi vẫn "đã nhận" mà tiền mất,
  // rồi lần đồng bộ sau tự thêm lại → số dư nhảy.
  if (!e || id.startsWith('ent:')) return;
  commit('Đã xoá khoản chi.', (st) => removeEntries(st, (x) => x.id === id));
}

/** Đặt số dư thật. Lần đầu = số dư mở đầu; sau đó tạo bút toán điều chỉnh minh bạch. */
export function reconcile(actual: number, t: ISODate) {
  if (!state.balanceSetAt) {
    commit('Đã lưu số dư.', (st) => ({ ...st, balance: actual, balanceSetAt: t }));
    return;
  }
  const adj = reconcileBalance(actual, state.balance, t, newId());
  if (!adj) return;
  commit('Đã đối soát số dư.', (st) => ({ ...addEntry(st, adj), balanceSetAt: t }));
}

export function applyDeficitFix(fix: DeficitFix, t: ISODate) {
  if (fix.kind === 'cut') {
    commit(`Đã bớt ${fix.label}.`, (st) =>
      addEntry(st, { kind: 'release', id: newId(), date: t, monthId: monthOf(t), budgetItemId: fix.itemId, amount: fix.amount }),
    );
  } else {
    commit(`Đã dời ${fix.label}.`, (st) => ({ ...st, overrides: { ...st.overrides, [fix.occId]: fix.to } }));
  }
}

export function clearOverride(occId: string) {
  commit('Đã trả lại ngày cũ.', (st) => {
    const overrides = { ...st.overrides };
    delete overrides[occId];
    return { ...st, overrides };
  });
}

export function monthClose(m: MonthId, t: ISODate) {
  const s = state;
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
    maxTransferable: Math.max(0, safeAfterForecast(v.days, s.balance, s.settings.floor, v.held).safe),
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

export function updateSettings(patch: Partial<Settings>) {
  commit(null, (st) => ({ ...st, settings: { ...st.settings, ...patch } }));
}

export function replaceState(next: AppState) {
  loadError = null; // người dùng chủ động khôi phục → lưu bình thường lại
  commit('Đã khôi phục dữ liệu.', () => next);
}

export { newId };

const effectiveItemsOf = (m: MonthId): PlanItem[] => effectiveItems(state, m);

// ───────────── Nhãn, phân tích tháng, tự trừ khoản đến hạn ─────────────

const EDU_TAG = 'tag:giao-duc';

/**
 * Đổi tên nhãn → id, có xử lý id mồ côi (id đang gắn nhưng đã bị xoá khỏi danh sách chung): tên khớp id mồ côi thì giữ
 * nguyên id, không tạo lại nhãn; id mồ côi không còn trong danh sách tên thì bị gỡ.
 */
function resolveTags(list: readonly Tag[], current: readonly string[] | undefined, names: readonly string[]): { tags: Tag[]; ids: string[] } {
  const orphans = new Set((current ?? []).filter((x) => !list.some((t) => t.id === x)));
  let tags: Tag[] = [...list];
  const ids: string[] = [];
  for (const n of names) {
    const oid = tagIdOf(n);
    if (orphans.has(oid)) {
      if (!ids.includes(oid)) ids.push(oid);
      continue;
    }
    const w = withTags(tags, [n]);
    tags = w.tags;
    for (const id of w.ids) if (!ids.includes(id)) ids.push(id);
  }
  return { tags, ids };
}

/** Gắn danh sách nhãn (theo tên) cho một khoản kế hoạch; nhãn mới được thêm vào danh sách chung. */
export function setItemTags(m: MonthId, itemId: string, names: readonly string[]) {
  const md0 = state.months[m];
  const cur = md0?.items.find((i) => i.id === itemId);
  if (!md0 || !cur) return;
  const ids0 = withTags([], names).ids;
  // Chỉ khi nhãn Giáo dục MỚI được thêm thì khoản chuyển sang chế độ theo buổi.
  const addsEdu = ids0.includes(EDU_TAG) && !cur.tags?.includes(EDU_TAG);
  const convert = addsEdu && ((cur.section === 'expense' && !cur.bySession) || (cur.section === 'income' && !cur.tracksEntries));
  commit(convert ? 'Đã gắn nhãn Giáo dục.' : null, (st) => {
    const md = st.months[m];
    const it = md?.items.find((i) => i.id === itemId);
    if (!md || !it) return st;
    const { tags, ids } = resolveTags(st.tags, it.tags, names);
    const sameTags = (it.tags ?? []).length === ids.length && ids.every((x, k) => it.tags![k] === x);
    const doConvert = convert && ids.includes(EDU_TAG);
    if (sameTags && !doConvert && tags.length === st.tags.length) return st;
    const items = md.items.map((i) => {
      if (i.id !== itemId) return i;
      const next = { ...i, tags: ids.length ? ids : undefined };
      if (!doConvert) return next;
      if (i.section === 'expense' && !i.bySession) return { ...next, bySession: true, quantity: 0, amount: 0, payNextMonth: true };
      if (i.section === 'income' && !i.tracksEntries) return { ...next, tracksEntries: true };
      return next;
    });
    const settings = ids.includes(EDU_TAG) && st.settings.eduDeleted ? { ...st.settings, eduDeleted: false } : st.settings;
    return { ...st, tags, settings, months: { ...st.months, [m]: { ...md, items } } };
  });
}

/** Đổi nhãn của một chi nhanh (chỉ bút toán chi); không đổi số dư. */
export function setQuickTags(entryId: string, names: readonly string[]): void {
  commit('Đã đổi nhãn.', (st) => {
    const idx = st.ledger.findIndex((e) => e.id === entryId && e.kind === 'expense');
    if (idx < 0) return st;
    const e = st.ledger[idx] as QuickExpense;
    const { tags, ids } = resolveTags(st.tags, e.tags, names);
    const same = (e.tags ?? []).length === ids.length && ids.every((x, k) => e.tags![k] === x);
    if (same && tags.length === st.tags.length) return st;
    const { tags: _old, ...rest } = e;
    const upd: QuickExpense = ids.length ? { ...rest, tags: ids } : rest;
    const ledger = st.ledger.slice();
    ledger[idx] = upd;
    const settings = ids.includes(EDU_TAG) && st.settings.eduDeleted ? { ...st.settings, eduDeleted: false } : st.settings;
    return { ...st, tags, ledger, settings };
  });
}

/** Tạo nhãn mới (không có tác dụng nếu đã tồn tại). Trả về id hoặc null nếu tên rỗng. */
export function addTag(name: string): string | null {
  const { ids } = withTags([], [name]);
  if (!ids.length) return null;
  const id = ids[0];
  if (state.tags.some((t) => t.id === id)) return id;
  commit('Đã tạo nhãn.', (st) => {
    const settings = id === EDU_TAG && st.settings.eduDeleted ? { ...st.settings, eduDeleted: false } : st.settings;
    return { ...st, tags: withTags(st.tags, [name]).tags, settings };
  });
  return id;
}

/** Xoá một nhãn khỏi danh sách và khỏi mọi khoản đã gắn. */
export function deleteTag(id: string) {
  commit('Đã xoá nhãn.', (st) => {
    const strip = <T extends { tags?: readonly string[] }>(x: T): T => {
      if (!x.tags?.includes(id)) return x;
      const rest = x.tags.filter((t) => t !== id);
      const { tags: _t, ...others } = x;
      return (rest.length ? { ...others, tags: rest } : others) as T;
    };
    const months = Object.fromEntries(Object.entries(st.months).map(([k, md]) => [k, { ...md, items: md.items.map(strip) }]));
    const settings = id === EDU_TAG ? { ...st.settings, eduDeleted: true } : st.settings;
    return { ...st, tags: st.tags.filter((t) => t.id !== id), settings, months, ledger: st.ledger.map((e) => (e.kind === 'expense' ? strip(e) : e)) };
  });
}

export function saveAnalysis(m: MonthId, text: string) {
  const clean = text.trim().slice(0, 20000);
  if (!clean) return;
  commit('Đã lưu phân tích.', (st) => ({
    ...st,
    analyses: [...st.analyses.filter((a) => a.monthId !== m), { id: m, monthId: m, text: clean, at: new Date().toISOString() }],
  }));
}

export function deleteAnalysis(m: MonthId) {
  commit('Đã xoá phân tích.', (st) => ({ ...st, analyses: st.analyses.filter((a) => a.monthId !== m) }));
}

/**
 * Khoản chi tự trừ (Thẻ tự trừ) có ngày rõ ràng — ngày đã xác nhận, không phải ngày ví dụ: đến ngày đó thì tự trừ tiền
 * và tính vào Chi. Cùng id lần phát sinh + ngày dự kiến nên hai máy ra cùng kết quả khi đồng bộ.
 * Chỉ xét tháng của `t`, bỏ qua tháng đã chốt và lần đã có dấu (kể cả "bỏ qua" do người dùng bỏ tích).
 */
export function autoSettleDue(t: ISODate): number {
  const m = monthOf(t);
  if (state.closedMonths[m]) return 0;
  const items = new Map(effectiveItemsOf(m).map((i) => [i.id, i]));
  const due: Occurrence[] = [];
  for (const o of monthOccurrences(state, m)) {
    const it = items.get(o.itemId);
    if (o.section !== 'expense' || !it?.autopay || it.dateIsGuess || it.dateRule.kind === 'none') continue;
    if (o.expected <= t && !state.status[o.id]) due.push(o);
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

// ───────────── Ngân sách theo nhãn ─────────────

/** Đặt (hoặc sửa) hạn mức cho nhãn trong tháng m. Chỉ ghi bản của tháng m; tháng trước giữ nguyên. */
export function setBudget(m: MonthId, tagId: string, limit: number, isRecurring = true): string | null {
  if (!Number.isSafeInteger(limit) || limit <= 0) return 'Hạn mức phải lớn hơn 0';
  if (!state.tags.some((t) => t.id === tagId)) return 'Nhãn không còn tồn tại';
  const b: Budget = { id: budgetId(m, tagId), tagId, month: m, limit, isRecurring };
  commit('Đã lưu ngân sách.', (st) => ({ ...st, budgets: [...st.budgets.filter((x) => x.id !== b.id), b] }));
  return null;
}

/** Xoá ngân sách của nhãn từ tháng m: ghi mốc "đã xoá" để dừng kế thừa. Không đụng nhãn hay giao dịch. */
export function deleteBudget(m: MonthId, tagId: string) {
  const b: Budget = { id: budgetId(m, tagId), tagId, month: m, limit: 0, isRecurring: false, removed: true };
  commit('Đã xoá ngân sách.', (st) => ({ ...st, budgets: [...st.budgets.filter((x) => x.id !== b.id), b] }));
}

/**
 * Nộp học phí của khoản theo buổi "nộp sau": ghi một khoản chi (ngày t) gồm mọi buổi chưa nộp → số buổi về 0.
 * Khoản chi này nằm trong lịch sử nộp của khoản, Sổ thu chi, Chi đã trả và Ngân sách (theo nhãn của khoản).
 */
export function payTuition(itemId: string, m: MonthId, t: ISODate, upTo?: number, note?: string): { ok: true; amount: number; count: number } | { ok: false; message: string } {
  const it = findItem(m, itemId);
  if (!it || !paysNextMonth(it)) return { ok: false, message: 'Không tìm thấy khoản học phí' };
  // Nộp các buổi cũ trước; `upTo` = số buổi muốn nộp lần này (mặc định tất cả).
  const all = [...unpaidSessions(state.sessions, state.ledger, itemId)].sort((a, b) => a.date.localeCompare(b.date));
  const logs: typeof all = [];
  let count = 0;
  for (const l of all) {
    if (upTo !== undefined && count + l.count > upTo) break;
    logs.push(l);
    count += l.count;
  }
  const amount = it.unitAmount * count;
  if (count <= 0 || amount <= 0) return { ok: false, message: 'Chưa có buổi nào cần nộp' };
  const groups = monthGroups(state, m);
  const tags = [...(it.tags ?? [])];
  if (!tags.includes(EDU_TAG) && state.tags.some((x) => x.id === EDU_TAG) && matchesTag(it, groups, 'edu')) tags.push(EDU_TAG);
  const e: QuickExpense = {
    kind: 'expense',
    id: newId(),
    date: t,
    monthId: monthOf(t),
    amount,
    label: `Học phí ${it.label} (${count} buổi)`,
    sourceText: `Học phí ${it.label}`,
    ...(tags.length ? { tags } : {}),
    ...(it.groupId ? { groupId: it.groupId } : {}),
    paysItemId: itemId,
    sessionIds: logs.map((l) => l.id),
    ...(note?.trim() ? { note: note.trim().slice(0, 200) } : {}),
  };
  commit(`Đã nộp học phí ${it.label}: ${count} buổi.`, (st) => addEntry(st, e));
  return { ok: true, amount, count };
}

/** Sửa ghi chú của một lần nộp học phí (rỗng = xoá ghi chú). */
export function setPaymentNote(id: string, note: string) {
  const text = note.trim().slice(0, 200);
  commit('Đã lưu ghi chú lần nộp.', (st) => ({
    ...st,
    ledger: st.ledger.map((e) => {
      if (e.id !== id || e.kind !== 'expense' || !e.paysItemId) return e;
      const { note: _old, ...rest } = e;
      return text ? { ...rest, note: text } : rest;
    }),
  }));
}

/** Các lần nộp học phí của một khoản, mới nhất trước. */
export function tuitionPayments(s: AppState, itemId: string): QuickExpense[] {
  return s.ledger.filter((e): e is QuickExpense => e.kind === 'expense' && e.paysItemId === itemId).sort((a, b) => b.date.localeCompare(a.date));
}
