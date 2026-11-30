import { describe, expect, it } from 'vitest';
import {
  addDays, addMonths, civilFromDays, dateInMonth, daysFromCivil, daysInMonth, diffDays,
  fromEpoch, isValidISO, monthTitle, toEpoch, todayVN, weekday,
} from '../src/core/dates';

describe('LocalDate engine (số ngày nguyên, không dùng Date)', () => {
  it('khứ hồi epoch ↔ ngày cho 400 năm', () => {
    for (let z = daysFromCivil(1900, 1, 1); z < daysFromCivil(2300, 1, 1); z += 37) {
      const [y, m, d] = civilFromDays(z);
      expect(daysFromCivil(y, m, d)).toBe(z);
    }
    expect(toEpoch('1970-01-01')).toBe(0);
    expect(fromEpoch(0)).toBe('1970-01-01');
  });

  it('kẹp ngày cuối tháng: 31 → 28/29/30', () => {
    expect(dateInMonth('2027-02', 31)).toBe('2027-02-28');
    expect(dateInMonth('2028-02', 31)).toBe('2028-02-29');
    expect(dateInMonth('2100-02', 29)).toBe('2100-02-28'); // 2100 không nhuận
    expect(dateInMonth('2000-02', 30)).toBe('2000-02-29'); // 2000 nhuận
    expect(dateInMonth('2026-04', 31)).toBe('2026-04-30');
    expect(dateInMonth('2026-12', 31)).toBe('2026-12-31');
    expect(daysInMonth('2026-11')).toBe(30);
  });

  it('cộng ngày qua tháng/năm, chênh lệch ngày', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(diffDays('2027-01-08', '2026-12-30')).toBe(9);
  });

  it('cộng tháng, kể cả số âm', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-03', -15)).toBe('2024-12');
    expect(monthTitle('2026-11')).toBe('Tháng 11, 2026');
  });

  it('thứ trong tuần', () => {
    expect(weekday('2026-11-30')).toBe(1); // Thứ Hai
    expect(weekday('1970-01-01')).toBe(4); // Thứ Năm
    expect(weekday('1969-12-28')).toBe(0); // ngày âm vẫn đúng
  });

  it('hôm nay theo giờ Việt Nam: 23:30 UTC = sáng hôm sau ở VN', () => {
    expect(todayVN(Date.UTC(2026, 10, 30, 23, 30))).toBe('2026-12-01');
    expect(todayVN(Date.UTC(2026, 10, 30, 16, 59))).toBe('2026-11-30');
    expect(todayVN(Date.UTC(2026, 10, 30, 17, 0))).toBe('2026-12-01');
  });

  it('kiểm tra chuỗi ngày hợp lệ (dùng cho ?today=)', () => {
    expect(isValidISO('2026-12-01')).toBe(true);
    expect(isValidISO('2027-02-29')).toBe(false);
    expect(isValidISO('2026-13-01')).toBe(false);
    expect(isValidISO('2026-1-01')).toBe(false);
  });
});
