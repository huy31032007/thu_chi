// Ngày dạng chuỗi ISO "YYYY-MM-DD", tính bằng UTC để không lệch múi giờ.

export type ISODate = string;
export type MonthId = string; // "2026-12"

const pad = (n: number) => String(n).padStart(2, '0');

export function toISO(d: Date): ISODate {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function fromISO(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** Ngày hôm nay theo giờ Việt Nam (UTC+7). */
export function todayVN(now: Date = new Date()): ISODate {
  return toISO(new Date(now.getTime() + 7 * 3600_000));
}

export function addDays(s: ISODate, n: number): ISODate {
  const d = fromISO(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toISO(d);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((fromISO(a).getTime() - fromISO(b).getTime()) / 86_400_000);
}

export function monthOf(s: ISODate): MonthId {
  return s.slice(0, 7);
}

export function daysInMonth(m: MonthId): number {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

export function dateInMonth(m: MonthId, day: number): ISODate {
  return `${m}-${pad(Math.min(Math.max(1, day), daysInMonth(m)))}`;
}

export function addMonths(m: MonthId, n: number): MonthId {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function weekday(s: ISODate): number {
  return fromISO(s).getUTCDay();
}

/** "2026-12-05" → "05/12" */
export function ddmm(s: ISODate): string {
  return `${s.slice(8, 10)}/${s.slice(5, 7)}`;
}

export function dayNum(s: ISODate): number {
  return Number(s.slice(8, 10));
}

export const WEEKDAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export const WEEKDAY_LONG = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

/** "Thứ Hai, 30 tháng 11" */
export function longDate(s: ISODate): string {
  return `${WEEKDAY_LONG[weekday(s)]}, ${dayNum(s)} tháng ${Number(s.slice(5, 7))}`;
}

export function monthNum(m: MonthId): number {
  return Number(m.slice(5, 7));
}
