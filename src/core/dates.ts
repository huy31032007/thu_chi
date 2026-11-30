// Ngày lịch thuần (LocalDate) dạng "YYYY-MM-DD", tính bằng số ngày nguyên kể từ 1970-01-01.
// Không dùng Date để cộng trừ ngày → không bao giờ lệch múi giờ (UTC+7) hay giờ mùa hè.
// Thuật toán chuyển đổi: Howard Hinnant, "chrono-Compatible Low-Level Date Algorithms".

export type ISODate = string;
export type MonthId = string; // "2026-12"
export type EpochDay = number;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonthOf(y: number, m: number): number {
  return m === 2 ? (isLeapYear(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31;
}

/** (năm, tháng, ngày) → số ngày kể từ 1970-01-01. */
export function daysFromCivil(y: number, m: number, d: number): EpochDay {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Số ngày → (năm, tháng, ngày). */
export function civilFromDays(z: EpochDay): [number, number, number] {
  z += 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [era * 400 + yoe + (m <= 2 ? 1 : 0), m, d];
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidISO(s: string): boolean {
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonthOf(y, mo);
}

export function toEpoch(s: ISODate): EpochDay {
  return daysFromCivil(Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10)));
}

export function fromEpoch(n: EpochDay): ISODate {
  const [y, m, d] = civilFromDays(n);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Ngày hôm nay theo giờ Việt Nam (UTC+7, không có giờ mùa hè). */
export function todayVN(nowMs: number = Date.now()): ISODate {
  return fromEpoch(Math.floor((nowMs + 7 * 3_600_000) / 86_400_000));
}

export function addDays(s: ISODate, n: number): ISODate {
  return fromEpoch(toEpoch(s) + n);
}

/** a − b tính bằng ngày. */
export function diffDays(a: ISODate, b: ISODate): number {
  return toEpoch(a) - toEpoch(b);
}

export function monthOf(s: ISODate): MonthId {
  return s.slice(0, 7);
}

export function daysInMonth(m: MonthId): number {
  return daysInMonthOf(Number(m.slice(0, 4)), Number(m.slice(5, 7)));
}

/** Ngày thứ `day` của tháng, kẹp vào ngày cuối tháng (31 → 28/29/30). */
export function dateInMonth(m: MonthId, day: number): ISODate {
  return `${m}-${pad(Math.min(Math.max(1, Math.trunc(day)), daysInMonth(m)))}`;
}

export function addMonths(m: MonthId, n: number): MonthId {
  const total = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n;
  return `${pad(Math.floor(total / 12), 4)}-${pad((((total % 12) + 12) % 12) + 1)}`;
}

/** 0 = Chủ Nhật … 6 = Thứ Bảy. 1970-01-01 là Thứ Năm. */
export function weekday(s: ISODate): number {
  return (((toEpoch(s) + 4) % 7) + 7) % 7;
}

export function lastDayOf(m: MonthId): ISODate {
  return dateInMonth(m, 31);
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

/** "Tháng 11, 2026" */
export function monthTitle(m: MonthId): string {
  return `Tháng ${monthNum(m)}, ${m.slice(0, 4)}`;
}

export function minDate(a: ISODate, b: ISODate): ISODate {
  return a < b ? a : b;
}

export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a > b ? a : b;
}
