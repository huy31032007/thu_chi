import { isValidISO, monthOf, type ISODate } from '../../core/dates';
import { newId } from '../../core/plan';
import { makeQuickExpense } from '../../core/ledger';
import { buySplit, cleanItems, purchaseMoveIds, itemsTotal, savedOf, type SavingsGoal, type WishItem } from '../../core/savings';
import type { SavingMove } from '../../core/types';
import { addEntry, commit, getState, removeEntries } from '../store';

// ───────────── Khoản tiết kiệm ─────────────

const cleanName = (x: string) => x.replace(/\s+/g, ' ').trim().slice(0, 60);

export interface GoalInput {
  name: string;
  /** Bỏ qua khi có `items`: mục tiêu = tổng giá các món. */
  target: number;
  deadline?: ISODate;
  /** Món muốn mua (tên + giá). Rỗng/không có = nhập mục tiêu tay. */
  items?: readonly WishItem[];
}

/** Chuẩn hoá: món sạch (tên gọn), và mục tiêu = tổng giá món nếu có món. */
function normalize(i: GoalInput): GoalInput & { items: WishItem[] } {
  const items = cleanItems(i.items ?? []).map((x) => ({ ...x, name: cleanName(x.name) }));
  return { ...i, items, target: items.length ? itemsTotal(items) : i.target };
}

function check(i: GoalInput, today: ISODate): string | null {
  if (!cleanName(i.name)) return 'Nhập tên khoản tiết kiệm, vd Mua xe';
  if (!Number.isSafeInteger(i.target) || i.target <= 0) return 'Số tiền mục tiêu phải lớn hơn 0';
  if (i.deadline !== undefined && (!isValidISO(i.deadline) || i.deadline.slice(0, 7) < today.slice(0, 7))) return 'Hạn phải từ tháng này trở đi';
  return null;
}

/** Tạo khoản tiết kiệm. `firstDeposit` > 0 → gửi luôn số đó (trừ vào số dư). Trả về lỗi hoặc null. */
export function addSavingsGoal(input: GoalInput, today: ISODate, firstDeposit = 0): string | null {
  const i = normalize(input);
  const err = check(i, today);
  if (err) return err;
  if (!Number.isSafeInteger(firstDeposit) || firstDeposit < 0) return 'Số tiền gửi trước không đúng';
  const goal: SavingsGoal = { id: newId(), name: cleanName(i.name), target: i.target, createdAt: today, ...(i.deadline ? { deadline: i.deadline } : {}), ...(i.items.length ? { items: i.items } : {}) };
  commit(`Đã tạo khoản tiết kiệm ${goal.name}.`, (st) => {
    const next = { ...st, savings: [...st.savings, goal] };
    return firstDeposit > 0 ? addEntry(next, move(goal.id, firstDeposit, today)) : next;
  });
  return null;
}

/** Sửa tên / mục tiêu / hạn. Không đụng tiền đã gửi. */
export function updateSavingsGoal(id: string, input: GoalInput, today: ISODate): string | null {
  const i = normalize(input);
  const cur = getState().savings.find((g) => g.id === id);
  if (!cur) return 'Khoản tiết kiệm không còn tồn tại';
  // Hạn cũ đã qua mà người dùng giữ nguyên thì vẫn cho lưu.
  const err = check({ ...i, deadline: i.deadline === cur.deadline ? undefined : i.deadline }, today);
  if (err) return err;
  const { deadline: _d, items: _it, ...rest } = cur;
  const goal: SavingsGoal = { ...rest, name: cleanName(i.name), target: i.target, ...(i.deadline ? { deadline: i.deadline } : {}), ...(i.items.length ? { items: i.items } : {}) };
  commit('Đã lưu khoản tiết kiệm.', (st) => ({ ...st, savings: st.savings.map((g) => (g.id === id ? goal : g)) }));
  return null;
}

function move(goalId: string, amount: number, date: ISODate, note?: string): SavingMove {
  const n = note?.replace(/\s+/g, ' ').trim().slice(0, 100);
  return { kind: 'saving', id: newId(), date, monthId: monthOf(date), goalId, amount, ...(n ? { note: n } : {}) };
}

/** Gửi thêm vào khoản tiết kiệm: số dư ví chi tiêu giảm `amount`. */
export function depositSaving(goalId: string, amount: number, date: ISODate, note?: string): string | null {
  const goal = getState().savings.find((g) => g.id === goalId);
  if (!goal) return 'Khoản tiết kiệm không còn tồn tại';
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'Số tiền phải lớn hơn 0';
  if (!isValidISO(date)) return 'Chọn ngày hợp lệ';
  commit(`Đã gửi vào ${goal.name}.`, (st) => addEntry(st, move(goalId, amount, date, note)));
  return null;
}

/** Rút ra khỏi khoản tiết kiệm (không quá số đã để dành): số dư ví chi tiêu tăng `amount`. */
export function withdrawSaving(goalId: string, amount: number, date: ISODate, note?: string): string | null {
  const s = getState();
  const goal = s.savings.find((g) => g.id === goalId);
  if (!goal) return 'Khoản tiết kiệm không còn tồn tại';
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'Số tiền phải lớn hơn 0';
  if (!isValidISO(date)) return 'Chọn ngày hợp lệ';
  if (amount > savedOf(s.ledger, goalId)) return 'Số rút lớn hơn số đã để dành';
  commit(`Đã rút từ ${goal.name}.`, (st) => addEntry(st, move(goalId, -amount, date, note)));
  return null;
}

/** Xoá một lần gửi/rút ghi nhầm (số dư trả lại như trước lần đó). */
export function deleteSavingMove(id: string) {
  const e = getState().ledger.find((x) => x.id === id);
  if (!e || e.kind !== 'saving') return;
  // Lần rút lúc mua món: bỏ tích món đó thay vì xoá lẻ (tránh món vẫn "đã mua" mà tiền đã về).
  if (purchaseMoveIds(getState().savings).has(id)) return;
  commit(e.amount > 0 ? 'Đã xoá lần gửi.' : 'Đã xoá lần rút.', (st) => removeEntries(st, (x) => x.id === id));
}

/**
 * Xoá khoản tiết kiệm. Tiền còn trong khoản được rút hết về số dư (ghi thành một lần rút, ngày `today`),
 * lịch sử gửi/rút giữ nguyên nên số dư và sổ các tháng trước không đổi.
 */
export function deleteSavingsGoal(id: string, today: ISODate) {
  const s = getState();
  const goal = s.savings.find((g) => g.id === id);
  if (!goal) return;
  const left = savedOf(s.ledger, id);
  commit(`Đã xoá khoản tiết kiệm ${goal.name}.`, (st) => {
    const next = { ...st, savings: st.savings.filter((g) => g.id !== id) };
    return left > 0 ? addEntry(next, move(id, -left, today, `xoá khoản ${goal.name}`)) : next;
  });
}

/**
 * Tích "đã mua" một món: rút phần có trong khoản (lần rút ghi "mua <món>") và ghi một khoản chi đủ giá món.
 * Khoản không đủ tiền thì phần thiếu trừ vào số dư ví.
 */
export function buyWishItem(goalId: string, itemId: string, date: ISODate): string | null {
  const s = getState();
  const goal = s.savings.find((g) => g.id === goalId);
  const item = goal?.items?.find((x) => x.id === itemId);
  if (!goal || !item) return 'Món này không còn trong khoản';
  if (item.bought) return 'Món này đã đánh dấu đã mua';
  if (!isValidISO(date)) return 'Chọn ngày hợp lệ';
  const { fromGoal } = buySplit(item.price, savedOf(s.ledger, goalId));
  const mv = fromGoal > 0 ? move(goalId, -fromGoal, date, `mua ${item.name}`) : null;
  const exp = makeQuickExpense({ id: newId(), date, amount: item.price, label: item.name, sourceText: `${item.name} (tiết kiệm: ${goal.name})` });
  const bought = { date, expenseId: exp.id, ...(mv ? { moveId: mv.id } : {}) };
  commit(`Đã mua ${item.name}.`, (st) => {
    let next = { ...st, savings: st.savings.map((g) => (g.id !== goalId ? g : { ...g, items: (g.items ?? []).map((x) => (x.id === itemId ? { ...x, bought } : x)) })) };
    if (mv) next = addEntry(next, mv);
    return addEntry(next, exp);
  });
  return null;
}

/** Bỏ tích "đã mua": xoá lần rút và khoản chi đã ghi lúc mua (tiền về lại khoản và ví như trước). */
export function unbuyWishItem(goalId: string, itemId: string): string | null {
  const goal = getState().savings.find((g) => g.id === goalId);
  const item = goal?.items?.find((x) => x.id === itemId);
  if (!goal || !item?.bought) return 'Món này chưa đánh dấu đã mua';
  const ids = new Set([item.bought.expenseId, item.bought.moveId].filter((x): x is string => !!x));
  commit(`Đã bỏ đánh dấu mua ${item.name}.`, (st) => {
    const next = {
      ...st,
      savings: st.savings.map((g) =>
        g.id !== goalId
          ? g
          : {
              ...g,
              items: (g.items ?? []).map((x) => {
                if (x.id !== itemId) return x;
                const { bought: _b, ...rest } = x;
                return rest;
              }),
            },
      ),
    };
    return removeEntries(next, (e) => ids.has(e.id));
  });
  return null;
}
