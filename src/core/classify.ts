import { fold } from './money';
import type { CutKey, DateRule, Priority, Section } from './types';

export interface Classification {
  priority: Priority;
  cutKey?: CutKey;
  isRemainder: boolean;
  autopay: boolean;
  dateRule: DateRule;
  graceDays: number;
  /** true nếu ngày là ví dụ (người dùng cần điền ngày thật). */
  dateIsGuess: boolean;
}

/** So khớp nguyên từ/cụm từ (không dấu, chữ thường). */
const has = (label: string, words: string[]) => {
  const f = ` ${fold(label).replace(/[^a-z0-9]+/g, ' ')} `;
  return words.some((w) => f.includes(` ${w} `));
};

/**
 * Đoán bậc ưu tiên, nhóm cắt và ngày VÍ DỤ theo nhãn.
 * Ngày lấy từ bảng thiết kế (mục 3.7h) — chỉ là giả định, người dùng sửa trong bảng sửa dòng.
 */
export function classify(label: string, section: Section): Classification {
  const base: Classification = {
    priority: section === 'allocation' ? 2 : 1,
    isRemainder: false,
    autopay: false,
    dateRule: { kind: 'none' },
    graceDays: 0,
    dateIsGuess: false,
  };
  const guessDay = (day: number, grace = 0): Partial<Classification> => ({
    dateRule: { kind: 'day', day },
    graceDays: grace,
    dateIsGuess: true,
  });

  if (has(label, ['ckhoan', 'chung khoan', 'co phieu', 'dau tu', 'ck'])) {
    return { ...base, priority: 3, cutKey: 'stocks', isRemainder: section === 'allocation' };
  }
  if (has(label, ['ngy', 'nguoi yeu', 'ny'])) return { ...base, priority: 2, cutKey: 'partner' };
  if (has(label, ['di choi', 'an choi', 'choi'])) return { ...base, priority: 2, cutKey: 'fun' };

  if (section === 'income') {
    if (has(label, ['bo cho', 'me cho', 'bo me'])) return { ...base, priority: 0, ...guessDay(5, 3) };
    if (has(label, ['di lam', 'luong'])) return { ...base, priority: 0, ...guessDay(15, 3) };
    if (has(label, ['day them', 'gia su'])) return { ...base, priority: 0, ...guessDay(30, 0) };
    return base;
  }
  if (section === 'expense') {
    if (has(label, ['claude', 'chatgpt'])) return { ...base, priority: 0, autopay: true, ...guessDay(2) };
    if (has(label, ['icloud'])) return { ...base, priority: 0, autopay: true, ...guessDay(8) };
    if (has(label, ['music', 'spotify', 'netflix', 'youtube'])) return { ...base, priority: 0, autopay: true, ...guessDay(18) };
    if (has(label, ['hoc phi'])) return { ...base, priority: 0, ...guessDay(10) };
    if (has(label, ['quy'])) return { ...base, priority: 0, ...guessDay(1) };
    if (has(label, ['xang'])) {
      return { ...base, priority: 1, dateRule: { kind: 'weekly', weekday: 1 }, dateIsGuess: true };
    }
  }
  return base;
}

const EDU_WORDS = ['hoc phi', 'day them', 'day hoc', 'di hoc', 'gia su', 'hoc them', 'khoa hoc', 'giao duc', 'lop hoc'];

/** Nhãn thuộc nhóm giáo dục (dạy hoặc học)? So khớp không dấu, theo từ. */
export function isEducationLabel(label: string): boolean {
  return has(label, EDU_WORDS);
}
