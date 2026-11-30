import { classify } from './classify';
import type { NoteItem } from './parser/note';
import type { PlanItem } from './types';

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
