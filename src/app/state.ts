import { useEffect, useState } from 'preact/hooks';
import {
  forecast,
  generateOccurrences,
  splitInflow,
  waitingText,
  type Occurrence,
  type SplitRow,
  type StatusMap,
} from '../core/cashflow';
import { addMonths, monthOf, todayVN, type ISODate, type MonthId } from '../core/dates';
import { computeMonth, DEFAULT_CUT_ORDER, type MonthSummary } from '../core/engine';
import { DEFAULT_ALIASES, parseLine, type Aliases } from '../core/parser/line';
import { parseNote } from '../core/parser/note';
import { copyPlan, makePlanItem, newId, normalizeRemainder } from '../core/plan';
import type { CutKey, PlanItem, Section } from '../core/types';
import { loadRaw, saveRaw } from './storage';

export const SCHEMA_VERSION = 1;

export interface MonthData {
  id: MonthId;
  items: PlanItem[];
  createdFrom?: MonthId;
}

export interface SplitSnapshot {
  inflowOccId: string;
  monthId: MonthId;
  label: string;
  received: number;
  rows: SplitRow[];
  done: string[];
  waiting: string | null;
  windowEnd?: ISODate;
  createdAt: ISODate;
}

export interface Settings {
  /** Mức giữ lại (đồng). */
  floor: number;
  bareUnit: number;
  aliases: Aliases;
  cutOrder: CutKey[];
  bufferPct: number;
  /** null = tự động bằng tổng chi cố định của tháng. */
  bufferTarget: number | null;
  lastBackupAt?: ISODate;
}

export interface AppState {
  schemaVersion: number;
  months: Record<MonthId, MonthData>;
  status: StatusMap;
  /** Số dư hiện có ở ví chi tiêu (đồng). */
  balance: number;
  balanceSetAt?: ISODate;
  bufferSaved: number;
  splits: Record<string, SplitSnapshot>;
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  floor: 200_000,
  bareUnit: 1000,
  aliases: { ...DEFAULT_ALIASES },
  cutOrder: [...DEFAULT_CUT_ORDER],
  bufferPct: 50,
  bufferTarget: null,
};

export function emptyState(): AppState {
  return {
    schemaVersion: SCHEMA_VERSION,
    months: {},
    status: {},
    balance: 0,
    bufferSaved: 0,
    splits: {},
    settings: { ...DEFAULT_SETTINGS, aliases: { ...DEFAULT_ALIASES } },
  };
}

/** Kiểm tra & bổ sung trường thiếu cho dữ liệu nạp vào (từ máy hoặc file sao lưu). */
export function migrate(raw: unknown): AppState {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<AppState>;
  if (typeof r.schemaVersion !== 'number' || r.schemaVersion > SCHEMA_VERSION) {
    throw new Error('File sao lưu không đúng định dạng hoặc từ phiên bản mới hơn.');
  }
  return {
    ...base,
    ...r,
    schemaVersion: SCHEMA_VERSION,
    settings: { ...base.settings, ...(r.settings ?? {}) },
  };
}

// ───────────── Store ─────────────

type Listener = () => void;
let state: AppState = emptyState();
let loaded = false;
const listeners = new Set<Listener>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

export function getState(): AppState {
  return state;
}

export function setState(fn: (s: AppState) => AppState): void {
  state = fn(state);
  listeners.forEach((l) => l());
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveRaw(state), 150);
}

export async function initStore(): Promise<void> {
  const raw = await loadRaw();
  try {
    state = migrate(raw);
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

// ───────────── Ngày hôm nay (có thể ghi đè bằng ?today=YYYY-MM-DD để thử) ─────────────

export function today(): ISODate {
  const q = new URLSearchParams(location.search).get('today');
  if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return q;
  return todayVN();
}

// ───────────── Tính toán dẫn xuất ─────────────

export function itemsOf(s: AppState, m: MonthId): PlanItem[] | undefined {
  return s.months[m]?.items;
}

/** Kế hoạch dùng cho tháng m: của chính tháng đó, nếu chưa có thì lấy tháng gần nhất trước đó. */
export function effectiveItems(s: AppState, m: MonthId): PlanItem[] {
  if (s.months[m]?.items.length) return s.months[m].items;
  const ids = Object.keys(s.months)
    .filter((k) => k < m && s.months[k].items.length)
    .sort();
  return ids.length ? s.months[ids[ids.length - 1]].items : [];
}

export function summaryOf(s: AppState, m: MonthId): MonthSummary {
  const items = effectiveItems(s, m);
  return computeMonth(items, {
    bufferSaved: s.bufferSaved,
    bufferTarget: s.settings.bufferTarget ?? undefined,
    bufferPct: s.settings.bufferPct,
    cutOrder: s.settings.cutOrder,
  });
}

/** Mọi lần phát sinh từ tháng hiện tại tới `monthsAhead` tháng sau. */
export function horizonOccurrences(s: AppState, t: ISODate, monthsAhead = 2): Occurrence[] {
  const m0 = monthOf(t);
  const out: Occurrence[] = [];
  for (let k = 0; k <= monthsAhead; k++) {
    const m = addMonths(m0, k);
    out.push(...generateOccurrences(effectiveItems(s, m), m));
  }
  return out;
}

export function forecastFor(s: AppState, t: ISODate, mode: 'normal' | 'safe', days = 45) {
  const occ = horizonOccurrences(s, t);
  return {
    occ,
    days: forecast({ balance: s.balance, today: t, occurrences: occ, status: s.status, mode, days, floor: s.settings.floor }),
  };
}

function allocDoneFor(s: AppState, m: MonthId, excludeOcc?: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const sp of Object.values(s.splits)) {
    if (sp.monthId !== m || sp.inflowOccId === excludeOcc) continue;
    for (const r of sp.rows) {
      if (r.kind === 'bill' || r.kind === 'keep') continue;
      out[r.key] = (out[r.key] ?? 0) + r.amount;
    }
  }
  return out;
}

// ───────────── Hành động ─────────────

function patchMonth(s: AppState, m: MonthId, fn: (items: PlanItem[]) => PlanItem[]): AppState {
  const cur = s.months[m] ?? { id: m, items: [] };
  return { ...s, months: { ...s.months, [m]: { ...cur, items: normalizeRemainder(fn(cur.items)) } } };
}

export function addLine(m: MonthId, section: Section, text: string): { ok: true } | { ok: false; message: string } {
  const s = getState();
  const p = parseLine(text, { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases });
  if (!p.ok) return { ok: false, message: p.message };
  const item = makePlanItem({
    section,
    sourceText: text.replace(/\s*=.*$/, '').trim(),
    label: p.label,
    unitAmount: p.unitAmount,
    quantity: p.quantity,
    amount: p.amount,
  });
  const hasRem = (s.months[m]?.items ?? []).some((i) => i.isRemainder);
  if (hasRem) item.isRemainder = false;
  setState((st) => patchMonth(st, m, (items) => [...items, item]));
  return { ok: true };
}

export function importNote(m: MonthId, text: string) {
  const s = getState();
  const r = parseNote(text, { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases });
  const items = r.items.map((n) => makePlanItem(n));
  setState((st) => patchMonth(st, m, (old) => [...old, ...items]));
  return r;
}

export function updateItem(m: MonthId, id: string, patch: Partial<PlanItem>): string | null {
  const s = getState();
  let p2 = { ...patch };
  if (patch.sourceText !== undefined) {
    const p = parseLine(patch.sourceText, { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases });
    if (!p.ok) return p.message;
    p2 = { ...p2, label: p.label, unitAmount: p.unitAmount, quantity: p.quantity, amount: p.amount };
  }
  setState((st) =>
    patchMonth(st, m, (items) =>
      items.map((i) => {
        if (p2.isRemainder && i.id !== id) return { ...i, isRemainder: false };
        return i.id === id ? { ...i, ...p2 } : i;
      }),
    ),
  );
  return null;
}

export function deleteItem(m: MonthId, id: string) {
  setState((st) => patchMonth(st, m, (items) => items.filter((i) => i.id !== id)));
}

export function restoreItems(m: MonthId, items: PlanItem[]) {
  setState((st) => patchMonth(st, m, () => items));
}

export function copyFromMonth(from: MonthId, to: MonthId) {
  const src = getState().months[from]?.items ?? [];
  setState((st) => ({
    ...st,
    months: { ...st.months, [to]: { id: to, items: copyPlan(src), createdFrom: from } },
  }));
}

/** Đánh dấu đã trả / đã nhận (hoặc bỏ đánh dấu). Trả về true nếu là khoản thu vừa nhận. */
export function toggleOccurrence(occ: Occurrence, t: ISODate): boolean {
  const s = getState();
  const cur = s.status[occ.id];
  const sign = occ.section === 'income' ? 1 : -1;
  if (cur) {
    const amt = cur.amount ?? occ.amount;
    const split = s.splits[occ.id];
    // Hoàn lại tiền đã chuyển sang quỹ/chứng khoán trong bảng chia.
    let refund = 0;
    let bufferBack = 0;
    if (split) {
      for (const r of split.rows) {
        if (!split.done.includes(r.key)) continue;
        if (r.kind === 'buffer' || r.kind === 'stocks') refund += r.amount;
        if (r.kind === 'buffer') bufferBack += r.amount;
      }
    }
    setState((st) => {
      const status = { ...st.status };
      delete status[occ.id];
      const splits = { ...st.splits };
      delete splits[occ.id];
      return { ...st, status, splits, balance: st.balance - sign * amt + refund, bufferSaved: st.bufferSaved - bufferBack };
    });
    return false;
  }
  const balanceBefore = s.balance;
  setState((st) => ({
    ...st,
    status: { ...st.status, [occ.id]: { state: 'done', amount: occ.amount, at: t } },
    balance: st.balance + sign * occ.amount,
  }));
  if (occ.section === 'income') {
    buildSplit(occ, occ.amount, balanceBefore, t);
    return true;
  }
  return false;
}

function buildSplit(occ: Occurrence, received: number, balanceBefore: number, t: ISODate) {
  const s = getState();
  const items = effectiveItems(s, occ.monthId);
  const r = splitInflow({
    inflow: occ,
    received,
    balanceBefore,
    floor: s.settings.floor,
    today: t,
    occurrences: horizonOccurrences(s, t),
    status: s.status,
    items,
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
  };
  setState((st) => ({ ...st, splits: { ...st.splits, [occ.id]: snap } }));
}

/** Sửa số tiền thật đã nhận (vd dạy ít buổi hơn) → tính lại bảng chia. */
export function setReceivedAmount(occ: Occurrence, amount: number, t: ISODate) {
  const s = getState();
  const cur = s.status[occ.id];
  if (!cur || occ.section !== 'income') return;
  const old = cur.amount ?? occ.amount;
  const split = s.splits[occ.id];
  if (split?.done.length) return; // đã chuyển tiền theo bảng cũ: không tính lại
  const balanceBefore = s.balance - old;
  setState((st) => ({
    ...st,
    status: { ...st.status, [occ.id]: { ...cur, amount } },
    balance: st.balance - old + amount,
  }));
  buildSplit(occ, amount, balanceBefore, t);
}

export function toggleSplitRow(occId: string, key: string) {
  const s = getState();
  const sp = s.splits[occId];
  if (!sp) return;
  const row = sp.rows.find((r) => r.key === key);
  if (!row || row.kind === 'keep') return;
  const on = !sp.done.includes(key);
  const moves = row.kind === 'buffer' || row.kind === 'stocks';
  setState((st) => ({
    ...st,
    splits: { ...st.splits, [occId]: { ...sp, done: on ? [...sp.done, key] : sp.done.filter((k) => k !== key) } },
    balance: moves ? st.balance + (on ? -row.amount : row.amount) : st.balance,
    bufferSaved: row.kind === 'buffer' ? st.bufferSaved + (on ? row.amount : -row.amount) : st.bufferSaved,
  }));
}

export function setBalance(amount: number, t: ISODate) {
  setState((st) => ({ ...st, balance: amount, balanceSetAt: t }));
}

export function setBufferSaved(amount: number) {
  setState((st) => ({ ...st, bufferSaved: amount }));
}

export function updateSettings(patch: Partial<Settings>) {
  setState((st) => ({ ...st, settings: { ...st.settings, ...patch } }));
}

export function replaceState(next: AppState) {
  setState(() => next);
}

export { newId };
