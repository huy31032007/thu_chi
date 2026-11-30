import { fold } from '../money';
import type { Section } from '../types';
import { parseLine, type ParseOptions } from './line';

export interface NoteItem {
  section: Section;
  sourceText: string;
  label: string;
  unitAmount: number;
  quantity: number;
  amount: number;
}

export interface ParsedNote {
  items: NoteItem[];
  /** Dòng tổng/kết quả bị bỏ qua (app tự tính lại). */
  skipped: string[];
  /** Dòng không hiểu được. */
  errors: { line: string; message: string }[];
}

const HEADERS: Record<string, Section> = {
  thu: 'income',
  'thu nhap': 'income',
  'tien vao': 'income',
  chi: 'expense',
  'chi tieu': 'expense',
  'chi phai tra': 'expense',
  'tien ra': 'expense',
  'phan bo': 'allocation',
  chia: 'allocation',
  'chia phan con lai': 'allocation',
  'phan con lai': 'allocation',
};

function headerOf(line: string): Section | null {
  const k = fold(line).replace(/[:\s]+$/, '').replace(/^[→>\-\s]+/, '');
  return HEADERS[k] ?? null;
}

/**
 * Dán nguyên ghi chú Notes → danh sách khoản kế hoạch.
 * - Chưa có tiêu đề nào: mặc định là Chi (ghi chú gốc mở đầu bằng các khoản chi).
 * - Dòng "thu" / "chi" / "phân bổ" đổi nhóm.
 * - Dòng tổng ("tổng …", "còn lại …", dòng chỉ có phép tính) bị bỏ qua.
 * - Sau dòng "còn lại", các khoản tiếp theo thuộc nhóm Phân bổ.
 */
export function parseNote(text: string, opts: ParseOptions = {}): ParsedNote {
  const out: ParsedNote = { items: [], skipped: [], errors: [] };
  let section: Section = 'expense';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const h = headerOf(line);
    if (h) {
      section = h;
      continue;
    }
    const p = parseLine(line, opts);
    const head = fold(p.rawLabel);
    if (/^(tong|con lai|du)\b/.test(head) || (!p.ok && p.error === 'missing_label')) {
      out.skipped.push(line);
      if (/^(con lai|du)\b/.test(head)) section = 'allocation';
      continue;
    }
    if (!p.ok) {
      out.errors.push({ line, message: p.message });
      continue;
    }
    out.items.push({
      section,
      sourceText: line.replace(/\s*=.*$/, ''),
      label: p.label,
      unitAmount: p.unitAmount,
      quantity: p.quantity,
      amount: p.amount,
    });
  }
  return out;
}
