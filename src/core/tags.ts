// Nhãn (tag) do người dùng tự đặt, dùng dần: gõ `#ăn-uống` trong dòng chi nhanh hoặc chọn ở khoản kế hoạch.
// Id nhãn suy ra từ tên → hai máy cùng đặt một nhãn thì gộp thành một.

import type { Tag } from './types';

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

/** Tên nhãn gọn: bỏ # đầu, giữ dấu cách đơn, tối đa 24 ký tự. Rỗng nếu không còn gì. */
export function cleanTagName(raw: string): string {
  return raw
    .normalize('NFC')
    .trim()
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}_\s-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

export const tagIdOf = (name: string): string => 'tag:' + fold(cleanTagName(name)).replace(/\s+/g, '-');

export function makeTag(raw: string): Tag | null {
  const name = cleanTagName(raw);
  return name ? { id: tagIdOf(name), name } : null;
}

/** Tách các `#nhãn` khỏi một dòng gõ nhanh: trả dòng sạch + danh sách tên nhãn (không trùng). */
export function extractTags(text: string): { clean: string; names: string[] } {
  const names: string[] = [];
  const clean = text
    .normalize('NFC')
    .replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_m, sp: string, w: string) => {
      const n = cleanTagName(w);
      if (n && !names.some((x) => tagIdOf(x) === tagIdOf(n))) names.push(n);
      return sp;
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
  return { clean, names };
}

/** Thêm các nhãn chưa có vào danh sách (giữ thứ tự cũ). */
export function withTags(list: readonly Tag[], names: readonly string[]): { tags: Tag[]; ids: string[] } {
  const tags = [...list];
  const ids: string[] = [];
  for (const n of names) {
    const t = makeTag(n);
    if (!t) continue;
    if (!tags.some((x) => x.id === t.id)) tags.push(t);
    if (!ids.includes(t.id)) ids.push(t.id);
  }
  return { tags, ids };
}
