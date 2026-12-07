// Khoản tiết kiệm: tên, số tiền mục tiêu, hạn (tuỳ chọn). Hàm thuần.
//
// Tiền gửi vào / rút ra là bút toán 'saving' trong sổ phát sinh (xem types.ts): gửi vào làm số dư ví chi tiêu giảm,
// rút ra làm số dư tăng lại. "Đã để dành" của một khoản KHÔNG lưu, luôn cộng lại từ các bút toán đó.

import type { ISODate, MonthId } from './dates';
import type { LedgerEntry, SavingMove } from './types';

/** Một món muốn mua trong khoản tiết kiệm. */
export interface WishItem {
  readonly id: string;
  readonly name: string;
  /** Đồng, số nguyên > 0. */
  readonly price: number;
  /**
   * Đã mua: ngày mua và các bút toán đã ghi (để bỏ tích thì xoá đúng chúng). Mua = rút phần có trong khoản
   * (bút toán 'saving' âm, `moveId`, có thể không có nếu khoản hết tiền) + một khoản chi nhanh đủ giá món (`expenseId`).
   * Số dư ví vì thế chỉ giảm phần khoản không đủ.
   */
  readonly bought?: { readonly date: ISODate; readonly expenseId: string; readonly moveId?: string };
}

export interface SavingsGoal {
  readonly id: string;
  readonly name: string;
  /** Đồng, số nguyên > 0. */
  readonly target: number;
  /** Hạn muốn đủ tiền (tuỳ chọn). */
  readonly deadline?: ISODate;
  readonly createdAt: ISODate;
  /**
   * Các món muốn mua (tuỳ chọn). Có món thì `target` = tổng giá các món (app tính và lưu sẵn vào `target`,
   * nên bản app chưa biết danh sách món vẫn hiện đúng mục tiêu).
   */
  readonly items?: readonly WishItem[];
}

export const itemsTotal = (items: readonly WishItem[]): number => items.reduce((a, x) => a + x.price, 0);

/** Bỏ món hỏng (tên trống, giá không phải số nguyên dương). */
export function cleanItems(raw: unknown): WishItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (x): x is WishItem => !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.name === 'string' && !!x.name.trim() && Number.isSafeInteger(x.price) && x.price > 0,
    )
    .map((x) => {
      const b = x.bought as unknown;
      if (b === undefined) return x;
      const ok = !!b && typeof b === 'object' && typeof (b as { date?: unknown }).date === 'string' && typeof (b as { expenseId?: unknown }).expenseId === 'string';
      if (ok) return x;
      const { bought: _b, ...rest } = x;
      return rest;
    });
}

/** id các lần rút gắn với món đã mua (không xoá lẻ được, phải bỏ tích món). */
export function purchaseMoveIds(goals: readonly SavingsGoal[]): Set<string> {
  const out = new Set<string>();
  for (const g of goals) for (const x of g.items ?? []) if (x.bought?.moveId) out.add(x.bought.moveId);
  return out;
}

export interface SavingsLine {
  readonly goal: SavingsGoal;
  /** Đã để dành, tiền còn trong khoản (đồng, ≥ 0 nếu dữ liệu đúng). */
  readonly saved: number;
  /** Tổng giá các món đã mua (đã tiêu khỏi khoản). Tiến độ = (saved + spent) / target. */
  readonly spent: number;
  /** % mục tiêu, làm tròn, có thể > 100. */
  readonly percent: number;
  readonly remaining: number;
  readonly done: boolean;
  /** Số tháng còn tới hạn (tính cả tháng này), null nếu không có hạn. */
  readonly monthsLeft: number | null;
  /** Mỗi tháng cần gửi thêm bao nhiêu để kịp hạn (null nếu không có hạn hoặc đã đủ). */
  readonly perMonth: number | null;
  readonly moves: readonly SavingMove[];
}

export const isSavingMove = (e: LedgerEntry): e is SavingMove => e.kind === 'saving';

/** Số tháng từ tháng `from` tới tháng `to`, tính cả hai đầu (tháng này = 1). Âm/0 nếu đã quá hạn. */
export function monthsBetween(from: MonthId, to: MonthId): number {
  const [y1, m1] = from.split('-').map(Number);
  const [y2, m2] = to.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
}

export function savedOf(ledger: readonly LedgerEntry[], goalId: string): number {
  let sum = 0;
  for (const e of ledger) if (e.kind === 'saving' && e.goalId === goalId) sum += e.amount;
  return sum;
}

export function savingsLines(goals: readonly SavingsGoal[], ledger: readonly LedgerEntry[], today: ISODate): SavingsLine[] {
  const thisMonth = today.slice(0, 7) as MonthId;
  return goals.map((goal) => {
    const moves = ledger.filter((e): e is SavingMove => e.kind === 'saving' && e.goalId === goal.id);
    const saved = moves.reduce((a, e) => a + e.amount, 0);
    const spent = (goal.items ?? []).reduce((a, x) => a + (x.bought ? x.price : 0), 0);
    const have = saved + spent;
    const remaining = Math.max(0, goal.target - have);
    const done = have >= goal.target;
    const monthsLeft = goal.deadline ? monthsBetween(thisMonth, goal.deadline.slice(0, 7) as MonthId) : null;
    const perMonth = monthsLeft === null || done ? null : Math.ceil(remaining / Math.max(1, monthsLeft) / 1000) * 1000;
    const percent = goal.target > 0 ? Math.round((Math.max(0, have) / goal.target) * 100) : 0;
    return { goal, saved, spent, percent, remaining, done, monthsLeft, perMonth, moves };
  });
}

/** Tổng tiền gửi vào (dương) và rút ra (dương) trong tháng m, mọi khoản tiết kiệm. */
export function savingsFlowOf(ledger: readonly LedgerEntry[], m: MonthId): { deposited: number; withdrawn: number } {
  let deposited = 0;
  let withdrawn = 0;
  for (const e of ledger) {
    if (e.kind !== 'saving' || e.monthId !== m) continue;
    if (e.amount > 0) deposited += e.amount;
    else withdrawn -= e.amount;
  }
  return { deposited, withdrawn };
}

/** Hạn hợp lệ: ISO date từ tháng này trở đi. */
export function deadlineOk(d: ISODate, today: ISODate): boolean {
  return d.slice(0, 7) >= today.slice(0, 7);
}

/** Chia tiền khi mua một món giá `price` từ khoản đang có `saved`: phần lấy từ khoản và phần thiếu lấy từ ví. */
export function buySplit(price: number, saved: number): { fromGoal: number; fromWallet: number } {
  const fromGoal = Math.max(0, Math.min(price, saved));
  return { fromGoal, fromWallet: price - fromGoal };
}
