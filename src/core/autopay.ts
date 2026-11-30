// AutoPayGuard: cảnh báo sớm các khoản thẻ tự trừ sắp tới (gồm đệm tỷ giá USD).

import { effectiveDate, type Occurrence, type StatusMap } from './cashflow';
import { addDays, type ISODate } from './dates';
import type { WalletTag } from './types';

export interface AutoPayLine {
  occ: Occurrence;
  date: ISODate;
  /** Số tiền cần có trên thẻ (đã gồm đệm tỷ giá). */
  amount: number;
  fxBuffer: number;
}

export interface AutoPayAlert {
  total: number;
  /** Phần đệm tỷ giá trong total. */
  fxBuffer: number;
  lines: AutoPayLine[];
  byWallet: Partial<Record<WalletTag | 'other', number>>;
  firstDate: ISODate;
  /** Số còn thiếu so với tiền khả dụng (0 nếu đủ). */
  shortBy: number;
}

export interface AutoPayInput {
  occurrences: readonly Occurrence[];
  status: StatusMap;
  today: ISODate;
  /** Tiền có thể dùng để trả (vd số dư − mức giữ lại). Bỏ qua nếu không cần so. */
  available?: number;
}

/** Tổng tiền thẻ tự trừ trong `lookaheadDays` ngày tới (tính cả hôm nay và khoản quá hạn chưa trả). */
export function computeUpcomingAutoPayAlert(inp: AutoPayInput, lookaheadDays = 3): AutoPayAlert | null {
  const until = addDays(inp.today, lookaheadDays);
  const lines: AutoPayLine[] = inp.occurrences
    .filter((o) => o.section === 'expense' && o.autopay && !inp.status[o.id])
    .map((o) => ({ o, date: effectiveDate(o, inp.today, 'safe').date }))
    .filter((x) => x.date <= until)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ o, date }) => ({ occ: o, date, amount: o.amountMax, fxBuffer: o.amountMax - o.amount }));
  if (!lines.length) return null;
  const byWallet: AutoPayAlert['byWallet'] = {};
  for (const l of lines) {
    const k = l.occ.wallet ?? 'other';
    byWallet[k] = (byWallet[k] ?? 0) + l.amount;
  }
  const total = lines.reduce((s, l) => s + l.amount, 0);
  return {
    total,
    fxBuffer: lines.reduce((s, l) => s + l.fxBuffer, 0),
    lines,
    byWallet,
    firstDate: lines[0].date,
    shortBy: inp.available === undefined ? 0 : Math.max(0, total - inp.available),
  };
}
