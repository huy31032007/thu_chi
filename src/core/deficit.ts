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
import type { EnvelopeStatus } from './ledger';
import type { CutKey } from './types';

export type DeficitFix =
  | {
      kind: 'cut';
      itemId: string;
      label: string;
      cutKey?: CutKey;
      amount: number;
      /** Số dư khả dụng thấp nhất trong đợt hụt đầu tiên sau khi áp dụng. */
      newLowest: number;
      resolves: boolean;
    }
  | {
      kind: 'postpone';
      occId: string;
      label: string;
      amount: number;
      from: ISODate;
      to: ISODate;
      newLowest: number;
      resolves: boolean;
    };

export interface DeficitInput {
  /** Đầu vào dự phóng; `held` là tổng tiền đang giữ trong ngân sách linh hoạt. */
  forecast: ForecastInput;
  envelopes: readonly EnvelopeStatus[];
  cutOrder: readonly CutKey[];
}

export interface DeficitReport {
  shortfall: Shortfall | null;
  lowest: number;
  fixes: DeficitFix[];
}

/** Số dư khả dụng thấp nhất trong khoảng [from, to]. */
const lowestIn = (days: readonly ForecastDay[], held: number, from: ISODate, to: ISODate) =>
  days.reduce((m, d) => (d.date >= from && d.date <= to ? Math.min(m, d.min - held) : m), Infinity);

/** Gợi ý gỡ hụt: cắt ngân sách linh hoạt theo thứ tự cắt, hoặc dời khoản không bắt buộc qua kỳ thu kế tiếp. */
export function suggestDeficitFixes(inp: DeficitInput, maxFixes = 2): DeficitReport {
  const f = inp.forecast;
  const held = f.held ?? 0;
  const days = forecast(f);
  const shortfall = findShortfalls(days, f.floor, f.occurrences, f.status, held)[0] ?? null;
  if (!shortfall) return { shortfall: null, lowest: days.reduce((m, d) => Math.min(m, d.min - held), Infinity), fixes: [] };
  // Đánh giá trên đợt hụt đầu tiên: đó là việc cần gỡ trước.
  const lowest = shortfall.lowest;

  const fixes: DeficitFix[] = [];

  // 1) Bỏ bớt tiền đang giữ trong ngân sách linh hoạt, theo thứ tự cắt trong Cài đặt.
  const rank = (k?: CutKey) => (k ? inp.cutOrder.indexOf(k) : inp.cutOrder.length);
  const envs = inp.envelopes.filter((e) => e.held > 0).sort((a, b) => rank(a.cutKey) - rank(b.cutKey));
  const need = Math.max(0, f.floor - lowest);
  for (const e of envs) {
    const amount = Math.min(e.held, need);
    const newLowest = lowest + amount;
    fixes.push({ kind: 'cut', itemId: e.itemId, label: e.label, cutKey: e.cutKey, amount, newLowest, resolves: newLowest >= f.floor });
  }

  // 2) Dời một khoản không bắt buộc (không phải P0, không tự trừ thẻ) sang sau kỳ thu kế tiếp.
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
      const newLowest = lowestIn(moved, held, shortfall.date, shortfall.end);
      if (newLowest <= lowest) continue;
      fixes.push({ kind: 'postpone', occId: o.id, label: o.label, amount: o.amountMax, from, to, newLowest, resolves: newLowest >= f.floor });
    }
  }

  // Ưu tiên cách gỡ hết; sau đó cắt (theo ý người dùng) trước dời; rồi số dư sau gỡ cao hơn.
  fixes.sort(
    (a, b) =>
      Number(b.resolves) - Number(a.resolves) ||
      (a.kind === b.kind ? 0 : a.kind === 'cut' ? -1 : 1) ||
      b.newLowest - a.newLowest,
  );
  return { shortfall, lowest, fixes: fixes.slice(0, maxFixes) };
}
