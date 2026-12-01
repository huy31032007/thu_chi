import { useEffect, useState } from 'preact/hooks';
import { splitInflow, waitingText, type Occurrence } from '../core/cashflow';
import { isValidISO, monthOf, todayVN, type ISODate, type MonthId } from '../core/dates';
import type { DeficitFix } from '../core/deficit';
import { balanceEffect, makeQuickExpense, reconcileBalance } from '../core/ledger';
import { evalExpr } from '../core/parser/expr';
import { applyAlias, parseLine } from '../core/parser/line';
import { parseNote } from '../core/parser/note';
import { autoSession, composeSource, copyPlan, GROUP_EXPENSE_EXTRA, groupIdOf, groupsOrDefault, makePlanItem, newId, normalizeRemainder, toGrouped } from '../core/plan';
import { closeMonth as computeClose } from '../core/rollover';
import { entryLedgerId, makeEntry, validateEntry } from '../core/entries';
import { applyPayment, changeRate, makePayment, makeStudent, makeTeachSession, normalizeName, planCollect, revertPayment, validateStudent } from '../core/teaching';
import { makeSession, MAX_SESSIONS_PER_ITEM, remapSessions, removeLatestSession, sessionsDoneMap } from '../core/sessions';
import type { LedgerEntry, PlanGroup, PlanItem, Section, TeachSession, WalletTag } from '../core/types';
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
    if (raw && (raw as { schemaVersion?: number }).schemaVersion !== state.schemaVersion) void saveRaw(state);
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
    return gone.size ? dropEntriesOf({ ...next, sessions: st.sessions.filter((l) => !gone.has(l.itemId)) }, gone) : next;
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
  commit(`Đã xoá dòng "${it.sourceText}".`, (st) =>
    dropEntriesOf(
      {
        ...patchMonth(st, m, (items) => items.filter((i) => i.id !== it.id)),
        // Mọi tháng: tháng chưa có kế hoạch riêng mượn khoản này (cùng id) nên buổi ghi ở đó cũng thuộc về nó.
        sessions: st.sessions.filter((l) => l.itemId !== it.id),
      },
      new Set([it.id]),
    ),
  );
}

/** Xoá mọi buổi con của các khoản; buổi đã nhận thì trả lại tiền (gỡ bút toán tiền vào tương ứng). */
function dropEntriesOf(s: AppState, itemIds: ReadonlySet<string>): AppState {
  const gone = s.entries.filter((e) => itemIds.has(e.itemId));
  if (!gone.length) return s;
  const ledgerIds = new Set(gone.filter((e) => e.received).map((e) => entryLedgerId(e.id)));
  const next = { ...s, entries: s.entries.filter((e) => !itemIds.has(e.itemId)) };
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
  const paid = occ.amount;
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
  const occ = extraOccurrence(e.id, label, amount, t);
  commit(`Đã ghi tiền về: ${label}.`, (st) => buildSplit(addEntry(st, e), occ, amount, st.balance, t, e.id));
  return occ.id;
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
  // Tiền về từ một lần thu tiền dạy: hoàn lại cả lần thu để các buổi trở về "Chưa thu".
  const pay = state.teachPayments.find((p) => p.entryId === sp.extraEntryId);
  if (pay) return void revertTeachPayment(pay.id);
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

/** Thêm một buổi con (chưa nhận) cho khoản thu. Số tiền hiểu như Math Notes ("160", "150k", "1tr2"). */
export function addItemEntry(itemId: string, m: MonthId, t: ISODate, amountText: string, opts: { date?: ISODate; note?: string } = {}): EntryResult {
  const it = findItem(m, itemId);
  if (!it || it.section !== 'income') return { ok: false, field: 'amount', message: 'Không tìm thấy khoản thu' };
  const date = opts.date ?? entryDate(m, t);
  const amt = parseAmount(amountText);
  const err = validateEntry(date, amt.ok ? amt.amount : null);
  if (err || !amt.ok) return { ok: false, field: !isValidISO(date) ? 'date' : 'amount', message: amt.ok ? (err as string) : amt.message };
  const e = makeEntry(newId(), itemId, m, date, amt.amount, opts.note);
  commit(`Đã thêm buổi ${it.label}.`, (st) => ({
    ...st,
    entries: [...st.entries, e],
    // Khoản đã có buổi con thì hiện nút "+ buổi" nhanh ở Hôm nay và chép sang tháng sau.
    months: markTracks(st.months, itemId),
  }));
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
export function updateItemEntry(id: string, patch: { date?: ISODate; amountText?: string; note?: string }): EntryResult {
  const cur = state.entries.find((x) => x.id === id);
  if (!cur) return { ok: false, field: 'amount', message: 'Không tìm thấy buổi' };
  const date = patch.date ?? cur.date;
  let amount = cur.amount;
  if (patch.amountText !== undefined) {
    const r = parseAmount(patch.amountText);
    if (!r.ok) return { ok: false, field: 'amount', message: r.message };
    amount = r.amount;
  }
  const err = validateEntry(date, amount);
  if (err) return { ok: false, field: !isValidISO(date) ? 'date' : 'amount', message: err };
  const note = patch.note !== undefined ? patch.note.replace(/\s+/g, ' ').trim().slice(0, 200) : cur.note;
  commit('Đã lưu buổi.', (st) => {
    const { note: _n, ...rest } = cur;
    void _n;
    const nextEntry = { ...rest, date, monthId: cur.monthId, amount, ...(note ? { note } : {}) };
    let next: AppState = { ...st, entries: st.entries.map((x) => (x.id === id ? nextEntry : x)) };
    if (cur.received && amount !== cur.amount) {
      const lid = entryLedgerId(id);
      const old = st.ledger.find((e) => e.id === lid);
      next = removeEntries(next, (e) => e.id === lid);
      next = addEntry(next, { kind: 'income', id: lid, date: old?.date ?? cur.receivedAt ?? date, monthId: old?.monthId ?? cur.monthId, amount, label: labelOfEntry(st, cur) });
    }
    return next;
  });
  return { ok: true };
}

function labelOfEntry(s: AppState, e: { itemId: string }): string {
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
  if (!it || it.section !== 'income' || it.entryCount) return false;
  const occId = `${m}:${itemId}:0`;
  const cur = state.status[occId];
  if (cur) {
    const amt = cur.amount ?? it.amount;
    commit(`Đã bỏ nhận ${it.label}.`, (st) => {
      const status = { ...st.status };
      delete status[occId];
      return dropSplit({ ...st, status, balance: st.balance - amt }, occId);
    });
    return true;
  }
  commit(`Đã nhận ${it.label}.`, (st) => ({
    ...st,
    status: { ...st.status, [occId]: { state: 'done', amount: it.amount, at: t } },
    balance: st.balance + it.amount,
  }));
  return true;
}

// ───────────── Đi dạy ─────────────

type FieldResult = { ok: true } | { ok: false; field: 'name' | 'rate' | 'date'; message: string };

/** Lỗi nhập học sinh thuộc ô tên hay ô đơn giá (theo nội dung thông báo của validateStudent). */
function fieldOfError(message: string): 'name' | 'rate' {
  return /^(Nhập tên|Tên tối đa)/.test(message) ? 'name' : 'rate';
}

function parseRate(text: string): number | null {
  const r = parseAmount(text);
  return r.ok ? r.amount : null;
}

export function addStudent(name: string, rateText: string, t: ISODate): FieldResult {
  const rate = parseRate(rateText);
  const err = validateStudent(name, rate);
  if (err) return { ok: false, field: fieldOfError(err), message: err };
  if (state.students.some((x) => !x.archived && normalizeName(x.name).toLowerCase() === normalizeName(name).toLowerCase())) {
    return { ok: false, field: 'name', message: 'Đã có học sinh tên này' };
  }
  const st = makeStudent(newId(), name, rate as number, t);
  commit(`Đã thêm học sinh ${st.name}.`, (s) => ({ ...s, students: [...s.students, st] }));
  return { ok: true };
}

/** Sửa tên / đơn giá / ẩn. Đổi đơn giá: các buổi chưa thu theo giá mới, buổi đã thu giữ nguyên. */
export function updateStudent(id: string, patch: { name?: string; rateText?: string; archived?: boolean }): FieldResult {
  const cur = state.students.find((x) => x.id === id);
  if (!cur) return { ok: false, field: 'name', message: 'Không tìm thấy học sinh' };
  const name = patch.name ?? cur.name;
  const rate = patch.rateText !== undefined ? parseRate(patch.rateText) : cur.rate;
  const err = validateStudent(name, rate);
  if (err) return { ok: false, field: fieldOfError(err), message: err };
  const dup = state.students.some((x) => x.id !== id && !x.archived && normalizeName(x.name).toLowerCase() === normalizeName(name).toLowerCase());
  if (dup && !(patch.archived ?? cur.archived)) return { ok: false, field: 'name', message: 'Đã có học sinh tên này' };
  const label = patch.archived === true ? `Đã ẩn học sinh ${cur.name}.` : patch.archived === false ? `Đã hiện lại học sinh ${cur.name}.` : 'Đã lưu học sinh.';
  commit(label, (s) => ({
    ...s,
    students: s.students.map((x) => (x.id === id ? { ...x, name: normalizeName(name), rate: rate as number, archived: patch.archived ?? x.archived } : x)),
    teachSessions: changeRate(s.teachSessions, id, rate as number) as TeachSession[],
  }));
  return { ok: true };
}

/** Xoá học sinh khi chưa từng thu tiền (xoá luôn các buổi chưa thu). Đã có lần thu thì chỉ ẩn được. */
export function deleteStudent(id: string): boolean {
  const cur = state.students.find((x) => x.id === id);
  if (!cur || state.teachPayments.some((p) => p.studentId === id)) return false;
  commit(`Đã xoá học sinh ${cur.name}.`, (s) => ({
    ...s,
    students: s.students.filter((x) => x.id !== id),
    teachSessions: s.teachSessions.filter((x) => x.studentId !== id),
  }));
  return true;
}

/** Chấm 1 buổi dạy (mặc định hôm nay). Dạy bù/dạy thêm: truyền ngày khác và ghi chú. */
export function addTeachSession(studentId: string, t: ISODate, date: ISODate = t, note?: string): FieldResult {
  const st = state.students.find((x) => x.id === studentId);
  if (!st) return { ok: false, field: 'name', message: 'Không tìm thấy học sinh' };
  if (!isValidISO(date)) return { ok: false, field: 'date', message: 'Ngày không hợp lệ' };
  const ss = makeTeachSession(newId(), st, date, note);
  commit(`Đã ghi 1 buổi ${st.name}.`, (s) => ({ ...s, teachSessions: [...s.teachSessions, ss] }));
  return { ok: true };
}

/** Sửa ngày / ghi chú của một buổi (không đổi đơn giá, không sửa buổi đã thu). */
export function updateTeachSession(id: string, patch: { date?: ISODate; note?: string }): FieldResult {
  const cur = state.teachSessions.find((x) => x.id === id);
  if (!cur) return { ok: false, field: 'date', message: 'Không tìm thấy buổi dạy' };
  if (cur.paymentId) return { ok: false, field: 'date', message: 'Buổi đã thu tiền: hoàn lại lần thu trước khi sửa' };
  if (patch.date !== undefined && !isValidISO(patch.date)) return { ok: false, field: 'date', message: 'Ngày không hợp lệ' };
  const note = patch.note !== undefined ? patch.note.replace(/\s+/g, ' ').trim().slice(0, 200) : cur.note;
  commit('Đã lưu buổi dạy.', (s) => ({
    ...s,
    teachSessions: s.teachSessions.map((x) => {
      if (x.id !== id) return x;
      const { note: _n, ...rest } = x;
      void _n;
      return { ...rest, date: patch.date ?? x.date, ...(note ? { note } : {}) };
    }),
  }));
  return { ok: true };
}

/** Xoá một buổi dạy chưa thu. Trả false nếu buổi đã thu tiền. */
export function deleteTeachSession(id: string): boolean {
  const cur = state.teachSessions.find((x) => x.id === id);
  if (!cur || cur.paymentId) return false;
  const who = state.students.find((x) => x.id === cur.studentId)?.name ?? '';
  commit(`Đã xoá 1 buổi ${who}.`.replace('  ', ' '), (s) => ({ ...s, teachSessions: s.teachSessions.filter((x) => x.id !== id) }));
  return true;
}

/**
 * Thu tiền các buổi đã chọn: đánh dấu "Đã thu", ghi bút toán tiền vào số dư, tạo bảng chia tiền.
 * Trả về id bảng chia (để UI mở) hoặc lỗi.
 */
export function collectTeaching(studentId: string, sessionIds: readonly string[], t: ISODate): { ok: true; splitId: string } | { ok: false; message: string } {
  const st = state.students.find((x) => x.id === studentId);
  if (!st) return { ok: false, message: 'Không tìm thấy học sinh' };
  const plan = planCollect(state.teachSessions, studentId, sessionIds);
  if (!plan.ok) return plan;
  const entryId = newId();
  const label = `Đi dạy · ${st.name}`;
  const entry = { kind: 'income' as const, id: entryId, date: t, monthId: monthOf(t), amount: plan.amount, label };
  const pay = makePayment(newId(), studentId, t, plan, entryId);
  const occ = extraOccurrence(entryId, label, plan.amount, t);
  commit(`Đã thu tiền ${st.name} (${plan.ids.length} buổi).`, (s) => {
    const next: AppState = {
      ...addEntry(s, entry),
      teachSessions: applyPayment(s.teachSessions, pay),
      teachPayments: [...s.teachPayments, pay],
    };
    return buildSplit(next, occ, plan.amount, s.balance, t, entryId);
  });
  return { ok: true, splitId: occ.id };
}

/** Hoàn lại một lần thu: các buổi về "Chưa thu", bút toán tiền vào và bảng chia bị gỡ, số dư trả lại. */
export function revertTeachPayment(paymentId: string): boolean {
  const pay = state.teachPayments.find((p) => p.id === paymentId);
  if (!pay) return false;
  const who = state.students.find((x) => x.id === pay.studentId)?.name ?? '';
  commit(`Đã hoàn lại lần thu ${who}.`.replace('  ', ' '), (s) => {
    // dropSplit chỉ gỡ khi còn bảng chia; luôn gỡ bút toán để số dư đúng.
    let dropped = pay.entryId ? removeEntries(dropSplit(s, `extra:${pay.entryId}`), (e) => e.id === pay.entryId) : s;
    // Lần thu chuyển từ bản cũ: tiền vào qua "đã nhận" của khoản thu theo buổi → bỏ đánh dấu đó (như toggleOccurrence).
    for (const occId of pay.legacyOccIds ?? []) {
      const cur = dropped.status[occId];
      if (!cur) continue;
      const status = { ...dropped.status };
      delete status[occId];
      dropped = dropSplit({ ...dropped, status, balance: dropped.balance - (cur.state === 'done' ? (cur.amount ?? 0) : 0) }, occId);
    }
    return {
      ...dropped,
      teachSessions: revertPayment(s.teachSessions, paymentId) as TeachSession[],
      teachPayments: s.teachPayments.filter((p) => p.id !== paymentId),
    };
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
    otherIncome: legacyTeachIncome(s, m),
  });
}

/**
 * Tiền dạy đã nhận ở bản cũ (đánh dấu "đã nhận" khoản thu theo buổi) trong tháng m. Khoản đó đã bị migration v5
 * gỡ khỏi kế hoạch nên không còn trong lần phát sinh của tháng; không cộng thì "Thu thực tế" khi chốt tháng thiếu.
 */
function legacyTeachIncome(s: AppState, m: MonthId): number {
  let sum = 0;
  for (const p of s.teachPayments) {
    for (const occId of p.legacyOccIds ?? []) {
      const st = s.status[occId];
      if (occId.startsWith(`${m}:`) && st?.state === 'done') sum += st.amount ?? 0;
    }
  }
  return sum;
}

export function applyMonthClose(m: MonthId, t: ISODate, choice: 'split' | 'carry') {
  const c = monthClose(m, t);
  commit(choice === 'split' ? 'Đã chốt tháng và chia phần dư.' : 'Đã chốt tháng, giữ phần dư.', (st) => {
    if (st.closedMonths[m]) return st; // đã chốt (vd bấm hai lần) → không chuyển tiền lần nữa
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
  loadError = null; // người dùng chủ động khôi phục → lưu bình thường lại
  commit('Đã khôi phục dữ liệu.', () => next);
}

export { newId };

const effectiveItemsOf = (m: MonthId): PlanItem[] => effectiveItems(state, m);
