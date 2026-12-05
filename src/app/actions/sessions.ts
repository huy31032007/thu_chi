import { monthOf, type ISODate, type MonthId } from '../../core/dates';
import { newId } from '../../core/plan';
import { makeSession, MAX_SESSIONS_PER_ITEM, paysNextMonth, pickTuition, removeLatestSession, sessionsDoneMap, unpaidSessions } from '../../core/sessions';
import { matchesTag } from '../../core/planView';
import type { QuickExpense } from '../../core/types';
import type { AppState } from '../migrate';
import { addEntry, monthGroups, findItem, EDU_TAG, getState, commit } from '../store';

/** Ngày ghi cho một buổi trong tháng m: hôm nay nếu cùng tháng, không thì mùng 1 của tháng đó. */
function sessionDate(m: MonthId, t: ISODate): ISODate {
  return monthOf(t) === m ? t : `${m}-01`;
}

/** Ghi thêm `count` buổi cho khoản theo buổi: tiền của khoản tự tăng theo. */
export function addSession(itemId: string, label: string, m: MonthId, t: ISODate, count = 1): boolean {
  const done = sessionsDoneMap(getState().sessions, m)[itemId] ?? 0;
  if (done + count > MAX_SESSIONS_PER_ITEM) return false;
  // Chốt đơn giá 1 buổi lúc ghi: đổi đơn giá sau này không làm đổi tiền buổi đã ghi.
  const rate = findItem(m, itemId)?.unitAmount;
  const log = makeSession(newId(), itemId, m, sessionDate(m, t), count, rate);
  commit(`Đã ghi ${count} buổi ${label}.`, (st) => ({ ...st, sessions: [...st.sessions, log] }));
  return true;
}

/** Bỏ 1 buổi gần nhất của khoản trong tháng. */
export function removeSession(itemId: string, label: string, m: MonthId): boolean {
  const it = findItem(m, itemId);
  if (it && paysNextMonth(it)) {
    // Học trước, trả sau: bỏ buổi CHƯA NỘP gần nhất (buổi đã nộp thì giữ nguyên trong lịch sử).
    const last = unpaidSessions(getState().sessions, getState().ledger, itemId).pop();
    if (!last) return false;
    commit(`Đã bỏ 1 buổi ${label}.`, (st) => ({
      ...st,
      sessions: last.count > 1 ? st.sessions.map((l) => (l.id === last.id ? { ...l, count: l.count - 1 } : l)) : st.sessions.filter((l) => l.id !== last.id),
    }));
    return true;
  }
  if (!(sessionsDoneMap(getState().sessions, m)[itemId] > 0)) return false;
  commit(`Đã bỏ 1 buổi ${label}.`, (st) => ({ ...st, sessions: removeLatestSession(st.sessions, itemId, m) }));
  return true;
}

/**
 * Nộp học phí của khoản theo buổi "nộp sau": ghi một khoản chi (ngày t) gồm mọi buổi chưa nộp → số buổi về 0.
 * Khoản chi này nằm trong lịch sử nộp của khoản, Sổ thu chi, Chi đã trả và Ngân sách (theo nhãn của khoản).
 */
export function payTuition(itemId: string, m: MonthId, t: ISODate, upTo?: number, note?: string): { ok: true; amount: number; count: number } | { ok: false; message: string } {
  const it = findItem(m, itemId);
  if (!it || !paysNextMonth(it)) return { ok: false, message: 'Không tìm thấy khoản học phí' };
  // Nộp các buổi cũ trước; `upTo` = số buổi muốn nộp lần này (mặc định tất cả). Tiền = Σ tiền đã chốt của từng buổi.
  const { logs, count, amount } = pickTuition(unpaidSessions(getState().sessions, getState().ledger, itemId), it, upTo);
  if (count <= 0 || amount <= 0) return { ok: false, message: 'Chưa có buổi nào cần nộp' };
  const groups = monthGroups(getState(), m);
  const tags = [...(it.tags ?? [])];
  if (!tags.includes(EDU_TAG) && getState().tags.some((x) => x.id === EDU_TAG) && matchesTag(it, groups, 'edu')) tags.push(EDU_TAG);
  const e: QuickExpense = {
    kind: 'expense',
    id: newId(),
    date: t,
    monthId: monthOf(t),
    amount,
    label: `Học phí ${it.label} (${count} buổi)`,
    sourceText: `Học phí ${it.label}`,
    ...(tags.length ? { tags } : {}),
    ...(it.groupId ? { groupId: it.groupId } : {}),
    paysItemId: itemId,
    sessionIds: logs.map((l) => l.id),
    ...(note?.trim() ? { note: note.trim().slice(0, 200) } : {}),
  };
  commit(`Đã nộp học phí ${it.label}: ${count} buổi.`, (st) => addEntry(st, e));
  return { ok: true, amount, count };
}

/** Sửa ghi chú của một lần nộp học phí (rỗng = xoá ghi chú). */
export function setPaymentNote(id: string, note: string) {
  const text = note.trim().slice(0, 200);
  commit('Đã lưu ghi chú lần nộp.', (st) => ({
    ...st,
    ledger: st.ledger.map((e) => {
      if (e.id !== id || e.kind !== 'expense' || !e.paysItemId) return e;
      const { note: _old, ...rest } = e;
      return text ? { ...rest, note: text } : rest;
    }),
  }));
}

/** Các lần nộp học phí của một khoản, mới nhất trước. */
export function tuitionPayments(s: AppState, itemId: string): QuickExpense[] {
  return s.ledger.filter((e): e is QuickExpense => e.kind === 'expense' && e.paysItemId === itemId).sort((a, b) => b.date.localeCompare(a.date));
}
