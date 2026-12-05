import { useEffect, useState } from 'preact/hooks';
import { splitInflow, waitingText, type Occurrence } from '../core/cashflow';
import { isValidISO, monthOf, todayVN, type ISODate, type MonthId } from '../core/dates';
import { balanceEffect } from '../core/ledger';
import { evalExpr } from '../core/parser/expr';
import { groupsOrDefault, newId, normalizeRemainder } from '../core/plan';
import { withTags } from '../core/tags';
import { entryLedgerId } from '../core/entries';
import type { LedgerEntry, PlanGroup, PlanItem } from '../core/types';
import { allocDoneFor, horizonOccurrences, effectiveItems, summaryOf } from './derive';
import { emptyState, migrate, NewerSchemaError, type AppState, type SplitSnapshot } from './migrate';
import { loadRaw, saveRaw } from './storage';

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

export function addEntry(s: AppState, e: LedgerEntry): AppState {
  return {
    ...s,
    ledger: [...s.ledger, e],
    balance: s.balance + balanceEffect(e),
  };
}

export function removeEntries(s: AppState, pred: (e: LedgerEntry) => boolean): AppState {
  let balance = s.balance;
  const ledger = s.ledger.filter((e) => {
    if (!pred(e)) return true;
    balance -= balanceEffect(e);
    return false;
  });
  return ledger.length === s.ledger.length ? s : { ...s, ledger, balance };
}

export function patchMonth(s: AppState, m: MonthId, fn: (items: PlanItem[]) => PlanItem[]): AppState {
  const cur = s.months[m] ?? { id: m, items: [] };
  return { ...s, months: { ...s.months, [m]: { ...cur, groups: groupsOrDefault(cur.groups), items: normalizeRemainder(fn(cur.items)) } } };
}

export function patchGroups(s: AppState, m: MonthId, fn: (groups: PlanGroup[]) => PlanGroup[], fnItems: (items: PlanItem[]) => PlanItem[] = (x) => x): AppState {
  const cur = s.months[m] ?? { id: m, items: [] };
  return { ...s, months: { ...s.months, [m]: { ...cur, groups: fn(groupsOrDefault(cur.groups)), items: fnItems(cur.items) } } };
}

/** Thư mục của tháng (mặc định nếu tháng chưa có). */
export function monthGroups(s: AppState, m: MonthId): PlanGroup[] {
  return groupsOrDefault(s.months[m]?.groups);
}

export const parseOpts = () => ({ bareUnit: state.settings.bareUnit, aliases: state.settings.aliases });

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

/**
 * Sau khi xoá khoản: bỏ buổi ghi (sổ buổi) và buổi con của các khoản đó ở những tháng mà kế hoạch (riêng hoặc mượn) KHÔNG còn
 * khoản ấy; buổi con đã nhận thì trả lại tiền (gỡ bút toán tiền vào tương ứng).
 * Tháng mượn kế hoạch của tháng vừa xoá (cùng id) cũng mất khoản nên buổi ở đó bỏ theo; tháng khác còn giữ khoản cùng id
 * (vd kế hoạch chép giữ id, dữ liệu chuyển đổi) thì buổi và tiền ở tháng đó giữ nguyên.
 */
export function dropRecordsOf(s: AppState, itemIds: ReadonlySet<string>): AppState {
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

export function buildSplit(s: AppState, occ: Occurrence, received: number, balanceBefore: number, t: ISODate, extraEntryId?: string): AppState {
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

export function dropSplit(s: AppState, occId: string): AppState {
  if (!s.splits[occId]) return s;
  const splits = { ...s.splits };
  const extra = splits[occId].extraEntryId;
  delete splits[occId];
  const prefix = `split:${occId}:`;
  return removeEntries({ ...s, splits }, (e) => e.id.startsWith(prefix) || e.id === extra);
}

/** Khoản chi Auto-pay có ngày rõ ràng và đã đến hạn tại `t`. */
export function isAutoDue(it: PlanItem | undefined, expected: ISODate, t: ISODate): boolean {
  return !!it && it.section === 'expense' && !!it.autopay && !it.dateIsGuess && it.dateRule.kind !== 'none' && expected <= t;
}

/** Lần phát sinh "ảo" cho tiền về ngoài kế hoạch (id `extra:<entryId>`), dùng để tạo bảng chia. */
export function extraOccurrence(entryId: string, label: string, amount: number, t: ISODate): Occurrence {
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

export function findItem(m: MonthId, id: string): PlanItem | undefined {
  return effectiveItemsOf(m).find((i) => i.id === id);
}

export function replaceState(next: AppState) {
  loadError = null; // người dùng chủ động khôi phục → lưu bình thường lại
  commit('Đã khôi phục dữ liệu.', () => next);
}

export { newId };

export const effectiveItemsOf = (m: MonthId): PlanItem[] => effectiveItems(state, m);

export const EDU_TAG = 'tag:giao-duc';
