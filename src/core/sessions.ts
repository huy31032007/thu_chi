// Buổi dạy / buổi học: ghi một buổi thì tiền của khoản theo buổi tự tăng lên. Hàm thuần.

import type { ISODate, MonthId } from './dates';
import type { LedgerEntry, PlanItem, SessionLog } from './types';

export const MAX_SESSIONS_PER_ITEM = 200;

export function makeSession(id: string, itemId: string, monthId: MonthId, date: ISODate, count = 1): SessionLog {
  if (!Number.isInteger(count) || count <= 0) throw new RangeError('Số buổi phải là số nguyên dương');
  return { id, itemId, monthId, date, count };
}

/** Tổng số buổi đã ghi của từng khoản trong một tháng (itemId → số buổi). */
export function sessionsDoneMap(logs: readonly SessionLog[], monthId: MonthId): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of logs) if (l.monthId === monthId) out[l.itemId] = (out[l.itemId] ?? 0) + l.count;
  return out;
}

/** Khoản chi theo buổi nộp vào tháng sau ("học trước, trả sau"). Bật trong màn Sửa khoản (bật sẵn khi mở). */
export const paysNextMonth = (it: Pick<PlanItem, 'bySession' | 'section' | 'payNextMonth'>) => !!it.bySession && it.section === 'expense' && it.payNextMonth === true;

/** Số buổi dự kiến của khoản theo buổi (số nguyên ≥ 0). */
export function plannedSessions(it: Pick<PlanItem, 'quantity'>): number {
  return Number.isFinite(it.quantity) && it.quantity > 0 ? Math.round(it.quantity) : 0;
}

/**
 * Áp số buổi thực tế vào kế hoạch: khoản theo buổi có tiền = đơn giá × max(dự kiến, thực tế),
 * và mang `sessionsDone` để hiển thị. Khoản khác giữ nguyên tham chiếu; không có gì đổi thì trả lại đúng mảng cũ.
 */
export function applySessions(items: PlanItem[], done: Readonly<Record<string, number>>, unpaid: Readonly<Record<string, number>> = {}): PlanItem[] {
  let changed = false;
  const out = items.map((it) => {
    if (!it.bySession) return it;
    // Học trước, trả sau: đếm các buổi chưa nộp (mọi tháng); nộp xong số này về 0.
    const d = paysNextMonth(it) ? (unpaid[it.id] ?? 0) : (done[it.id] ?? 0);
    const amount = paysNextMonth(it) ? it.unitAmount * d : it.unitAmount * Math.max(plannedSessions(it), d);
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

/** Tiền của các buổi đã diễn ra (đơn giá × số buổi thực tế). */
export function earnedOf(it: Pick<PlanItem, 'unitAmount' | 'sessionsDone' | 'bySession'>): number {
  return it.bySession ? it.unitAmount * (it.sessionsDone ?? 0) : 0;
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
