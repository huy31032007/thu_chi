// Ngân sách theo nhãn + tỷ lệ Chi/Thu. Hàm thuần: KHÔNG lưu "đã chi" — luôn tính lại từ giao dịch.

import type { ISODate, MonthId } from './dates';
import { evalExpr } from './parser/expr';

/** Hạn mức chi cho một nhãn trong một tháng. id = `${month}:${tagId}` → mỗi nhãn tối đa 1 ngân sách/tháng. */
export interface Budget {
  readonly id: string;
  readonly tagId: string;
  readonly month: MonthId;
  /** Đồng, số nguyên > 0 (0 chỉ dùng cho mốc "đã xoá"). */
  readonly limit: number;
  /** Tự áp dụng sang các tháng sau cho tới khi đặt riêng hoặc xoá. */
  readonly isRecurring: boolean;
  /** Mốc "đã xoá" từ tháng này: dừng kế thừa từ tháng trước, không xoá nhãn hay giao dịch. */
  readonly removed?: boolean;
}

export const budgetId = (month: MonthId, tagId: string) => `${month}:${tagId}`;

/** Một lần tiền chi thật trong tháng (khoản kế hoạch đã trả hoặc chi nhanh), kèm nhãn của nó. */
export interface SpendTxn {
  readonly id: string;
  readonly label: string;
  readonly amount: number;
  readonly date?: ISODate;
  readonly source: 'plan' | 'quick';
  readonly tags: readonly string[];
}

export interface EffectiveBudget extends Budget {
  /** true = kế thừa từ tháng trước (chưa đặt riêng cho tháng này). */
  readonly inherited: boolean;
}

/**
 * Ngân sách có hiệu lực của tháng m: với mỗi nhãn còn tồn tại, lấy bản ghi gần nhất có month ≤ m.
 * Bản ghi của chính tháng m → dùng (trừ khi là mốc xoá). Bản ghi tháng trước → chỉ dùng khi isRecurring.
 */
export function effectiveBudgets(all: readonly Budget[], m: MonthId, tagIds: readonly string[]): EffectiveBudget[] {
  const alive = new Set(tagIds);
  const latest = new Map<string, Budget>();
  for (const b of all) {
    if (!alive.has(b.tagId) || b.month > m) continue;
    const cur = latest.get(b.tagId);
    if (!cur || b.month > cur.month) latest.set(b.tagId, b);
  }
  const out: EffectiveBudget[] = [];
  for (const b of latest.values()) {
    if (b.removed || !(b.limit > 0)) continue;
    if (b.month === m) out.push({ ...b, inherited: false });
    else if (b.isRecurring) out.push({ ...b, inherited: true });
  }
  return out;
}

export type Level = 'ok' | 'warn' | 'over';

export interface BudgetLine {
  readonly budget: EffectiveBudget;
  readonly spent: number;
  readonly remaining: number;
  readonly percent: number;
  readonly level: Level;
  readonly txns: SpendTxn[];
}

/** < 75% an toàn · 75–99% sắp chạm · ≥ 100% vượt. */
export const budgetLevel = (percent: number): Level => (percent >= 100 ? 'over' : percent >= 75 ? 'warn' : 'ok');

/** Số liệu từng ngân sách, xếp % cao nhất lên đầu (cùng % thì theo tên nhãn để ổn định). */
export function budgetLines(budgets: readonly EffectiveBudget[], txns: readonly SpendTxn[], nameOf: (tagId: string) => string = (x) => x): BudgetLine[] {
  return budgets
    .map((budget) => {
      const mine = txns.filter((t) => t.tags.includes(budget.tagId));
      const spent = mine.reduce((a, t) => a + t.amount, 0);
      const percent = budget.limit > 0 ? Math.round((spent / budget.limit) * 100) : 0;
      return { budget, spent, remaining: budget.limit - spent, percent, level: budgetLevel(percent), txns: mine };
    })
    .sort((a, b) => b.percent - a.percent || nameOf(a.budget.tagId).localeCompare(nameOf(b.budget.tagId), 'vi'));
}

export interface OutsideBudget {
  /** Tổng chi của giao dịch không thuộc nhãn nào có ngân sách (kể cả giao dịch không nhãn). */
  readonly total: number;
  /** Theo từng nhãn chưa có ngân sách ('' = không nhãn). Một giao dịch nhiều nhãn được liệt kê ở mỗi nhãn. */
  readonly byTag: readonly { tagId: string; amount: number; count: number }[];
  readonly txns: SpendTxn[];
}

export function outsideBudget(budgetTagIds: readonly string[], txns: readonly SpendTxn[]): OutsideBudget {
  const covered = new Set(budgetTagIds);
  const outside = txns.filter((t) => !t.tags.some((id) => covered.has(id)));
  const by = new Map<string, { amount: number; count: number }>();
  for (const t of outside) {
    for (const id of t.tags.length ? t.tags : ['']) {
      const cur = by.get(id) ?? { amount: 0, count: 0 };
      by.set(id, { amount: cur.amount + t.amount, count: cur.count + 1 });
    }
  }
  return {
    total: outside.reduce((a, t) => a + t.amount, 0),
    byTag: [...by].map(([tagId, v]) => ({ tagId, ...v })).sort((a, b) => b.amount - a.amount),
    txns: outside,
  };
}

export interface TagSpend {
  /** '' = giao dịch không nhãn. */
  readonly tagId: string;
  readonly amount: number;
  readonly count: number;
  readonly txns: SpendTxn[];
}

/**
 * Tổng đã chi theo từng nhãn (cả nhãn có và chưa có ngân sách), nhiều nhất lên đầu.
 * Một giao dịch nhiều nhãn được tính ở MỖI nhãn nên tổng các nhãn có thể lớn hơn tổng chi; giao dịch không nhãn nằm ở '' .
 */
export function spendByTag(txns: readonly SpendTxn[]): TagSpend[] {
  const by = new Map<string, SpendTxn[]>();
  for (const t of txns) for (const id of t.tags.length ? t.tags : ['']) by.set(id, [...(by.get(id) ?? []), t]);
  return [...by]
    .map(([tagId, list]) => ({ tagId, amount: list.reduce((a, t) => a + t.amount, 0), count: list.length, txns: list }))
    .sort((a, b) => b.amount - a.amount || a.tagId.localeCompare(b.tagId));
}

export interface IncomeRatio {
  /** % chi trên thu (1 chữ số thập phân); null khi chưa có thu mà đã có chi. */
  readonly percent: number | null;
  /** Bề rộng thanh, 0–100. */
  readonly bar: number;
  readonly level: Level;
  readonly label: string;
}

/** < 70% an toàn · 70–90% cần chú ý · > 90% cảnh báo bội chi. */
export function incomeRatio(totalIncome: number, totalExpense: number): IncomeRatio {
  if (totalIncome > 0) {
    const percent = Math.round((totalExpense / totalIncome) * 1000) / 10;
    const level: Level = percent > 90 ? 'over' : percent >= 70 ? 'warn' : 'ok';
    return { percent, bar: Math.min(100, percent), level, label: `Đã chi ${fmtPct(percent)} trên tổng thu nhập` };
  }
  if (totalExpense > 0) return { percent: null, bar: 100, level: 'over', label: 'Chưa có nguồn thu' };
  return { percent: 0, bar: 0, level: 'ok', label: 'Đã chi 0% trên tổng thu nhập' };
}

export const fmtPct = (p: number) => `${String(p).replace('.', ',')}%`;

/**
 * Đọc hạn mức người dùng gõ: "500.000" / "500,000" (phân tách nghìn) → 500.000đ; "500k", "1tr", "1tr5" → như app;
 * số trơn nhỏ (vd "500") hiểu theo đơn vị nghìn, số trơn lớn (≥ 10.000) hiểu là đồng. Không nhận số âm hay 0.
 */
export function parseLimit(text: string): number | null {
  const t = text.trim().replace(/\s+/g, '').replace(/đ$/i, '');
  if (!t || t.startsWith('-') || t.startsWith('−')) return null;
  let v: number | null = null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) v = Number(t.replace(/[.,]/g, ''));
  else if (/^\d+$/.test(t)) {
    const n = Number(t);
    v = n >= 10_000 ? n : n * 1000;
  } else {
    try {
      v = evalExpr(t, 1000).amount;
    } catch {
      v = null;
    }
  }
  return v !== null && Number.isSafeInteger(Math.round(v)) && Math.round(v) > 0 ? Math.round(v) : null;
}
