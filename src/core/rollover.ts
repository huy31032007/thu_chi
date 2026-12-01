// MonthRollover: chốt tháng — xem thu/chi thực tế, phần dư thực tế và đề xuất phân bổ 1 chạm.

import type { Occurrence, StatusMap } from './cashflow';
import type { MonthId } from './dates';
import type { MonthSummary } from './engine';
import type { LedgerEntry } from './types';

export interface MonthCloseInput {
  monthId: MonthId;
  /** Các lần phát sinh của tháng này. */
  occurrences: readonly Occurrence[];
  status: StatusMap;
  ledger: readonly LedgerEntry[];
  summary: MonthSummary;
  bufferSaved: number;
  bufferPct: number;
  /** Tối đa có thể chuyển đi mà không làm hụt các khoản sắp tới (vd max(0, tiêu được hôm nay)). */
  maxTransferable: number;
  /** Tiền đã vào trong tháng nhưng không nằm trong `occurrences`/`ledger` (vd lần thu dạy chuyển từ bản cũ). */
  otherIncome?: number;
}

export interface MonthClose {
  monthId: MonthId;
  plannedIncome: number;
  plannedExpense: number;
  actualIncome: number;
  actualFixed: number;
  quickInBudget: number;
  quickUnplanned: number;
  transferred: { buffer: number; stocks: number };
  adjustments: number;
  /** Thu thực tế − chi thực tế − đã chuyển + điều chỉnh. */
  actualNet: number;
  /** Phần dư có thể phân bổ ngay. */
  leftover: number;
  suggestion: { buffer: number; stocks: number };
  pending: { income: number; expense: number };
}

export function closeMonth(inp: MonthCloseInput): MonthClose {
  const m = inp.monthId;
  let actualIncome = Math.max(0, Math.round(inp.otherIncome ?? 0));
  let actualFixed = 0;
  let pendingIn = 0;
  let pendingOut = 0;
  for (const o of inp.occurrences) {
    if (o.monthId !== m) continue;
    const st = inp.status[o.id];
    if (!st) {
      if (o.section === 'income') pendingIn++;
      else pendingOut++;
      continue;
    }
    if (st.state !== 'done') continue;
    const amt = st.amount ?? o.amount;
    if (o.section === 'income') actualIncome += amt;
    else actualFixed += amt;
  }
  let quickInBudget = 0;
  let quickUnplanned = 0;
  let adjustments = 0;
  const transferred = { buffer: 0, stocks: 0 };
  for (const e of inp.ledger) {
    if (e.monthId !== m) continue;
    if (e.kind === 'expense') {
      if (e.budgetItemId) quickInBudget += e.amount;
      else quickUnplanned += e.amount;
    } else if (e.kind === 'income') actualIncome += e.amount;
    else if (e.kind === 'adjust') adjustments += e.delta;
    else if (e.kind === 'transfer') transferred[e.target] += e.amount;
  }
  const actualNet = actualIncome - actualFixed - quickInBudget - quickUnplanned - transferred.buffer - transferred.stocks + adjustments;
  const leftover = Math.max(0, Math.min(actualNet, inp.maxTransferable));
  const gap = Math.max(0, inp.summary.bufferTarget - inp.bufferSaved);
  const buffer = Math.min(Math.round((leftover * inp.bufferPct) / 100), gap);
  return {
    monthId: m,
    plannedIncome: inp.summary.income,
    plannedExpense: inp.summary.expense,
    actualIncome,
    actualFixed,
    quickInBudget,
    quickUnplanned,
    transferred,
    adjustments,
    actualNet,
    leftover,
    suggestion: { buffer, stocks: leftover - buffer },
    pending: { income: pendingIn, expense: pendingOut },
  };
}
