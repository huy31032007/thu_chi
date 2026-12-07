// Sổ phát sinh: chi nhanh, đối soát số dư, tiền vào ngoài kế hoạch.
//
// Số dư (balance) là tiền thật đang có. Mọi bút toán đổi số dư đúng 1 lần (applyEntry).
// Bút toán 'release' (ngân sách linh hoạt cũ) không đổi số dư; chi có budgetItemId cũ là chi thường.

import type { ISODate } from './dates';
import type { BalanceAdjustment, LedgerEntry, QuickExpense, WalletTag } from './types';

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
    case 'saving': // từ schema 10: gửi/rút chỉ đánh dấu để dành, tiền vẫn trong số dư (mua món mới ghi chi)
      return 0;
    case 'release': // dữ liệu cũ, không ghi nữa
      return 0;
  }
}

export interface QuickExpenseInput {
  id: string;
  date: ISODate;
  amount: number;
  label: string;
  sourceText: string;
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
