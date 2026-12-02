// Sổ phát sinh: chi nhanh, đối soát số dư, tiền vào ngoài kế hoạch, ngân sách linh hoạt (phong bì).
//
// Quy tắc chống tính trùng:
// - Số dư (balance) là tiền thật đang có. Mọi bút toán đổi số dư đúng 1 lần (applyEntry).
// - Tiền "đang giữ" (held) của một ngân sách linh hoạt = đã chia vào − đã tiêu − đã bỏ bớt.
// - Tiêu được hôm nay = … − held. Vì vậy chi nhanh GẮN ngân sách làm số dư và held cùng giảm X
//   → con số Tiêu được không đổi (tiền đó vốn đã dành cho việc này).
//   Chi đột xuất (không gắn) chỉ làm số dư giảm → Tiêu được giảm ngay X.

import type { ISODate, MonthId } from './dates';
import type { MonthSummary } from './engine';
import type { BalanceAdjustment, CutKey, LedgerEntry, PlanItem, QuickExpense, WalletTag } from './types';

/** Ảnh hưởng của một bút toán lên số dư ví chi tiêu (đồng, số nguyên). */
export function balanceEffect(e: LedgerEntry): number {
  switch (e.kind) {
    case 'expense':
      return -e.amount;
    case 'adjust':
      return e.delta;
    case 'income':
      return e.amount;
    case 'transfer':
      return -e.amount;
    case 'release':
      return 0;
  }
}

export interface QuickExpenseInput {
  id: string;
  date: ISODate;
  amount: number;
  label: string;
  sourceText: string;
  budgetItemId?: string;
  wallet?: WalletTag;
  tags?: readonly string[];
  groupId?: string;
}

export function makeQuickExpense(i: QuickExpenseInput): QuickExpense {
  if (!Number.isSafeInteger(i.amount) || i.amount <= 0) throw new RangeError('Số tiền chi phải là số nguyên dương');
  return {
    kind: 'expense',
    id: i.id,
    date: i.date,
    monthId: i.date.slice(0, 7),
    amount: i.amount,
    label: i.label,
    sourceText: i.sourceText,
    budgetItemId: i.budgetItemId,
    wallet: i.wallet,
    ...(i.tags?.length ? { tags: i.tags } : {}),
    ...(i.groupId ? { groupId: i.groupId } : {}),
  };
}

/**
 * Đối soát: tạo bút toán điều chỉnh để số dư app khớp 100% số dư thật.
 * Trả về null nếu đã khớp.
 */
export function reconcileBalance(
  actualBalance: number,
  currentComputedBalance: number,
  date: ISODate,
  id: string,
): BalanceAdjustment | null {
  if (!Number.isSafeInteger(actualBalance) || !Number.isSafeInteger(currentComputedBalance)) {
    throw new RangeError('Số dư phải là số nguyên đồng');
  }
  const delta = actualBalance - currentComputedBalance;
  if (delta === 0) return null;
  return { kind: 'adjust', id, date, monthId: date.slice(0, 7), delta, actual: actualBalance, computed: currentComputedBalance };
}

export interface EnvelopeStatus {
  itemId: string;
  label: string;
  cutKey?: CutKey;
  /** Hạn mức tháng sau khi đã tự cắt. */
  planned: number;
  /** Đã được chia vào từ các khoản thu. */
  funded: number;
  spent: number;
  released: number;
  /** Đang giữ = max(0, funded − spent − released). */
  held: number;
  /** Còn được tiêu theo kế hoạch = max(0, planned − spent − released). */
  remaining: number;
  over: boolean;
}

/** Tình trạng từng ngân sách linh hoạt trong tháng. */
export function envelopeStatus(
  items: readonly PlanItem[],
  summary: MonthSummary,
  ledger: readonly LedgerEntry[],
  monthId: MonthId,
  funded: Readonly<Record<string, number>>,
): EnvelopeStatus[] {
  return items
    .filter((i) => i.section === 'allocation' && !i.isRemainder)
    .map((i) => {
      let spent = 0;
      let released = 0;
      for (const e of ledger) {
        if (e.monthId !== monthId) continue;
        if (e.kind === 'expense' && e.budgetItemId === i.id) spent += e.amount;
        if (e.kind === 'release' && e.budgetItemId === i.id) released += e.amount;
      }
      const planned = summary.allocations[i.id] ?? i.amount;
      const f = funded[i.id] ?? 0;
      return {
        itemId: i.id,
        label: i.label,
        cutKey: i.cutKey,
        planned,
        funded: f,
        spent,
        released,
        held: Math.max(0, f - spent - released),
        remaining: Math.max(0, planned - spent - released),
        over: spent > planned,
      };
    });
}

export function totalHeld(envs: readonly EnvelopeStatus[]): number {
  return envs.reduce((s, e) => s + e.held, 0);
}
