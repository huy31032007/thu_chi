// Buổi dạy / buổi học: ghi một buổi thì tiền của khoản theo buổi tự tăng lên. Hàm thuần.

import type { ISODate, MonthId } from './dates';
import type { LedgerEntry, PlanItem, SessionLog } from './types';

export const MAX_SESSIONS_PER_ITEM = 200;

export function makeSession(id: string, itemId: string, monthId: MonthId, date: ISODate, count = 1, rate?: number): SessionLog {
  if (!Number.isInteger(count) || count <= 0) throw new RangeError('Số buổi phải là số nguyên dương');
  if (rate !== undefined && (!Number.isSafeInteger(rate) || rate < 0)) throw new RangeError('Đơn giá buổi phải là số nguyên không âm');
  return rate === undefined ? { id, itemId, monthId, date, count } : { id, itemId, monthId, date, count, rate };
}

/** Tiền của một lần ghi buổi: đơn giá đã chốt lúc ghi (nếu thiếu, dùng đơn giá hiện tại của khoản) × số buổi. */
export function logAmount(l: SessionLog, unitAmount: number): number {
  return (l.rate ?? unitAmount) * l.count;
}

const unitOf = (items: readonly Pick<PlanItem, 'id' | 'unitAmount'>[]) => {
  const m = new Map<string, number>();
  for (const it of items) m.set(it.id, it.unitAmount);
  return m;
};

/** Tiền các buổi đã ghi trong một tháng, theo từng khoản (theo đơn giá đã chốt). */
export function sessionAmountMap(logs: readonly SessionLog[], items: readonly Pick<PlanItem, 'id' | 'unitAmount'>[], monthId: MonthId): Record<string, number> {
  const unit = unitOf(items);
  const out: Record<string, number> = {};
  for (const l of logs) if (l.monthId === monthId) out[l.itemId] = (out[l.itemId] ?? 0) + logAmount(l, unit.get(l.itemId) ?? 0);
  return out;
}

/** Tiền các buổi chưa nộp (mọi tháng), theo từng khoản (theo đơn giá đã chốt). */
export function unpaidAmountMap(logs: readonly SessionLog[], ledger: readonly LedgerEntry[], items: readonly Pick<PlanItem, 'id' | 'unitAmount'>[]): Record<string, number> {
  const unit = unitOf(items);
  const paid = paidSessionIds(ledger);
  const out: Record<string, number> = {};
  for (const l of logs) if (!paid.has(l.id)) out[l.itemId] = (out[l.itemId] ?? 0) + logAmount(l, unit.get(l.itemId) ?? 0);
  return out;
}

/** Chọn các buổi chưa nộp cũ nhất (tối đa `upTo` buổi nếu có) và tổng tiền theo đơn giá đã chốt của từng buổi. */
export function pickTuition(unpaid: readonly SessionLog[], it: Pick<PlanItem, 'unitAmount'>, upTo?: number): { logs: SessionLog[]; count: number; amount: number } {
  const logs: SessionLog[] = [];
  let count = 0;
  let amount = 0;
  for (const l of [...unpaid].sort((a, b) => a.date.localeCompare(b.date))) {
    if (upTo !== undefined && count + l.count > upTo) break;
    logs.push(l);
    count += l.count;
    amount += logAmount(l, it.unitAmount);
  }
  return { logs, count, amount };
}

/** Tổng số buổi đã ghi của từng khoản trong một tháng (itemId → số buổi). */
export function sessionsDoneMap(logs: readonly SessionLog[], monthId: MonthId): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of logs) if (l.monthId === monthId) out[l.itemId] = (out[l.itemId] ?? 0) + l.count;
  return out;
}

/** Khoản chi theo buổi luôn là "học trước, trả sau": đếm buổi chưa nộp, nộp có xác nhận thì về 0. */
export const paysNextMonth = (it: Pick<PlanItem, 'bySession' | 'section'>) => !!it.bySession && it.section === 'expense';

/** Số buổi dự kiến của khoản theo buổi (số nguyên ≥ 0). */
export function plannedSessions(it: Pick<PlanItem, 'quantity'>): number {
  return Number.isFinite(it.quantity) && it.quantity > 0 ? Math.round(it.quantity) : 0;
}

/**
 * Áp số buổi thực tế vào kế hoạch và mang `sessionsDone` để hiển thị.
 * Khoản "trả sau": tiền = Σ tiền các buổi chưa nộp (đơn giá đã chốt). Khoản khác: Σ tiền buổi của tháng + đơn giá × số buổi dự kiến còn thiếu.
 * `doneAmt`/`unpaidAmt` là tiền theo đơn giá đã chốt; thiếu thì dùng đơn giá hiện tại × số buổi.
 * Khoản khác giữ nguyên tham chiếu; không có gì đổi thì trả lại đúng mảng cũ.
 */
export function applySessions(
  items: PlanItem[],
  done: Readonly<Record<string, number>>,
  unpaid: Readonly<Record<string, number>> = {},
  doneAmt?: Readonly<Record<string, number>>,
  unpaidAmt?: Readonly<Record<string, number>>,
): PlanItem[] {
  let changed = false;
  const out = items.map((it) => {
    if (!it.bySession) return it;
    // Học trước, trả sau: đếm các buổi chưa nộp (mọi tháng); nộp xong số này về 0.
    const d = paysNextMonth(it) ? (unpaid[it.id] ?? 0) : (done[it.id] ?? 0);
    const amount = paysNextMonth(it)
      ? (unpaidAmt?.[it.id] ?? it.unitAmount * d)
      : (doneAmt?.[it.id] ?? it.unitAmount * d) + it.unitAmount * Math.max(0, plannedSessions(it) - d);
    if (it.sessionsDone === d && it.amount === amount) return it;
    changed = true;
    return { ...it, amount, sessionsDone: d };
  });
  return changed ? out : items;
}

/** id các buổi đã được trả trong các lần nộp học phí (khoản chi nhanh có `sessionIds`). */
export function paidSessionIds(ledger: readonly LedgerEntry[]): Set<string> {
  const out = new Set<string>();
  for (const e of ledger) if (e.kind === 'expense' && e.sessionIds) for (const id of e.sessionIds) out.add(id);
  return out;
}

/** Các buổi chưa nộp của một khoản (mọi tháng), cũ trước mới sau. */
export function unpaidSessions(logs: readonly SessionLog[], ledger: readonly LedgerEntry[], itemId: string): SessionLog[] {
  const paid = paidSessionIds(ledger);
  return logs.filter((l) => l.itemId === itemId && !paid.has(l.id));
}

/** Số buổi chưa nộp theo từng khoản. */
export function unpaidSessionsMap(logs: readonly SessionLog[], ledger: readonly LedgerEntry[]): Record<string, number> {
  const paid = paidSessionIds(ledger);
  const out: Record<string, number> = {};
  for (const l of logs) if (!paid.has(l.id)) out[l.itemId] = (out[l.itemId] ?? 0) + l.count;
  return out;
}

/** Tiền của các buổi đã diễn ra (theo đơn giá đã chốt): lấy từ `amount` đã áp buổi, bỏ phần buổi dự kiến còn thiếu. */
export function earnedOf(it: Pick<PlanItem, 'unitAmount' | 'sessionsDone' | 'bySession' | 'section' | 'quantity' | 'amount'>): number {
  if (!it.bySession) return 0;
  if (paysNextMonth(it)) return it.amount;
  return it.amount - it.unitAmount * Math.max(0, plannedSessions(it) - (it.sessionsDone ?? 0));
}

/**
 * Đổi itemId của các buổi trong tháng `monthId` theo bảng `idMap` (id cũ → id mới).
 * Dùng khi chép kế hoạch tháng trước sang: buổi đã ghi trên kế hoạch mượn của tháng trước đi theo khoản mới.
 * Không có gì đổi thì trả lại đúng mảng cũ.
 */
export function remapSessions(logs: SessionLog[], monthId: MonthId, idMap: Readonly<Record<string, string>>): SessionLog[] {
  let changed = false;
  const out = logs.map((l) => {
    const to = l.monthId === monthId ? idMap[l.itemId] : undefined;
    if (!to || to === l.itemId) return l;
    changed = true;
    return { ...l, itemId: to };
  });
  return changed ? out : logs;
}

/** Bỏ 1 buổi gần nhất của khoản trong tháng (giảm `count` hoặc xoá bản ghi). Trả về mảng mới. */
export function removeLatestSession(logs: readonly SessionLog[], itemId: string, monthId: MonthId): SessionLog[] {
  let idx = -1;
  for (let i = logs.length - 1; i >= 0; i--) {
    if (logs[i].itemId === itemId && logs[i].monthId === monthId) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return logs.slice();
  const l = logs[idx];
  const next = logs.slice();
  if (l.count > 1) next[idx] = { ...l, count: l.count - 1 };
  else next.splice(idx, 1);
  return next;
}

/** Phần dữ liệu mà foldTuitionStatus đọc/ghi (AppState thoả cấu trúc này). */
export interface TuitionFoldable {
  status: Record<string, { state: string; amount?: number; at?: ISODate } | undefined>;
  ledger: LedgerEntry[];
  sessions: SessionLog[];
  months: Record<string, { items: readonly PlanItem[] } | undefined>;
}

/**
 * Khoản chi theo buổi (học trước, trả sau) mà trước đây được tích "đã chi" kiểu cũ (dấu `<tháng>:<khoản>:<k>`):
 * chuyển mỗi dấu thành một lần nộp học phí (bút toán chi id `tuition:<dấu>`) phủ đúng số buổi cũ nhất tương ứng
 * với số tiền đã trả, rồi bỏ dấu. Số dư giữ nguyên (bỏ dấu −tiền, thêm bút toán −tiền), các buổi đã trả không còn
 * "chưa nộp" → không trừ tiền hai lần. Hàm thuần, chạy lại không đổi gì; id tất định nên hai máy ra cùng kết quả.
 */
export function foldTuitionStatus<S extends TuitionFoldable>(s: S): S {
  const keys = Object.keys(s.status).filter((k) => s.status[k]?.state === 'done');
  if (!keys.length) return s;
  const any = new Map<string, PlanItem>();
  for (const md of Object.values(s.months)) for (const it of md?.items ?? []) if (!any.has(it.id)) any.set(it.id, it);
  let status: S['status'] | undefined;
  const add: LedgerEntry[] = [];
  const paid = paidSessionIds(s.ledger);
  for (const k of keys) {
    const m = /^(\d{4}-\d{2}):(.+):(\d+)$/.exec(k);
    if (!m) continue;
    const month = m[1];
    const it = s.months[month]?.items.find((x) => x.id === m[2]) ?? any.get(m[2]);
    if (!it || !paysNextMonth(it)) continue;
    const st = s.status[k]!;
    const amount = typeof st.amount === 'number' && Number.isSafeInteger(st.amount) ? st.amount : 0;
    status ??= { ...s.status };
    delete status[k];
    if (amount <= 0) continue;
    const want = it.unitAmount > 0 ? Math.round(amount / it.unitAmount) : 0;
    const logs = s.sessions.filter((l) => l.itemId === it.id && !paid.has(l.id)).sort((a, b) => a.date.localeCompare(b.date));
    const covered: string[] = [];
    let n = 0;
    for (const l of logs) {
      if (n + l.count > want) break;
      covered.push(l.id);
      paid.add(l.id);
      n += l.count;
    }
    const date = st.at && /^\d{4}-\d{2}-\d{2}$/.test(st.at) ? st.at : `${month}-01`;
    const id = `tuition:${k}`;
    if (s.ledger.some((e) => e.id === id)) continue;
    add.push({
      kind: 'expense',
      id,
      date,
      monthId: date.slice(0, 7),
      amount,
      label: `Học phí ${it.label}${n ? ` (${n} buổi)` : ''}`,
      sourceText: `Học phí ${it.label}`,
      ...(it.tags?.length ? { tags: [...it.tags] } : {}),
      ...(it.groupId ? { groupId: it.groupId } : {}),
      paysItemId: it.id,
      sessionIds: covered,
    });
  }
  if (!status) return s;
  return { ...s, status, ledger: add.length ? [...s.ledger, ...add] : s.ledger };
}
