import { useEffect, useState } from 'preact/hooks';
import { receivedAmountOf, splitInflow, waitingText, type Occurrence } from '../core/cashflow';
import { isValidISO, monthOf, todayVN, type ISODate, type MonthId } from '../core/dates';
import type { DeficitFix } from '../core/deficit';
import { balanceEffect, makeQuickExpense, reconcileBalance } from '../core/ledger';
import { evalExpr } from '../core/parser/expr';
import { applyAlias, parseLine } from '../core/parser/line';
import { parseNote } from '../core/parser/note';
import { autoSession, composeSource, copyPlan, GROUP_EXPENSE_EXTRA, groupIdOf, groupsOrDefault, makePlanItem, newId, normalizeRemainder, toGrouped } from '../core/plan';
import { closeMonth as computeClose } from '../core/rollover';
import { makeSession, MAX_SESSIONS_PER_ITEM, remapSessions, removeLatestSession, sessionsDoneMap } from '../core/sessions';
import type { LedgerEntry, PlanGroup, PlanItem, Section, WalletTag } from '../core/types';
import { allocDoneFor, horizonOccurrences, effectiveItems, monthOccurrences, summaryOf, todayView } from './derive';
import { emptyState, migrate, type AppState, type Settings, type SplitSnapshot } from './migrate';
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

function emit() {
  listeners.forEach((l) => l());
  clearTimeout(saveTimer);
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

export async function initStore(): Promise<void> {
  const raw = await loadRaw();
  try {
    state = migrate(raw);
    if (raw && (raw as { schemaVersion?: number }).schemaVersion !== state.schemaVersion) void saveRaw(state);
  } catch {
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
    bufferSaved: e.kind === 'transfer' && e.target === 'buffer' ? s.bufferSaved + e.amount : s.bufferSaved,
  };
}

function removeEntries(s: AppState, pred: (e: LedgerEntry) => boolean): AppState {
  let balance = s.balance;
  let bufferSaved = s.bufferSaved;
  const ledger = s.ledger.filter((e) => {
    if (!pred(e)) return true;
    balance -= balanceEffect(e);
    if (e.kind === 'transfer' && e.target === 'buffer') bufferSaved -= e.amount;
    return false;
  });
  return ledger.length === s.ledger.length ? s : { ...s, ledger, balance, bufferSaved };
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
    return gone.size ? { ...next, sessions: st.sessions.filter((l) => !gone.has(l.itemId)) } : next;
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

/** Đổi nhanh số lần nhận/chi (giữ số tiền mỗi lần). */
export function setQuantity(m: MonthId, it: PlanItem, quantity: number) {
  const q = Math.max(1, Math.min(99, Math.round(quantity)));
  if (q === it.quantity) return;
  const unit = it.quantity > 0 && Number.isInteger(it.quantity) ? it.unitAmount : it.amount;
  updateItem(m, it.id, { quantity: q, unitAmount: unit, amount: unit * q, sourceText: composeSource(it.label, unit, q) }, { parse: false });
}

export function deleteItem(m: MonthId, it: PlanItem) {
  commit(`Đã xoá dòng "${it.sourceText}".`, (st) => ({
    ...patchMonth(st, m, (items) => items.filter((i) => i.id !== it.id)),
    // Mọi tháng: tháng chưa có kế hoạch riêng mượn khoản này (cùng id) nên buổi ghi ở đó cũng thuộc về nó.
    sessions: st.sessions.filter((l) => l.itemId !== it.id),
  }));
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
  if (!(sessionsDoneMap(state.sessions, m)[itemId] > 0)) return false;
  commit(`Đã bỏ 1 buổi ${label}.`, (st) => ({ ...st, sessions: removeLatestSession(st.sessions, itemId, m) }));
  return true;
}

export function copyFromMonth(from: MonthId, to: MonthId) {
  const src = state.months[from]?.items ?? [];
  const items = copyPlan(src);
  // Tháng `to` chưa có kế hoạch riêng thì đang mượn kế hoạch tháng trước: buổi đã ghi (Hôm nay → +1)
  // mang id khoản cũ → chuyển sang id khoản mới, không thì số buổi và tiền "biến mất".
  const idMap: Record<string, string> = {};
  src.forEach((it, i) => (idMap[it.id] = items[i].id));
  commit(`Đã chép kế hoạch tháng ${Number(from.slice(5))}.`, (st) => ({
    ...st,
    months: { ...st.months, [to]: { id: to, items, groups: monthGroups(st, from), createdFrom: from } },
    sessions: remapSessions(st.sessions, to, idMap),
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

/** Đánh dấu / bỏ đánh dấu. Trả về true nếu vừa nhận một khoản thu (UI mở bảng chia). */
export function toggleOccurrence(occ: Occurrence, t: ISODate): boolean {
  const cur = state.status[occ.id];
  const sign = occ.section === 'income' ? 1 : -1;
  if (cur) {
    const amt = cur.amount ?? occ.amount;
    commit(`Đã bỏ đánh dấu ${occ.label}.`, (st) => {
      const status = { ...st.status };
      delete status[occ.id];
      return dropSplit({ ...st, status, balance: st.balance - sign * amt }, occ.id);
    });
    return false;
  }
  const verb = occ.section === 'income' ? 'đã nhận' : 'đã trả';
  // Khoản thu theo buổi: nhận theo số buổi đã dạy (nếu có); sửa lại được trong bảng chia.
  const paid = receivedAmountOf(occ);
  commit(`Đã đánh dấu ${occ.label} ${verb}.`, (st) => {
    const next: AppState = {
      ...st,
      status: { ...st.status, [occ.id]: { state: 'done', amount: paid, at: t } },
      balance: st.balance + sign * paid,
    };
    return occ.section === 'income' ? buildSplit(next, occ, paid, st.balance, t) : next;
  });
  return occ.section === 'income';
}

/** Tiền về ngoài kế hoạch: ghi bút toán và tạo bảng chia. Trả về id bảng chia. */
export function receiveExtra(label: string, amount: number, t: ISODate): string {
  const e = { kind: 'income' as const, id: newId(), date: t, monthId: monthOf(t), amount, label };
  const occ: Occurrence = {
    id: `extra:${e.id}`,
    itemId: '',
    monthId: e.monthId,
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
  commit(`Đã ghi tiền về: ${label}.`, (st) => buildSplit(addEntry(st, e), occ, amount, st.balance, t, e.id));
  return occ.id;
}

/** Bỏ khoản tiền về ngoài kế hoạch (xoá bút toán, bảng chia và các lần chuyển của nó). */
export function unreceiveExtra(occId: string) {
  const sp = state.splits[occId];
  if (!sp?.extraEntryId) return;
  commit(`Đã bỏ ${sp.label}.`, (st) => dropSplit(st, occId));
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

/** Đánh dấu đã chuyển một dòng trong bảng chia. Quỹ dự phòng / chứng khoán = chuyển ra khỏi ví chi tiêu. */
export function toggleSplitRow(occId: string, key: string, t: ISODate) {
  const sp = state.splits[occId];
  const row = sp?.rows.find((r) => r.key === key);
  if (!sp || !row || row.kind === 'keep') return;
  const on = !sp.done.includes(key);
  const entryId = `split:${occId}:${key}`;
  commit(on ? `Đã chuyển ${row.label}.` : null, (st) => {
    const done = on ? [...sp.done, key] : sp.done.filter((k) => k !== key);
    let next: AppState = { ...st, splits: { ...st.splits, [occId]: { ...sp, done } } };
    if (row.kind === 'buffer' || row.kind === 'stocks') {
      next = on
        ? addEntry(next, { kind: 'transfer', id: entryId, date: t, monthId: sp.monthId, target: row.kind, amount: row.amount })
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
): { ok: true } | { ok: false; message: string } {
  const p = parseLine(text, parseOpts());
  if (!p.ok) return { ok: false, message: p.message };
  if (p.amount <= 0) return { ok: false, message: 'Số tiền chi phải lớn hơn 0' };
  const e = makeQuickExpense({ id: newId(), date: t, amount: p.amount, label: p.label, sourceText: text.trim(), budgetItemId, wallet });
  commit(`Đã ghi chi ${p.label}.`, (st) => addEntry(st, e));
  return { ok: true };
}

export function deleteEntry(id: string) {
  const e = state.ledger.find((x) => x.id === id);
  if (!e) return;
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
  return computeClose({
    monthId: m,
    occurrences: monthOccurrences(s, m),
    status: s.status,
    ledger: s.ledger,
    summary: summaryOf(s, m),
    bufferSaved: s.bufferSaved,
    bufferPct: s.settings.bufferPct,
    maxTransferable: Math.max(0, v.sts.safe),
  });
}

export function applyMonthClose(m: MonthId, t: ISODate, choice: 'split' | 'carry') {
  const c = monthClose(m, t);
  commit(choice === 'split' ? 'Đã chốt tháng và chia phần dư.' : 'Đã chốt tháng, giữ phần dư.', (st) => {
    let next = st;
    if (choice === 'split') {
      if (c.suggestion.buffer > 0)
        next = addEntry(next, { kind: 'transfer', id: `close:${m}:buffer`, date: t, monthId: m, target: 'buffer', amount: c.suggestion.buffer, note: 'chốt tháng' });
      if (c.suggestion.stocks > 0)
        next = addEntry(next, { kind: 'transfer', id: `close:${m}:stocks`, date: t, monthId: m, target: 'stocks', amount: c.suggestion.stocks, note: 'chốt tháng' });
    }
    return {
      ...next,
      closedMonths: {
        ...next.closedMonths,
        [m]: { at: t, choice, leftover: c.leftover, buffer: choice === 'split' ? c.suggestion.buffer : 0, stocks: choice === 'split' ? c.suggestion.stocks : 0 },
      },
    };
  });
}

export function setBufferSaved(amount: number) {
  commit(null, (st) => ({ ...st, bufferSaved: amount }));
}

export function updateSettings(patch: Partial<Settings>) {
  commit(null, (st) => ({ ...st, settings: { ...st.settings, ...patch } }));
}

export function replaceState(next: AppState) {
  commit('Đã khôi phục dữ liệu.', () => next);
}

export { newId };
