// DeficitSimulator: khi dự phóng có ngày tụt dưới mức giữ lại, thử từng cách gỡ và
// trả về tối đa 2 cách khả thi nhất kèm số dư thấp nhất sau khi áp dụng.

import {
  applyOverrides,
  effectiveDate,
  findShortfalls,
  forecast,
  type ForecastDay,
  type ForecastInput,
  type Shortfall,
} from './cashflow';
import { addDays, type ISODate } from './dates';

export interface DeficitFix {
  kind: 'postpone';
  occId: string;
  label: string;
  amount: number;
  from: ISODate;
  to: ISODate;
  /** Số dư khả dụng thấp nhất trong đợt hụt đầu tiên sau khi áp dụng. */
  newLowest: number;
  resolves: boolean;
}

export interface DeficitInput {
  forecast: ForecastInput;
}

export interface DeficitReport {
  shortfall: Shortfall | null;
  lowest: number;
  fixes: DeficitFix[];
}

/** Số dư khả dụng thấp nhất trong khoảng [from, to]. */
const lowestIn = (days: readonly ForecastDay[], from: ISODate, to: ISODate) =>
  days.reduce((m, d) => (d.date >= from && d.date <= to ? Math.min(m, d.min) : m), Infinity);

/** Gợi ý gỡ hụt: dời khoản không bắt buộc qua kỳ thu kế tiếp. */
export function suggestDeficitFixes(inp: DeficitInput, maxFixes = 2): DeficitReport {
  const f = inp.forecast;
  const days = forecast(f);
  const shortfall = findShortfalls(days, f.floor, f.occurrences, f.status)[0] ?? null;
  if (!shortfall) return { shortfall: null, lowest: days.reduce((m, d) => Math.min(m, d.min), Infinity), fixes: [] };
  // Đánh giá trên đợt hụt đầu tiên: đó là việc cần gỡ trước.
  const lowest = shortfall.lowest;

  const fixes: DeficitFix[] = [];

  // Dời một khoản không bắt buộc (không phải P0, không tự trừ thẻ) sang sau kỳ thu kế tiếp.
  const pending = f.occurrences.filter((o) => !f.status[o.id]);
  const nextIncome = pending
    .filter((o) => o.section === 'income')
    .map((o) => effectiveDate(o, f.today, f.mode).date)
    .filter((d) => d >= shortfall.date)
    .sort()[0];
  if (nextIncome) {
    const to = addDays(nextIncome, 1);
    for (const o of pending) {
      if (o.section !== 'expense' || o.priority === 0 || o.autopay) continue;
      const from = effectiveDate(o, f.today, f.mode).date;
      if (from > shortfall.date) continue;
      const moved = forecast({ ...f, occurrences: applyOverrides(f.occurrences, { [o.id]: to }) });
      const newLowest = lowestIn(moved, shortfall.date, shortfall.end);
      if (newLowest <= lowest) continue;
      fixes.push({ kind: 'postpone', occId: o.id, label: o.label, amount: o.amountMax, from, to, newLowest, resolves: newLowest >= f.floor });
    }
  }

  // Ưu tiên cách gỡ hết; rồi số dư sau gỡ cao hơn.
  fixes.sort((a, b) => Number(b.resolves) - Number(a.resolves) || b.newLowest - a.newLowest);
  return { shortfall, lowest, fixes: fixes.slice(0, maxFixes) };
}
