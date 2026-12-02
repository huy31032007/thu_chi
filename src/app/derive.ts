// Trạng thái dẫn xuất, ghi nhớ (memoize) theo tham chiếu state bất biến + hôm nay + chế độ.
// Đóng/mở sheet hay chuyển tab không làm state đổi tham chiếu → không tính lại.

import { computeUpcomingAutoPayAlert, type AutoPayAlert } from '../core/autopay';
import {
  applyOverrides,
  findShortfalls,
  forecast,
  generateOccurrences,
  lateIncomes,
  safeToSpend,
  type ForecastDay,
  type Mode,
  type Occurrence,
  type SafeToSpend,
  type Shortfall,
} from '../core/cashflow';
import { addMonths, monthOf, type ISODate, type MonthId } from '../core/dates';
import { suggestDeficitFixes, type DeficitReport } from '../core/deficit';
import { computeMonth, type MonthSummary } from '../core/engine';
import { envelopeStatus, totalHeld, type EnvelopeStatus } from '../core/ledger';
import { applyEntries } from '../core/entries';
import { applySessions, sessionsDoneMap } from '../core/sessions';
import type { PlanItem } from '../core/types';
import type { AppState } from './migrate';

const cache = new WeakMap<AppState, Map<string, unknown>>();

function memo<T>(s: AppState, key: string, fn: () => T): T {
  let m = cache.get(s);
  if (!m) {
    m = new Map();
    cache.set(s, m);
  }
  if (m.has(key)) return m.get(key) as T;
  const v = fn();
  m.set(key, v);
  return v;
}

export const HORIZON_DAYS = 45;

/** Kế hoạch dùng cho tháng m: của chính tháng đó, nếu chưa có thì tháng gần nhất trước đó. */
export function effectiveItems(s: AppState, m: MonthId): PlanItem[] {
  return memo(s, `items:${m}`, () => {
    let base: PlanItem[];
    if (s.months[m]?.items.length) base = s.months[m].items;
    else {
      const ids = Object.keys(s.months)
        .filter((k) => k < m && s.months[k].items.length)
        .sort();
      base = ids.length ? s.months[ids[ids.length - 1]].items : [];
    }
    // Khoản chi theo buổi (đi học): tiền tự nhảy lên theo số buổi đã ghi trong tháng.
    // Khoản thu có buổi con: tiền = tổng các buổi con của tháng.
    return applyEntries(applySessions(base, sessionsDoneMap(s.sessions, m)), s.entries, m);
  });
}

export function summaryOf(s: AppState, m: MonthId): MonthSummary {
  return memo(s, `sum:${m}`, () =>
    computeMonth(effectiveItems(s, m), {
      cutOrder: s.settings.cutOrder,
    }),
  );
}

/** Lần phát sinh của một tháng (đã áp dụng dời ngày). */
export function monthOccurrences(s: AppState, m: MonthId): Occurrence[] {
  return memo(s, `occ:${m}`, () => applyOverrides(generateOccurrences(effectiveItems(s, m), m), s.overrides));
}

/** Lần phát sinh từ tháng của `t` tới 3 tháng sau (đủ cho 45 ngày và xem lịch tháng sau). */
export function horizonOccurrences(s: AppState, t: ISODate): Occurrence[] {
  const m0 = monthOf(t);
  return memo(s, `hor:${m0}`, () => [0, 1, 2, 3].flatMap((k) => monthOccurrences(s, addMonths(m0, k))));
}

/** Tiền đã chia vào từng ngân sách linh hoạt trong tháng (theo bảng chia của các khoản thu). */
export function fundedFor(s: AppState, m: MonthId, excludeOcc?: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const sp of Object.values(s.splits)) {
    if (sp.monthId !== m || sp.inflowOccId === excludeOcc) continue;
    for (const r of sp.rows) {
      if (r.kind === 'alloc') {
        const id = r.key.slice('alloc:'.length);
        out[id] = (out[id] ?? 0) + r.amount;
      }
    }
  }
  return out;
}

/** Đã chia trong tháng theo khoá bảng chia ("stocks", "alloc:<id>"). */
export function allocDoneFor(s: AppState, m: MonthId, excludeOcc?: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const sp of Object.values(s.splits)) {
    if (sp.monthId !== m || sp.inflowOccId === excludeOcc) continue;
    for (const r of sp.rows) {
      if (r.kind === 'bill' || r.kind === 'keep') continue;
      // Hàng chứng khoán (kể cả hàng 'buffer' cũ đã gộp vào chứng khoán) cùng tính vào khoá "stocks".
      const k = r.kind === 'stocks' ? 'stocks' : r.key;
      out[k] = (out[k] ?? 0) + r.amount;
    }
  }
  return out;
}

export function envelopesOf(s: AppState, m: MonthId): EnvelopeStatus[] {
  return memo(s, `env:${m}`, () => envelopeStatus(effectiveItems(s, m), summaryOf(s, m), s.ledger, m, fundedFor(s, m)));
}

export interface TodayView {
  occ: Occurrence[];
  days: ForecastDay[];
  held: number;
  sts: SafeToSpend;
  shortfalls: Shortfall[];
  late: Occurrence[];
  autopay: AutoPayAlert | null;
  envelopes: EnvelopeStatus[];
  summary: MonthSummary;
}

export function forecastDays(s: AppState, t: ISODate, mode: Mode, days = HORIZON_DAYS): ForecastDay[] {
  return memo(s, `fc:${t}:${mode}:${days}`, () => {
    const held = totalHeld(envelopesOf(s, monthOf(t)));
    return forecast({
      balance: s.balance,
      today: t,
      occurrences: horizonOccurrences(s, t),
      status: s.status,
      mode,
      days,
      floor: s.settings.floor,
      held,
    });
  });
}

export function todayView(s: AppState, t: ISODate): TodayView {
  return memo(s, `today:${t}`, () => {
    const m = monthOf(t);
    const occ = horizonOccurrences(s, t);
    const envelopes = envelopesOf(s, m);
    const held = totalHeld(envelopes);
    const days = forecastDays(s, t, 'safe');
    const sts = safeToSpend(occ, s.status, t, s.balance, s.settings.floor, held);
    const summary = summaryOf(s, m);
    return {
      occ,
      days,
      held,
      sts,
      shortfalls: findShortfalls(days, s.settings.floor, occ, s.status, held),
      late: lateIncomes(occ, s.status, t),
      autopay: computeUpcomingAutoPayAlert({ occurrences: occ, status: s.status, today: t, available: Math.max(0, s.balance - s.settings.floor) }, 3),
      envelopes,
      summary,
    };
  });
}

export function deficitReport(s: AppState, t: ISODate): DeficitReport {
  return memo(s, `def:${t}`, () => {
    const v = todayView(s, t);
    return suggestDeficitFixes({
      forecast: {
        balance: s.balance,
        today: t,
        occurrences: v.occ,
        status: s.status,
        mode: 'safe',
        days: HORIZON_DAYS,
        floor: s.settings.floor,
        held: v.held,
      },
      envelopes: v.envelopes,
      cutOrder: s.settings.cutOrder,
    });
  });
}

/** Tiền đã chi / đã nhận của một khoản trong tháng: các dấu `m:id:<n>` đã tích, cộng buổi đã nhận nếu là khoản thu. */
export function paidOfItem(s: AppState, m: MonthId, itemId: string): number {
  const prefix = `${m}:${itemId}:`;
  let sum = 0;
  for (const [k, st] of Object.entries(s.status)) {
    if (!k.startsWith(prefix) || st?.state !== 'done' || typeof st.amount !== 'number') continue;
    if (/^\d+$/.test(k.slice(prefix.length))) sum += st.amount;
  }
  const it = effectiveItems(s, m).find((i) => i.id === itemId);
  if (it?.section === 'income') for (const e of s.entries) if (e.monthId === m && e.itemId === itemId && e.received) sum += e.amount;
  return sum;
}

/** Tổng tiền đã chi (section=expense) hoặc đã nhận (income) trong tháng, theo các dấu đã đánh dấu. */
export function paidOf(s: AppState, m: MonthId, section: 'income' | 'expense'): number {
  let sum = 0;
  for (const it of effectiveItems(s, m)) if (it.section === section) sum += paidOfItem(s, m, it.id);
  // Chi nhanh cũng là tiền đã chi.
  if (section === 'expense') for (const e of s.ledger) if (e.kind === 'expense' && e.monthId === m) sum += e.amount;
  return sum;
}
