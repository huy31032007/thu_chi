import type { CutKey, PlanItem } from './types';

export const DEFAULT_CUT_ORDER: CutKey[] = ['stocks', 'partner', 'fun'];

export interface EngineOptions {
  /** Quỹ dự phòng đã có (đồng). */
  bufferSaved?: number;
  /** Mục tiêu quỹ dự phòng; mặc định = tổng chi cố định của tháng. */
  bufferTarget?: number;
  /** % phần còn lại vào quỹ dự phòng cho tới khi đủ mục tiêu. */
  bufferPct?: number;
  cutOrder?: CutKey[];
  /** Thu nhập ngoài các khoản kế hoạch (vd Đi dạy trong tháng), cộng vào tổng Thu. */
  extraIncome?: number;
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
  /** Khoản hứng dư chia đôi: quỹ dự phòng / chứng khoán. */
  split: { buffer: number; stocks: number };
  bufferTarget: number;
  cuts: Cut[];
  warnings: string[];
  remainderItemId?: string;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Động cơ ngân sách tháng: hàm thuần. */
export function computeMonth(items: PlanItem[], opts: EngineOptions = {}): MonthSummary {
  const cutOrder = opts.cutOrder ?? DEFAULT_CUT_ORDER;
  const income = sum(items.filter((i) => i.section === 'income').map((i) => i.amount)) + Math.max(0, Math.round(opts.extraIncome ?? 0));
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
  const bufferTarget = opts.bufferTarget ?? expense;
  const bufferGap = Math.max(0, bufferTarget - (opts.bufferSaved ?? 0));
  const pct = opts.bufferPct ?? 50;
  let buffer = 0;
  let stocks = 0;
  if (remItem) {
    buffer = Math.min(Math.round((rest * pct) / 100), bufferGap);
    stocks = rest - buffer;
    allocations[remItem.id] = rest;
  }
  return {
    income,
    expense,
    surplus,
    allocatedFixed,
    remainder,
    allocations,
    split: { buffer, stocks },
    bufferTarget,
    cuts,
    warnings,
    remainderItemId: remItem?.id,
  };
}

/** Số tháng cần để quỹ dự phòng đạt mục tiêu với mức góp hiện tại. */
export function monthsToBufferTarget(saved: number, target: number, perMonth: number): number | null {
  if (saved >= target) return 0;
  if (perMonth <= 0) return null;
  return Math.ceil((target - saved) / perMonth);
}

export interface FundProgress {
  saved: number;
  target: number;
  /** 0–100, làm tròn xuống (không bao giờ báo 100% khi chưa đủ). */
  pct: number;
  monthsLeft: number | null;
  done: boolean;
}

/** Tiến độ quỹ dự phòng so với mục tiêu 1 tháng chi cố định. */
export function emergencyFundProgress(saved: number, target: number, perMonth: number): FundProgress {
  const pct = target <= 0 ? 100 : Math.max(0, Math.min(100, Math.floor((saved * 100) / target)));
  return { saved, target, pct, monthsLeft: monthsToBufferTarget(saved, target, perMonth), done: saved >= target };
}
