// Cân đối dòng tiền theo ngày (spec mục 3.7).

import { addDays, diffDays, dateInMonth, daysInMonth, ddmm, dayNum, monthOf, weekday, type ISODate, type MonthId } from './dates';
import type { MonthSummary } from './engine';
import type { Currency, Priority, PlanItem, WalletTag } from './types';

export interface Occurrence {
  /** `${monthId}:${itemId}:${index}` — giữ nguyên khi người dùng đổi ngày. */
  id: string;
  itemId: string;
  monthId: MonthId;
  label: string;
  section: 'income' | 'expense';
  expected: ISODate;
  /** expected + graceDays (ngày về muộn nhất của khoản thu). */
  latest: ISODate;
  amount: number;
  /** Gồm đệm tỷ giá: amount × (1 + fx%). */
  amountMax: number;
  /** Chỉ khoản thu theo buổi: số tiền của các buổi ĐÃ diễn ra (Thận trọng dùng số này). */
  amountSafe?: number;
  priority: Priority;
  autopay: boolean;
  account?: string;
  wallet?: WalletTag;
  currency: Currency;
  index: number;
  count: number;
  /** Ngày đã bị người dùng dời (gỡ hụt). */
  moved?: boolean;
}

export type OccState = 'done' | 'skipped';
export interface OccStatus {
  state: OccState;
  /** Số tiền thật (nếu khác kế hoạch). */
  amount?: number;
  at?: ISODate;
}
export type StatusMap = Record<string, OccStatus>;

/** Sinh các lần phát sinh dự kiến trong tháng từ kế hoạch. Khoản không có ngày bị bỏ qua. */
export function generateOccurrences(items: PlanItem[], monthId: MonthId): Occurrence[] {
  const out: Occurrence[] = [];
  for (const it of items) {
    if (it.section === 'allocation') continue;
    const section = it.section;
    const r = it.dateRule;
    const mk = (date: ISODate, amount: number, index: number, count: number, safe?: number): Occurrence => ({
      id: `${monthId}:${it.id}:${index}`,
      itemId: it.id,
      monthId,
      label: it.label,
      section,
      expected: date,
      latest: section === 'income' ? addDays(date, it.graceDays) : date,
      amount,
      amountSafe: safe,
      amountMax: section === 'expense' ? Math.round(amount * (1 + (it.fxBufferPct || 0) / 100)) : amount,
      priority: it.priority,
      autopay: it.autopay,
      account: it.account,
      wallet: it.wallet,
      currency: it.currency ?? 'VND',
      index,
      count,
    });
    // Thu theo buổi: chế độ Thận trọng chỉ tính các buổi đã diễn ra.
    const safe = section === 'income' && it.bySession ? it.unitAmount * (it.sessionsDone ?? 0) : undefined;
    if (r.kind === 'day') out.push(mk(dateInMonth(monthId, r.day), it.amount, 0, 1, safe));
    else if (r.kind === 'last_day') out.push(mk(dateInMonth(monthId, 31), it.amount, 0, 1, safe));
    else if (r.kind === 'weekly') {
      const dates: ISODate[] = [];
      for (let d = 1; d <= daysInMonth(monthId); d++) {
        const iso = dateInMonth(monthId, d);
        if (weekday(iso) === r.weekday) dates.push(iso);
      }
      const n = Math.max(1, Math.min(dates.length, Math.round(it.quantity) || 1));
      const per = it.quantity > 1 && Math.round(it.quantity) === it.quantity ? it.unitAmount : Math.round(it.amount / n);
      // Thu theo buổi hằng tuần: tiền các buổi đã dạy rải vào các lần sớm nhất (tổng = tiền đã dạy).
      let earned = safe;
      for (let k = 0; k < n; k++) {
        const amt = k === n - 1 ? it.amount - per * (n - 1) : per;
        const s = earned === undefined ? undefined : Math.max(0, Math.min(amt, earned));
        if (s !== undefined && earned !== undefined) earned -= s;
        out.push(mk(dates[k], amt, k, n, s));
      }
    }
  }
  return out.sort((a, b) => a.expected.localeCompare(b.expected));
}

/** Ghi đè ngày của từng lần phát sinh (occId → ngày mới). Giữ nguyên độ trễ của khoản thu. */
export type DateOverrides = Readonly<Record<string, ISODate>>;

export function applyOverrides(occ: readonly Occurrence[], overrides: DateOverrides): Occurrence[] {
  return occ.map((o) => {
    const d = overrides[o.id];
    if (!d) return o;
    const grace = Math.max(0, diffDays(o.latest, o.expected));
    return { ...o, expected: d, latest: addDays(d, grace), moved: true };
  });
}

export type Mode = 'normal' | 'safe';

export interface ForecastEvent {
  occ: Occurrence;
  date: ISODate;
  /** Dương = tiền vào, âm = tiền ra. */
  signed: number;
  late: boolean;
}

export interface ForecastDay {
  date: ISODate;
  start: number;
  end: number;
  /** Số dư thấp nhất trong ngày (Thận trọng: trừ tiền ra trước rồi mới cộng tiền vào). */
  min: number;
  low: boolean;
  events: ForecastEvent[];
}

/** Số tiền vào dùng khi dự phóng: Thận trọng chỉ tính các buổi đã dạy với khoản thu theo buổi. */
export function incomeAmount(o: Occurrence, mode: Mode): number {
  return mode === 'safe' && o.amountSafe !== undefined ? o.amountSafe : o.amount;
}

/** Số tiền nhận mặc định khi đánh dấu "đã nhận": theo buổi thì tiền các buổi đã dạy (nếu có), còn lại theo kế hoạch. */
export function receivedAmountOf(o: Occurrence): number {
  return o.section === 'income' && o.amountSafe !== undefined && o.amountSafe > 0 ? o.amountSafe : o.amount;
}

export function isPending(o: Occurrence, status: StatusMap): boolean {
  return !status[o.id];
}

/** Ngày dùng để tính: khoản chi quá hạn chưa trả → hôm nay; khoản thu trễ → ngày mai. */
export function effectiveDate(o: Occurrence, today: ISODate, mode: Mode): { date: ISODate; late: boolean } {
  if (o.section === 'expense') return { date: o.expected < today ? today : o.expected, late: o.expected < today };
  const d = mode === 'safe' ? o.latest : o.expected;
  if (d < today) return { date: addDays(today, 1), late: true };
  return { date: d, late: o.latest < today };
}

export interface ForecastInput {
  balance: number;
  today: ISODate;
  occurrences: Occurrence[];
  status: StatusMap;
  mode: Mode;
  days: number;
  floor: number;
  /**
   * Tiền đang giữ trong các ngân sách linh hoạt (đã được chia nhưng chưa tiêu).
   * Coi như đã hứa chi: một ngày "dưới mức giữ lại" khi min − held < floor.
   */
  held?: number;
}

/** Dự phóng số dư cuối từng ngày từ hôm nay. */
export function forecast(inp: ForecastInput): ForecastDay[] {
  const pending = inp.occurrences.filter((o) => isPending(o, inp.status));
  const byDate = new Map<ISODate, ForecastEvent[]>();
  for (const o of pending) {
    const { date, late } = effectiveDate(o, inp.today, inp.mode);
    const ev: ForecastEvent = { occ: o, date, late, signed: o.section === 'income' ? incomeAmount(o, inp.mode) : -o.amountMax };
    const list = byDate.get(date) ?? [];
    list.push(ev);
    byDate.set(date, list);
  }
  const out: ForecastDay[] = [];
  let run = inp.balance;
  for (let i = 0; i < inp.days; i++) {
    const date = addDays(inp.today, i);
    const events = (byDate.get(date) ?? []).sort((a, b) => a.signed - b.signed);
    const outs = events.filter((e) => e.signed < 0).reduce((s, e) => s + e.signed, 0);
    const ins = events.filter((e) => e.signed > 0).reduce((s, e) => s + e.signed, 0);
    const start = run;
    const end = start + outs + ins;
    const min = inp.mode === 'safe' ? Math.min(start, start + outs) : Math.min(start, end);
    run = end;
    out.push({ date, start, end, min, low: min - (inp.held ?? 0) < inp.floor, events });
  }
  return out;
}

export interface SafeToSpend {
  /** Tiêu được hôm nay (có thể âm = đang thiếu). */
  safe: number;
  /** Tiền đã giữ cho khoản sắp trả. */
  reserved: number;
  /** Tiền đang giữ trong ngân sách linh hoạt. */
  held: number;
  /** Ngày số dư chạm đáy (ràng buộc con số trên). */
  bindingDate?: ISODate;
}

/**
 * Tiêu được hôm nay = số tiền lớn nhất có thể tiêu hôm nay mà không ngày nào sau đó
 * tụt dưới mức giữ lại (dùng dự phóng Thận trọng). Tương đương spec 3.7d:
 * số dư − tiền giữ cho P0/P1 tới kỳ thu kế tiếp − mức giữ lại.
 */
export function safeToSpend(days: readonly ForecastDay[], balance: number, floor: number, held = 0): SafeToSpend {
  let lowest = balance;
  let bindingDate: ISODate | undefined;
  for (const d of days) {
    if (d.min < lowest) {
      lowest = d.min;
      bindingDate = d.date;
    }
  }
  const safe = lowest - floor - held;
  const reserved = Math.max(0, balance - lowest);
  return { safe, reserved, held, bindingDate };
}

export interface Shortfall {
  /** Ngày đầu tiên của đợt hụt. */
  date: ISODate;
  /** Ngày cuối cùng của đợt hụt (liên tiếp). */
  end: ISODate;
  shortBy: number;
  /** Số dư khả dụng thấp nhất trong đợt hụt (đã trừ tiền đang giữ). */
  lowest: number;
  /** Khoản thu thường về trước ngày này nhưng có thể về muộn hơn. */
  riskyIncome?: Occurrence;
}

export function findShortfalls(
  days: readonly ForecastDay[],
  floor: number,
  occurrences: readonly Occurrence[],
  status: StatusMap,
  held = 0,
): Shortfall[] {
  const out: Shortfall[] = [];
  let inRun = false;
  for (const d of days) {
    if (d.low && !inRun) {
      const riskyIncome = occurrences.find(
        (o) => o.section === 'income' && !status[o.id] && o.expected <= d.date && o.latest >= d.date,
      );
      out.push({ date: d.date, end: d.date, shortBy: floor + held - d.min, lowest: d.min - held, riskyIncome });
    } else if (d.low && inRun) {
      const last = out[out.length - 1];
      last.shortBy = Math.max(last.shortBy, floor + held - d.min);
      last.lowest = Math.min(last.lowest, d.min - held);
      last.end = d.date;
    }
    inRun = d.low;
  }
  return out;
}

export function lateIncomes(occurrences: Occurrence[], status: StatusMap, today: ISODate): Occurrence[] {
  return occurrences.filter((o) => o.section === 'income' && !status[o.id] && o.latest < today);
}

// ───────────── Chia khoản tiền vừa nhận (spec 3.7b) ─────────────

export type SplitKind = 'bill' | 'buffer' | 'alloc' | 'stocks' | 'keep';
export interface SplitRow {
  key: string;
  kind: SplitKind;
  label: string;
  sub: string;
  amount: number;
}

export interface SplitResult {
  rows: SplitRow[];
  /** Tiền chưa giao việc, để lại trong ví. */
  leftover: number;
  nextInflow?: Occurrence;
  windowEnd?: ISODate;
  /** Các khoản linh hoạt/đầu tư đang chờ khoản thu sau. */
  waiting: string[];
}

export interface SplitInput {
  inflow: Occurrence;
  received: number;
  /** Số dư trước khi nhận khoản này. */
  balanceBefore: number;
  floor: number;
  today: ISODate;
  /** Mọi lần phát sinh trong tầm nhìn (tháng này + tháng sau). */
  occurrences: Occurrence[];
  status: StatusMap;
  items: PlanItem[];
  summary: MonthSummary;
  /** Đã chia trong tháng: key ("buffer", "stocks", "alloc:<id>") → đồng. */
  allocDone: Record<string, number>;
}

const PRIORITY_TEXT: Record<number, string> = { 0: 'bắt buộc', 1: 'thiết yếu', 2: 'không bắt buộc', 3: 'đầu tư' };

/**
 * Thuật toán tham lam theo hạn:
 * 1–2. Che các khoản P0 rồi P1 đến hạn trước ngày về muộn nhất của khoản thu kế tiếp
 *      (số dư sẵn có trên mức giữ lại che khoản sớm nhất trước).
 * 3.   Quỹ dự phòng theo phần đã chia trong kế hoạch.
 * 4.   Khoản linh hoạt (người yêu, đi chơi) theo tỷ lệ kế hoạch.
 * 5.   Chứng khoán chỉ khi đây là khoản thu cuối của tháng
 *      hoặc mọi khoản chi còn lại của tháng đã đủ tiền.
 */
export function splitInflow(inp: SplitInput): SplitResult {
  const { inflow, today } = inp;
  let R = inp.received;
  const rows: SplitRow[] = [];
  const pending = inp.occurrences.filter((o) => isPending(o, inp.status) && o.id !== inflow.id);

  const nextInflow = pending
    .filter((o) => o.section === 'income')
    .map((o) => ({ o, d: effectiveDate(o, today, 'safe').date }))
    .sort((a, b) => a.d.localeCompare(b.d))[0];
  const windowEnd = nextInflow?.d;

  const bills = pending
    .filter((o) => o.section === 'expense')
    .map((o) => ({ o, d: effectiveDate(o, today, 'safe').date }))
    .filter((x) => !windowEnd || x.d <= windowEnd)
    .sort((a, b) => a.o.priority - b.o.priority || a.d.localeCompare(b.d) || Number(b.o.autopay) - Number(a.o.autopay));

  // Số dư sẵn có (trên mức giữ lại) che khoản sớm nhất trước.
  let pool = Math.max(0, inp.balanceBefore - inp.floor);
  const byDate = [...bills].sort((a, b) => a.d.localeCompare(b.d));
  const coveredByPool = new Map<string, number>();
  for (const b of byDate) {
    const c = Math.min(pool, b.o.amountMax);
    pool -= c;
    coveredByPool.set(b.o.id, c);
  }

  const billRows = new Map<string, SplitRow>();
  for (const b of bills) {
    if (R <= 0) break;
    const need = b.o.amountMax - (coveredByPool.get(b.o.id) ?? 0);
    if (need <= 0) continue;
    const take = Math.min(need, R);
    R -= take;
    const key = `bill:${b.o.itemId}`;
    const ex = billRows.get(key);
    if (ex) {
      ex.amount += take;
      ex.sub = `Đến ${ddmm(b.d)}, ${PRIORITY_TEXT[b.o.priority]}`;
    } else {
      const row: SplitRow = {
        key,
        kind: 'bill',
        label: b.o.label,
        sub: `Đến hạn ${ddmm(b.d)}, ${PRIORITY_TEXT[b.o.priority]}`,
        amount: take,
      };
      billRows.set(key, row);
      rows.push(row);
    }
  }

  const waiting: string[] = [];

  // Quỹ dự phòng
  const bufferLeft = Math.max(0, inp.summary.split.buffer - (inp.allocDone['buffer'] ?? 0));
  if (bufferLeft > 0) {
    if (R > 0) {
      const take = Math.min(bufferLeft, R);
      R -= take;
      rows.push({ key: 'buffer', kind: 'buffer', label: 'Quỹ dự phòng', sub: 'Phần còn lại', amount: take });
    } else waiting.push('quỹ dự phòng');
  }

  // Khoản linh hoạt theo tỷ lệ
  const flex = inp.items
    .filter((i) => i.section === 'allocation' && !i.isRemainder)
    .map((i) => ({ i, left: Math.max(0, (inp.summary.allocations[i.id] ?? 0) - (inp.allocDone[`alloc:${i.id}`] ?? 0)) }))
    .filter((x) => x.left > 0);
  const flexTotal = flex.reduce((s, x) => s + x.left, 0);
  if (flexTotal > 0 && R > 0) {
    const pot = Math.min(R, flexTotal);
    let given = 0;
    flex.forEach((x, idx) => {
      const take = idx === flex.length - 1 ? pot - given : Math.floor((pot * x.left) / flexTotal / 1000) * 1000;
      given += take;
      if (take > 0) rows.push({ key: `alloc:${x.i.id}`, kind: 'alloc', label: x.i.label, sub: PRIORITY_TEXT[x.i.priority] ?? 'linh hoạt', amount: take });
    });
    R -= pot;
  }
  for (const x of flex) if (!rows.some((r) => r.key === `alloc:${x.i.id}`)) waiting.push(x.i.label.toLowerCase());

  // Chứng khoán
  const stocksLeft = Math.max(0, inp.summary.split.stocks - (inp.allocDone['stocks'] ?? 0));
  if (stocksLeft > 0) {
    const month = inflow.monthId;
    const moreIncomeThisMonth = pending.some((o) => o.section === 'income' && o.monthId === month);
    const laterBills = pending
      .filter((o) => o.section === 'expense' && o.monthId === month)
      .filter((o) => !bills.some((b) => b.o.id === o.id))
      .reduce((s, o) => s + o.amountMax, 0);
    const free = moreIncomeThisMonth ? R - laterBills : R;
    const take = Math.min(stocksLeft, Math.max(0, free));
    if (take > 0) {
      R -= take;
      rows.push({ key: 'stocks', kind: 'stocks', label: 'Chứng khoán', sub: 'Chuyển cuối cùng', amount: take });
    } else waiting.unshift('chứng khoán');
  }

  if (R > 0) rows.push({ key: 'keep', kind: 'keep', label: 'Giữ trong ví', sub: 'Chưa giao việc', amount: R });

  return { rows, leftover: R, nextInflow: nextInflow?.o, windowEnd, waiting };
}

/** Câu chữ cho dòng "chờ": "Chứng khoán, đi chơi và người yêu chờ đến khi nhận tiền dạy thêm ngày 30." */
export function waitingText(r: SplitResult): string | null {
  if (!r.waiting.length) return null;
  const names = r.waiting.map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : w));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} và ${names[names.length - 1]}`;
  if (r.nextInflow && r.windowEnd) {
    return `${list} chờ đến khi nhận tiền ${r.nextInflow.label.toLowerCase()} ngày ${dayNum(r.windowEnd)}.`;
  }
  return `${list} chờ khoản thu sau.`;
}

/** Gom lần phát sinh của tháng này và tháng sau (dùng kế hoạch tháng này nếu tháng sau chưa có). */
export function occurrencesForHorizon(
  monthId: MonthId,
  itemsFor: (m: MonthId) => PlanItem[] | undefined,
  nextMonthId: MonthId,
): Occurrence[] {
  const cur = itemsFor(monthId) ?? [];
  const next = itemsFor(nextMonthId) ?? cur;
  return [...generateOccurrences(cur, monthId), ...generateOccurrences(next, nextMonthId)];
}

export { monthOf };
