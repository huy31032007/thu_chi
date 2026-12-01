// Đi dạy: học sinh, buổi dạy, thu tiền. Hàm thuần, không đổi dữ liệu gốc, tiền là số nguyên đồng.

import { isValidISO, monthOf, type ISODate, type MonthId } from './dates';
import type { Student, TeachPayment, TeachSession } from './types';

export const MAX_NAME = 60;
export const MAX_NOTE = 200;
export const MAX_RATE = 100_000_000;

export const normalizeName = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Lỗi nhập hồ sơ học sinh (tiếng Việt, hiện thẳng cho người dùng) hoặc null nếu hợp lệ. */
export function validateStudent(name: string, rate: number | null): string | null {
  const n = normalizeName(name);
  if (!n) return 'Nhập tên học sinh';
  if (n.length > MAX_NAME) return `Tên tối đa ${MAX_NAME} ký tự`;
  if (rate === null || !Number.isSafeInteger(rate) || rate <= 0) return 'Nhập đơn giá mỗi buổi, vd 160 hoặc 150k';
  if (rate > MAX_RATE) return 'Đơn giá quá lớn';
  return null;
}

export function makeStudent(id: string, name: string, rate: number, createdAt: ISODate): Student {
  const err = validateStudent(name, rate);
  if (err) throw new RangeError(err);
  return { id, name: normalizeName(name), rate, createdAt };
}

/** Ghi một buổi dạy; đơn giá lấy từ học sinh tại thời điểm ghi. */
export function makeTeachSession(id: string, student: Pick<Student, 'id' | 'rate'>, date: ISODate, note?: string): TeachSession {
  if (!isValidISO(date)) throw new RangeError('Ngày không hợp lệ');
  const n = note ? note.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE) : '';
  return { id, studentId: student.id, date, rate: student.rate, ...(n ? { note: n } : {}) };
}

export const isPaid = (s: Pick<TeachSession, 'paymentId'>) => !!s.paymentId;

/** Mới nhất trước (theo ngày, rồi theo id để ổn định). */
export function sortSessions(xs: readonly TeachSession[]): TeachSession[] {
  return xs.slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

export interface PeriodStats {
  count: number;
  /** Σ đơn giá các buổi trong kỳ. */
  total: number;
  collected: number;
  outstanding: number;
}

const ZERO: PeriodStats = { count: 0, total: 0, collected: 0, outstanding: 0 };

function addTo(st: PeriodStats, s: TeachSession): PeriodStats {
  return {
    count: st.count + 1,
    total: st.total + s.rate,
    collected: st.collected + (isPaid(s) ? s.rate : 0),
    outstanding: st.outstanding + (isPaid(s) ? 0 : s.rate),
  };
}

/** Thống kê của một học sinh trong một tháng (theo ngày dạy). */
export function monthStats(sessions: readonly TeachSession[], studentId: string, monthId: MonthId): PeriodStats {
  return sessions.reduce((st, s) => (s.studentId === studentId && monthOf(s.date) === monthId ? addTo(st, s) : st), ZERO);
}

export interface StudentRow {
  student: Student;
  month: PeriodStats;
  /** Còn nợ trong MỌI tháng (buổi chưa thu). */
  outstandingAll: number;
  unpaidCountAll: number;
  lastDate?: ISODate;
}

export interface TeachingSummary {
  rows: StudentRow[];
  /** Tổng toàn bộ học sinh trong tháng. */
  month: PeriodStats;
  /** Công nợ chưa thu của mọi tháng. */
  outstandingAll: number;
}

/**
 * Tổng hợp một tháng. Hiện học sinh đang dạy, và học sinh đã ẩn nếu có buổi trong tháng hoặc còn nợ.
 * Sắp xếp: còn nợ nhiều → có buổi trong tháng → tên.
 */
export function teachingSummary(students: readonly Student[], sessions: readonly TeachSession[], monthId: MonthId): TeachingSummary {
  const rows: StudentRow[] = [];
  let month = ZERO;
  let outstandingAll = 0;
  for (const st of students) {
    const mine = sessions.filter((s) => s.studentId === st.id);
    const m = monthStats(mine, st.id, monthId);
    const unpaid = mine.filter((s) => !isPaid(s));
    const out = unpaid.reduce((a, s) => a + s.rate, 0);
    if (st.archived && m.count === 0 && out === 0) continue;
    rows.push({
      student: st,
      month: m,
      outstandingAll: out,
      unpaidCountAll: unpaid.length,
      lastDate: mine.reduce<ISODate | undefined>((d, s) => (!d || s.date > d ? s.date : d), undefined),
    });
    month = { count: month.count + m.count, total: month.total + m.total, collected: month.collected + m.collected, outstanding: month.outstanding + m.outstanding };
    outstandingAll += out;
  }
  rows.sort((a, b) => b.outstandingAll - a.outstandingAll || b.month.count - a.month.count || a.student.name.localeCompare(b.student.name, 'vi', { sensitivity: 'base' }));
  return { rows, month, outstandingAll };
}

/**
 * Thu nhập đi dạy của tháng (đã thu hoặc chưa) — dùng cộng vào tổng Thu của kế hoạch.
 * Có `students` thì chỉ tính buổi của học sinh còn hồ sơ (khớp với bảng Đi dạy, vốn chỉ liệt kê học sinh có hồ sơ).
 */
export function teachingIncomeOfMonth(sessions: readonly TeachSession[], monthId: MonthId, students?: readonly Pick<Student, 'id'>[]): number {
  const ids = students ? new Set(students.map((x) => x.id)) : null;
  return sessions.reduce((a, s) => (monthOf(s.date) === monthId && (!ids || ids.has(s.studentId)) ? a + s.rate : a), 0);
}

export const unpaidOf = (sessions: readonly TeachSession[], studentId: string): TeachSession[] =>
  sortSessions(sessions.filter((s) => s.studentId === studentId && !isPaid(s)));

export type CollectPlan = { ok: true; amount: number; ids: string[] } | { ok: false; message: string };

/** Kiểm tra danh sách buổi muốn thu: cùng một học sinh, tồn tại, chưa thu, không trùng. */
export function planCollect(sessions: readonly TeachSession[], studentId: string, sessionIds: readonly string[]): CollectPlan {
  const ids = [...new Set(sessionIds)];
  if (!ids.length) return { ok: false, message: 'Chọn ít nhất 1 buổi để thu tiền' };
  const byId = new Map(sessions.map((s) => [s.id, s]));
  let amount = 0;
  for (const id of ids) {
    const s = byId.get(id);
    if (!s || s.studentId !== studentId) return { ok: false, message: 'Buổi dạy không tồn tại' };
    if (isPaid(s)) return { ok: false, message: 'Buổi này đã thu tiền' };
    amount += s.rate;
  }
  if (amount <= 0) return { ok: false, message: 'Số tiền thu phải lớn hơn 0' };
  return { ok: true, amount, ids };
}

export function makePayment(id: string, studentId: string, date: ISODate, plan: Extract<CollectPlan, { ok: true }>, entryId: string): TeachPayment {
  return { id, studentId, date, amount: plan.amount, sessionIds: plan.ids, entryId };
}

/** Gắn `paymentId` vào các buổi của lần thu. Trả mảng mới. */
export function applyPayment(sessions: readonly TeachSession[], payment: Pick<TeachPayment, 'id' | 'sessionIds'>): TeachSession[] {
  const set = new Set(payment.sessionIds);
  return sessions.map((s) => (set.has(s.id) ? { ...s, paymentId: payment.id } : s));
}

/** Bỏ đánh dấu đã thu của lần thu. Trả mảng mới. */
export function revertPayment(sessions: readonly TeachSession[], paymentId: string): TeachSession[] {
  return sessions.map((s) => {
    if (s.paymentId !== paymentId) return s;
    const { paymentId: _drop, ...rest } = s;
    void _drop;
    return rest;
  });
}

/** Đổi đơn giá: các buổi CHƯA thu theo giá mới; buổi đã thu giữ nguyên. Không đổi gì thì trả lại đúng mảng cũ. */
export function changeRate(sessions: readonly TeachSession[], studentId: string, rate: number): readonly TeachSession[] {
  let changed = false;
  const out = sessions.map((s) => {
    if (s.studentId !== studentId || isPaid(s) || s.rate === rate) return s;
    changed = true;
    return { ...s, rate };
  });
  return changed ? out : sessions;
}

export interface TeachingRepair {
  students: Student[];
  teachSessions: TeachSession[];
  teachPayments: TeachPayment[];
  /** Lần thu bị gỡ (trùng buổi với lần thu khác): bên gọi phải gỡ bút toán tiền vào + bảng chia của chúng. */
  dropped: TeachPayment[];
  /** Học sinh được khôi phục vì còn buổi/lần thu trỏ tới. */
  restored: Student[];
}

/**
 * Chuẩn hoá Đi dạy sau khi gộp dữ liệu hai máy. Trả null nếu không có gì phải sửa.
 *
 * 1. Mỗi buổi chỉ thuộc tối đa MỘT lần thu. Hai máy cùng thu một buổi lúc offline → hai lần thu tranh nhau:
 *    lần thu sớm nhất (ngày, rồi id) thắng; lần thu thua bị gỡ TRỌN VẸN (như "Hoàn lại lần thu"),
 *    các buổi chỉ thuộc nó trở về "Chưa thu". Gỡ trọn vẹn để luôn giữ bất biến:
 *    tiền của lần thu = Σ đơn giá các buổi trỏ về nó (không bao giờ đếm một buổi hai lần).
 *    Kết quả không phụ thuộc máy nào gộp trước → hai máy hội tụ.
 * 2. Buổi trỏ tới lần thu không còn tồn tại → bỏ đánh dấu đã thu (không có bút toán tiền nào cho nó).
 * 3. Buổi/lần thu của học sinh đã bị xoá ở máy kia → khôi phục hồ sơ học sinh từ `known`
 *    (xoá vs sửa → giữ bản sửa, như quy tắc gộp chung).
 */
export function repairTeaching(
  students: readonly Student[],
  sessions: readonly TeachSession[],
  payments: readonly TeachPayment[],
  known: readonly Student[] = [],
): TeachingRepair | null {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const order = payments.slice().sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const owner = new Map<string, string>(); // sessionId → paymentId thắng
  const dropped: TeachPayment[] = [];
  for (const p of order) {
    const ids = p.sessionIds.filter((id) => byId.has(id));
    if (ids.some((id) => owner.has(id))) dropped.push(p);
    else for (const id of ids) owner.set(id, p.id);
  }
  let changed = dropped.length > 0;
  const nextSessions = sessions.map((s) => {
    const want = owner.get(s.id);
    if (want === s.paymentId) return s;
    changed = true;
    if (want) return { ...s, paymentId: want };
    const { paymentId: _drop, ...rest } = s;
    void _drop;
    return rest;
  });
  const droppedIds = new Set(dropped.map((p) => p.id));
  const nextPayments = dropped.length ? payments.filter((p) => !droppedIds.has(p.id)) : payments.slice();

  const have = new Set(students.map((x) => x.id));
  const restored: Student[] = [];
  const need = [...nextSessions.map((s) => s.studentId), ...nextPayments.map((p) => p.studentId)];
  for (const id of need) {
    if (have.has(id)) continue;
    const st = known.find((x) => x.id === id);
    if (!st) continue;
    have.add(id);
    restored.push(st);
  }
  if (!changed && !restored.length) return null;
  return { students: [...students, ...restored], teachSessions: nextSessions, teachPayments: nextPayments, dropped, restored };
}

/** Gom các buổi đã thu theo lần thu (mới nhất trước), kèm danh sách buổi để hiển thị lịch sử. */
export function paymentsWithSessions(
  payments: readonly TeachPayment[],
  sessions: readonly TeachSession[],
  studentId: string,
): { payment: TeachPayment; sessions: TeachSession[] }[] {
  return payments
    .filter((p) => p.studentId === studentId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .map((p) => ({ payment: p, sessions: sortSessions(sessions.filter((s) => s.paymentId === p.id)) }));
}
