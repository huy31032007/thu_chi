import type { MonthId } from '../../core/dates';
import { budgetId, type Budget } from '../../core/budget';
import { tagIdOf, withTags } from '../../core/tags';
import type { QuickExpense, Tag } from '../../core/types';
import type { Settings } from '../migrate';
import { EDU_TAG, getState, commit } from '../store';

export function updateSettings(patch: Partial<Settings>) {
  commit(null, (st) => ({ ...st, settings: { ...st.settings, ...patch } }));
}

// ───────────── Nhãn, phân tích tháng, tự trừ khoản đến hạn ─────────────

/**
 * Đổi tên nhãn → id, có xử lý id mồ côi (id đang gắn nhưng đã bị xoá khỏi danh sách chung): tên khớp id mồ côi thì giữ
 * nguyên id, không tạo lại nhãn; id mồ côi không còn trong danh sách tên thì bị gỡ.
 */
function resolveTags(list: readonly Tag[], current: readonly string[] | undefined, names: readonly string[]): { tags: Tag[]; ids: string[] } {
  const orphans = new Set((current ?? []).filter((x) => !list.some((t) => t.id === x)));
  let tags: Tag[] = [...list];
  const ids: string[] = [];
  for (const n of names) {
    const oid = tagIdOf(n);
    if (orphans.has(oid)) {
      if (!ids.includes(oid)) ids.push(oid);
      continue;
    }
    const w = withTags(tags, [n]);
    tags = w.tags;
    for (const id of w.ids) if (!ids.includes(id)) ids.push(id);
  }
  return { tags, ids };
}

/** Gắn danh sách nhãn (theo tên) cho một khoản kế hoạch; nhãn mới được thêm vào danh sách chung. */
export function setItemTags(m: MonthId, itemId: string, names: readonly string[]) {
  const md0 = getState().months[m];
  const cur = md0?.items.find((i) => i.id === itemId);
  if (!md0 || !cur) return;
  const ids0 = withTags([], names).ids;
  // Chỉ khi nhãn Giáo dục MỚI được thêm thì khoản chuyển sang chế độ theo buổi.
  const addsEdu = ids0.includes(EDU_TAG) && !cur.tags?.includes(EDU_TAG);
  const convert = addsEdu && ((cur.section === 'expense' && !cur.bySession) || (cur.section === 'income' && !cur.tracksEntries));
  commit(convert ? 'Đã gắn nhãn Giáo dục.' : null, (st) => {
    const md = st.months[m];
    const it = md?.items.find((i) => i.id === itemId);
    if (!md || !it) return st;
    const { tags, ids } = resolveTags(st.tags, it.tags, names);
    const sameTags = (it.tags ?? []).length === ids.length && ids.every((x, k) => it.tags![k] === x);
    const doConvert = convert && ids.includes(EDU_TAG);
    if (sameTags && !doConvert && tags.length === st.tags.length) return st;
    const items = md.items.map((i) => {
      if (i.id !== itemId) return i;
      const next = { ...i, tags: ids.length ? ids : undefined };
      if (!doConvert) return next;
      if (i.section === 'expense' && !i.bySession) return { ...next, bySession: true, quantity: 0, amount: 0, payNextMonth: true };
      if (i.section === 'income' && !i.tracksEntries) return { ...next, tracksEntries: true };
      return next;
    });
    const settings = ids.includes(EDU_TAG) && st.settings.eduDeleted ? { ...st.settings, eduDeleted: false } : st.settings;
    return { ...st, tags, settings, months: { ...st.months, [m]: { ...md, items } } };
  });
}

/** Đổi nhãn của một chi nhanh (chỉ bút toán chi); không đổi số dư. */
export function setQuickTags(entryId: string, names: readonly string[]): void {
  commit('Đã đổi nhãn.', (st) => {
    const idx = st.ledger.findIndex((e) => e.id === entryId && e.kind === 'expense');
    if (idx < 0) return st;
    const e = st.ledger[idx] as QuickExpense;
    const { tags, ids } = resolveTags(st.tags, e.tags, names);
    const same = (e.tags ?? []).length === ids.length && ids.every((x, k) => e.tags![k] === x);
    if (same && tags.length === st.tags.length) return st;
    const { tags: _old, ...rest } = e;
    const upd: QuickExpense = ids.length ? { ...rest, tags: ids } : rest;
    const ledger = st.ledger.slice();
    ledger[idx] = upd;
    const settings = ids.includes(EDU_TAG) && st.settings.eduDeleted ? { ...st.settings, eduDeleted: false } : st.settings;
    return { ...st, tags, ledger, settings };
  });
}

/** Tạo nhãn mới (không có tác dụng nếu đã tồn tại). Trả về id hoặc null nếu tên rỗng. */
export function addTag(name: string): string | null {
  const { ids } = withTags([], [name]);
  if (!ids.length) return null;
  const id = ids[0];
  if (getState().tags.some((t) => t.id === id)) return id;
  commit('Đã tạo nhãn.', (st) => {
    const settings = id === EDU_TAG && st.settings.eduDeleted ? { ...st.settings, eduDeleted: false } : st.settings;
    return { ...st, tags: withTags(st.tags, [name]).tags, settings };
  });
  return id;
}

/** Xoá một nhãn khỏi danh sách và khỏi mọi khoản đã gắn. */
export function deleteTag(id: string) {
  commit('Đã xoá nhãn.', (st) => {
    const strip = <T extends { tags?: readonly string[] }>(x: T): T => {
      if (!x.tags?.includes(id)) return x;
      const rest = x.tags.filter((t) => t !== id);
      const { tags: _t, ...others } = x;
      return (rest.length ? { ...others, tags: rest } : others) as T;
    };
    const months = Object.fromEntries(Object.entries(st.months).map(([k, md]) => [k, { ...md, items: md.items.map(strip) }]));
    const settings = id === EDU_TAG ? { ...st.settings, eduDeleted: true } : st.settings;
    return { ...st, tags: st.tags.filter((t) => t.id !== id), settings, months, ledger: st.ledger.map((e) => (e.kind === 'expense' ? strip(e) : e)) };
  });
}

export function saveAnalysis(m: MonthId, text: string) {
  const clean = text.trim().slice(0, 20000);
  if (!clean) return;
  commit('Đã lưu phân tích.', (st) => ({
    ...st,
    analyses: [...st.analyses.filter((a) => a.monthId !== m), { id: m, monthId: m, text: clean, at: new Date().toISOString() }],
  }));
}

export function deleteAnalysis(m: MonthId) {
  commit('Đã xoá phân tích.', (st) => ({ ...st, analyses: st.analyses.filter((a) => a.monthId !== m) }));
}

// ───────────── Ngân sách theo nhãn ─────────────

/** Đặt (hoặc sửa) hạn mức cho nhãn trong tháng m. Chỉ ghi bản của tháng m; tháng trước giữ nguyên. */
export function setBudget(m: MonthId, tagId: string, limit: number, isRecurring = true): string | null {
  if (!Number.isSafeInteger(limit) || limit <= 0) return 'Hạn mức phải lớn hơn 0';
  if (!getState().tags.some((t) => t.id === tagId)) return 'Nhãn không còn tồn tại';
  const b: Budget = { id: budgetId(m, tagId), tagId, month: m, limit, isRecurring };
  commit('Đã lưu ngân sách.', (st) => ({ ...st, budgets: [...st.budgets.filter((x) => x.id !== b.id), b] }));
  return null;
}

/** Xoá ngân sách của nhãn từ tháng m: ghi mốc "đã xoá" để dừng kế thừa. Không đụng nhãn hay giao dịch. */
export function deleteBudget(m: MonthId, tagId: string) {
  const b: Budget = { id: budgetId(m, tagId), tagId, month: m, limit: 0, isRecurring: false, removed: true };
  commit('Đã xoá ngân sách.', (st) => ({ ...st, budgets: [...st.budgets.filter((x) => x.id !== b.id), b] }));
}
