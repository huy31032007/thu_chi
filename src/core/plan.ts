import { classify } from './classify';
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

export const GROUP_INCOME_FIXED = 'thu-co-dinh';
export const GROUP_EXPENSE_FIXED = 'chi-co-dinh';
export const GROUP_EXPENSE_EXTRA = 'chi-them';

export const DEFAULT_GROUPS: readonly PlanGroup[] = [
  { id: GROUP_INCOME_FIXED, section: 'income', name: 'Các khoản thu cố định' },
  { id: GROUP_EXPENSE_FIXED, section: 'expense', name: 'Các khoản chi cố định' },
  { id: GROUP_EXPENSE_EXTRA, section: 'expense', name: 'Các khoản chi tiêu thêm' },
];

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
  if (it.groupId) return it;
  return { ...it, groupId: it.section === 'income' ? GROUP_INCOME_FIXED : GROUP_EXPENSE_FIXED };
}

/** Viết lại dòng nguồn từ tên, số tiền mỗi lần và số lần, vd "xăng 130k×4". */
export function composeSource(label: string, unitAmount: number, quantity: number): string {
  const money = unitAmount % 1000 === 0 ? `${unitAmount / 1000}k` : `${unitAmount}đ`;
  return quantity === 1 ? `${label} ${money}` : `${label} ${money}×${quantity}`;
}
