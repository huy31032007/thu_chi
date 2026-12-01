import type { CutKey, PlanItem } from './types';

export const DEFAULT_CUT_ORDER: CutKey[] = ['stocks', 'partner', 'fun'];

export interface EngineOptions {
  cutOrder?: CutKey[];
}

export interface Cut {
  key: CutKey;
  itemId: string;
  label: string;
  amount: number;
}

export interface MonthSummary {
  income: number;
  expense: number;
  /** Phần còn lại = thu − chi (ghi chú gốc: 2.120k). */
  surplus: number;
  /** Tổng các khoản phân bổ cố định (không tính khoản hứng dư), trước khi cắt. */
  allocatedFixed: number;
  /** Phần cho khoản hứng dư = surplus − allocatedFixed (có thể âm). */
  remainder: number;
  /** Số tiền thực tế của từng khoản phân bổ sau khi cắt (id → đồng). */
  allocations: Record<string, number>;
  /** Khoản hứng dư: toàn bộ phần còn lại vào chứng khoán. */
  split: { stocks: number };
  cuts: Cut[];
  warnings: string[];
  remainderItemId?: string;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Động cơ ngân sách tháng: hàm thuần. */
export function computeMonth(items: PlanItem[], opts: EngineOptions = {}): MonthSummary {
  const cutOrder = opts.cutOrder ?? DEFAULT_CUT_ORDER;
  const income = sum(items.filter((i) => i.section === 'income').map((i) => i.amount));
  const expense = sum(items.filter((i) => i.section === 'expense').map((i) => i.amount));
  const surplus = income - expense;
  const allocs = items.filter((i) => i.section === 'allocation');
  const remItem = allocs.find((i) => i.isRemainder);
  const fixed = allocs.filter((i) => !i.isRemainder);
  const allocatedFixed = sum(fixed.map((i) => i.amount));
  const remainder = surplus - allocatedFixed;

  const warnings: string[] = [];
  const allocations: Record<string, number> = {};
  for (const a of fixed) allocations[a.id] = a.amount;
  const cuts: Cut[] = [];

  if (surplus < 0) warnings.push('chi_over_income');
  if (remainder < 0) {
    warnings.push('alloc_over_surplus');
    // Cắt theo thứ tự cài đặt; khoản bắt buộc và thiết yếu không bao giờ bị cắt.
    let deficit = -remainder;
    for (const key of cutOrder) {
      for (const a of fixed) {
        if (deficit <= 0) break;
        if (a.cutKey !== key || allocations[a.id] <= 0) continue;
        const take = Math.min(allocations[a.id], deficit);
        allocations[a.id] -= take;
        deficit -= take;
        cuts.push({ key, itemId: a.id, label: a.label, amount: take });
      }
    }
    // Các khoản phân bổ không thuộc nhóm cắt nào: cắt cuối cùng.
    for (const a of fixed) {
      if (deficit <= 0) break;
      if (a.cutKey || allocations[a.id] <= 0) continue;
      const take = Math.min(allocations[a.id], deficit);
      allocations[a.id] -= take;
      deficit -= take;
      cuts.push({ key: 'fun', itemId: a.id, label: a.label, amount: take });
    }
  }

  const rest = Math.max(0, remainder);
  const stocks = remItem ? rest : 0;
  if (remItem) allocations[remItem.id] = rest;
  return {
    income,
    expense,
    surplus,
    allocatedFixed,
    remainder,
    allocations,
    split: { stocks },
    cuts,
    warnings,
    remainderItemId: remItem?.id,
  };
}
