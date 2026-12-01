import { classify, isEducationLabel } from './classify';
import type { NoteItem } from './parser/note';
import type { PlanGroup, PlanItem } from './types';

export function newId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** Tạo khoản kế hoạch từ một dòng đã parse, kèm đoán ưu tiên/ngày. */
export function makePlanItem(n: NoteItem, id: string = newId()): PlanItem {
  const c = classify(n.label, n.section);
  return {
    id,
    section: n.section,
    sourceText: n.sourceText,
    label: n.label,
    unitAmount: n.unitAmount,
    quantity: n.quantity,
    amount: n.amount,
    priority: c.priority,
    isRemainder: c.isRemainder,
    cutKey: c.cutKey,
    dateRule: c.dateRule,
    graceDays: c.graceDays,
    autopay: c.autopay,
    wallet: c.autopay ? 'card' : undefined,
    currency: 'VND',
    fxBufferPct: 0,
    dateIsGuess: c.dateIsGuess,
  };
}

/** Đảm bảo chỉ có tối đa 1 khoản hứng dư (giữ khoản đầu tiên). */
export function normalizeRemainder(items: PlanItem[]): PlanItem[] {
  let seen = false;
  return items.map((it) => {
    if (!it.isRemainder) return it;
    if (it.section !== 'allocation' || seen) return { ...it, isRemainder: false };
    seen = true;
    return it;
  });
}

/** Chép kế hoạch sang tháng mới: id mới, giữ cấu hình ngày/ưu tiên. */
export function copyPlan(items: PlanItem[], idGen: () => string = newId): PlanItem[] {
  return items.map((it) => ({ ...it, id: idGen() }));
}

// ───────────── Thư mục Thu / Chi ─────────────

/** Thư mục thu giáo dục của bản cũ (nay thay bằng buổi con của khoản thu); giữ hằng để dữ liệu cũ vẫn nhận diện được. */
export const GROUP_INCOME_EDU = 'thu-giao-duc';
export const GROUP_EXPENSE_EDU = 'chi-giao-duc';
export const GROUP_INCOME_FIXED = 'thu-co-dinh';
export const GROUP_EXPENSE_FIXED = 'chi-co-dinh';
export const GROUP_EXPENSE_EXTRA = 'chi-them';

export const DEFAULT_GROUPS: readonly PlanGroup[] = [
  { id: GROUP_INCOME_FIXED, section: 'income', name: 'Các khoản thu cố định' },
  { id: GROUP_EXPENSE_EDU, section: 'expense', name: 'Giáo dục (đi học)' },
  { id: GROUP_EXPENSE_FIXED, section: 'expense', name: 'Các khoản chi cố định' },
  { id: GROUP_EXPENSE_EXTRA, section: 'expense', name: 'Các khoản chi tiêu thêm' },
];

export const isEduGroup = (id: string) => id === GROUP_INCOME_EDU || id === GROUP_EXPENSE_EDU;

/** Thêm thư mục Giáo dục (đi học) nếu thiếu, lên đầu nhóm Chi. Giữ nguyên thư mục và thứ tự của người dùng. */
export function withEducationGroups(groups: readonly PlanGroup[]): PlanGroup[] {
  const out = [...groups];
  for (const def of DEFAULT_GROUPS.filter((g) => g.id === GROUP_EXPENSE_EDU)) {
    if (out.some((g) => g.id === def.id)) continue;
    const first = out.findIndex((g) => g.section === def.section);
    out.splice(first < 0 ? out.length : first, 0, { ...def });
  }
  return out;
}

/** Thư mục của tháng; tháng chưa có thì dùng bộ mặc định. */
export function groupsOrDefault(groups: readonly PlanGroup[] | undefined): PlanGroup[] {
  return groups && groups.length ? [...groups] : DEFAULT_GROUPS.map((g) => ({ ...g }));
}

/** Thư mục mà khoản đang nằm (khoản lạc thư mục → thư mục đầu tiên của nhóm). */
export function groupIdOf(it: PlanItem, groups: readonly PlanGroup[]): string | undefined {
  if (it.section === 'allocation') return undefined;
  if (it.groupId && groups.some((g) => g.id === it.groupId && g.section === it.section)) return it.groupId;
  return groups.find((g) => g.section === it.section)?.id;
}

/**
 * Bỏ phần "Linh hoạt": khoản phân bổ thường (không phải khoản hứng dư) chuyển thành
 * khoản chi trong "Các khoản chi tiêu thêm". Khoản Thu/Chi chưa có thư mục được gán thư mục mặc định.
 */
export function toGrouped(it: PlanItem): PlanItem {
  if (it.section === 'allocation') {
    if (it.isRemainder) return it;
    return {
      ...it,
      section: 'expense',
      groupId: GROUP_EXPENSE_EXTRA,
      priority: 2,
      cutKey: undefined,
      dateRule: { kind: 'none' },
      dateIsGuess: false,
    };
  }
  if (it.groupId) return autoSession(it);
  const edu = isEducationLabel(it.label);
  const gid = it.section === 'income' ? GROUP_INCOME_FIXED : edu ? GROUP_EXPENSE_EDU : GROUP_EXPENSE_FIXED;
  return autoSession({ ...it, groupId: gid });
}

/** Khoản CHI nằm trong thư mục Giáo dục và có nhiều buổi ("160x4") → tự tính theo buổi (chỉ khi chưa chọn). Khoản thu có buổi con (dạy kèm...) dùng `ItemEntry`. */
export function autoSession(it: PlanItem): PlanItem {
  if (it.section !== 'expense' || it.bySession !== undefined || !it.groupId || !isEduGroup(it.groupId)) return it;
  return Number.isInteger(it.quantity) && it.quantity > 1 ? { ...it, bySession: true } : it;
}

/** Viết lại dòng nguồn từ tên, số tiền mỗi lần và số lần, vd "xăng 130k×4". */
export function composeSource(label: string, unitAmount: number, quantity: number): string {
  const money = unitAmount % 1000 === 0 ? `${unitAmount / 1000}k` : `${unitAmount}đ`;
  return quantity === 1 ? `${label} ${money}` : `${label} ${money}×${quantity}`;
}
