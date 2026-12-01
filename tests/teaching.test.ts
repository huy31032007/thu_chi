import { describe, expect, it } from 'vitest';
import {
  applyPayment,
  changeRate,
  makePayment,
  makeStudent,
  makeTeachSession,
  monthStats,
  paymentsWithSessions,
  planCollect,
  repairTeaching,
  revertPayment,
  sortSessions,
  teachingIncomeOfMonth,
  teachingSummary,
  unpaidOf,
  validateStudent,
} from '../src/core/teaching';
import type { Student, TeachSession } from '../src/core/types';

const K = 1000;
const an = makeStudent('an', '  Nguyễn  An ', 160 * K, '2026-11-01');
const binh = makeStudent('binh', 'Bình', 200 * K, '2026-11-01');
const mk = (id: string, st: Student, date: string, extra: Partial<TeachSession> = {}): TeachSession => ({ ...makeTeachSession(id, st, date), ...extra });

describe('hồ sơ học sinh', () => {
  it('chuẩn hoá tên, kiểm tra đầu vào', () => {
    expect(an.name).toBe('Nguyễn An');
    expect(validateStudent('', 100)).toMatch(/tên/i);
    expect(validateStudent('A', null)).toMatch(/đơn giá/i);
    expect(validateStudent('A', 0)).toMatch(/đơn giá/i);
    expect(validateStudent('A', 1.5)).toMatch(/đơn giá/i);
    expect(validateStudent('A'.repeat(61), 1000)).toMatch(/tối đa/i);
    expect(validateStudent('A', 1e9)).toMatch(/lớn/i);
    expect(validateStudent('A', 150 * K)).toBeNull();
    expect(() => makeStudent('x', '', 1000, '2026-12-01')).toThrow();
  });
  it('ghi buổi: chụp đơn giá, ghi chú gọn, từ chối ngày sai', () => {
    const s = makeTeachSession('s1', an, '2026-12-03', '  dạy   bù  ');
    expect([s.rate, s.note, s.paymentId]).toEqual([160 * K, 'dạy bù', undefined]);
    expect('note' in makeTeachSession('s2', an, '2026-12-03', '   ')).toBe(false);
    expect(() => makeTeachSession('s3', an, '2026-02-30')).toThrow();
  });
});

describe('tổng tiền theo học sinh và tháng', () => {
  const sessions = [
    mk('a1', an, '2026-12-02'),
    mk('a2', an, '2026-12-09', { paymentId: 'p1' }),
    mk('a3', an, '2026-12-31'),
    mk('a4', an, '2027-01-01'),
    mk('b1', binh, '2026-12-05'),
    mk('b2', binh, '2026-11-20'),
  ];
  it('Tổng = số buổi × đơn giá; tách đã thu / chưa thu', () => {
    expect(monthStats(sessions, 'an', '2026-12')).toEqual({ count: 3, total: 480 * K, collected: 160 * K, outstanding: 320 * K });
    expect(monthStats(sessions, 'an', '2027-01').count).toBe(1);
    expect(monthStats(sessions, 'an', '2026-10')).toEqual({ count: 0, total: 0, collected: 0, outstanding: 0 });
  });
  it('tổng hợp cả tháng + công nợ mọi tháng + thứ tự', () => {
    const sum = teachingSummary([an, binh], sessions, '2026-12');
    expect(sum.month).toEqual({ count: 4, total: 680 * K, collected: 160 * K, outstanding: 520 * K });
    expect(sum.outstandingAll).toBe(320 * K + 160 * K + 200 * K + 200 * K); // an: a1,a3,a4; binh: b1,b2
    expect(sum.rows.map((r) => r.student.id)).toEqual(['an', 'binh']); // nợ nhiều hơn trước
    expect(sum.rows[0]).toMatchObject({ unpaidCountAll: 3, lastDate: '2027-01-01' });
    expect(teachingIncomeOfMonth(sessions, '2026-12')).toBe(680 * K);
  });
  it('học sinh đã ẩn: chỉ hiện khi có buổi trong tháng hoặc còn nợ', () => {
    const arch = { ...binh, archived: true };
    const paidAll = [mk('b9', binh, '2026-10-01', { paymentId: 'p' })];
    expect(teachingSummary([arch], paidAll, '2026-12').rows).toEqual([]);
    expect(teachingSummary([arch], [mk('b8', binh, '2026-12-02')], '2026-12').rows).toHaveLength(1);
    expect(teachingSummary([arch], [mk('b7', binh, '2026-09-02')], '2026-12').rows).toHaveLength(1); // còn nợ
  });
  it('mới nhất trước', () => {
    expect(sortSessions(sessions).map((s) => s.id)).toEqual(['a4', 'a3', 'a2', 'b1', 'a1', 'b2']);
  });
});

describe('thu tiền', () => {
  const sessions = [mk('a1', an, '2026-12-02'), mk('a2', an, '2026-12-09'), mk('b1', binh, '2026-12-05'), mk('a3', an, '2026-12-11', { paymentId: 'old' })];
  it('kiểm tra danh sách buổi', () => {
    expect(planCollect(sessions, 'an', ['a1', 'a2', 'a1'])).toEqual({ ok: true, amount: 320 * K, ids: ['a1', 'a2'] });
    expect(planCollect(sessions, 'an', [])).toMatchObject({ ok: false });
    expect(planCollect(sessions, 'an', ['b1'])).toMatchObject({ ok: false }); // của học sinh khác
    expect(planCollect(sessions, 'an', ['a3'])).toMatchObject({ ok: false }); // đã thu
    expect(planCollect(sessions, 'an', ['zzz'])).toMatchObject({ ok: false });
  });
  it('áp dụng rồi hoàn lại lần thu, không đổi mảng gốc', () => {
    const plan = planCollect(sessions, 'an', ['a1', 'a2']);
    if (!plan.ok) throw new Error();
    const pay = makePayment('p1', 'an', '2026-12-15', plan, 'e1');
    const after = applyPayment(sessions, pay);
    expect(after.filter((s) => s.paymentId === 'p1').map((s) => s.id)).toEqual(['a1', 'a2']);
    expect(sessions[0].paymentId).toBeUndefined();
    expect(unpaidOf(after, 'an')).toEqual([]);
    const back = revertPayment(after, 'p1');
    expect(unpaidOf(back, 'an').map((s) => s.id)).toEqual(['a2', 'a1']);
    expect('paymentId' in back[0]).toBe(false);
    expect(back[3].paymentId).toBe('old'); // lần thu khác không bị đụng
    expect(paymentsWithSessions([pay], after, 'an')[0].sessions.map((s) => s.id)).toEqual(['a2', 'a1']);
    expect(paymentsWithSessions([pay], after, 'binh')).toEqual([]);
  });
  it('đổi đơn giá: buổi chưa thu đổi theo, buổi đã thu giữ nguyên', () => {
    const out = changeRate(sessions, 'an', 180 * K);
    expect(out.map((s) => [s.id, s.rate / K])).toEqual([['a1', 180], ['a2', 180], ['b1', 200], ['a3', 160]]);
    expect(changeRate(sessions, 'an', 160 * K)).toBe(sessions);
  });
});

describe('repairTeaching (chuẩn hoá sau khi gộp hai máy)', () => {
  const an = makeStudent('an', 'An', 160 * K, '2026-12-01');
  const ss = (id: string, paymentId?: string): TeachSession => ({ ...makeTeachSession(id, an, '2026-12-01'), ...(paymentId ? { paymentId } : {}) });
  const pay = (id: string, date: string, sessionIds: string[]) => ({ id, studentId: 'an', date, amount: sessionIds.length * 160 * K, sessionIds, entryId: `e-${id}` });

  it('không có gì sai → null', () => {
    expect(repairTeaching([an], [ss('t1', 'p1'), ss('t2')], [pay('p1', '2026-12-02', ['t1'])])).toBeNull();
  });

  it('hai lần thu cùng một buổi → lần thu sớm hơn thắng, kết quả không phụ thuộc buổi đang trỏ về đâu', () => {
    const ps = [pay('p2', '2026-12-03', ['t1']), pay('p1', '2026-12-02', ['t1'])];
    for (const cur of ['p1', 'p2']) {
      const r = repairTeaching([an], [ss('t1', cur)], ps)!;
      expect(r.teachPayments.map((p) => p.id)).toEqual(['p1']);
      expect(r.dropped.map((p) => p.id)).toEqual(['p2']);
      expect(r.teachSessions[0].paymentId).toBe('p1');
    }
  });

  it('cùng ngày → id nhỏ hơn thắng; lần thu thua bị hoàn trọn (buổi riêng của nó về chưa thu)', () => {
    const r = repairTeaching([an], [ss('t1', 'b'), ss('t2', 'b'), ss('t3', 'a')], [pay('b', '2026-12-02', ['t1', 't2']), pay('a', '2026-12-02', ['t2', 't3'])])!;
    expect(r.dropped.map((p) => p.id)).toEqual(['b']);
    expect(Object.fromEntries(r.teachSessions.map((t) => [t.id, t.paymentId]))).toEqual({ t1: undefined, t2: 'a', t3: 'a' });
    expect('paymentId' in r.teachSessions[0]).toBe(false);
  });

  it('buổi trỏ tới lần thu không tồn tại → về chưa thu', () => {
    const r = repairTeaching([an], [ss('t1', 'ghost')], [])!;
    expect(r.teachSessions[0].paymentId).toBeUndefined();
    expect(r.dropped).toEqual([]);
  });

  it('học sinh bị xoá nhưng còn buổi trỏ tới → khôi phục từ bản đã biết; không tìm được thì để nguyên', () => {
    const r = repairTeaching([], [ss('t1')], [], [an])!;
    expect(r.students).toEqual([an]);
    expect(r.restored).toEqual([an]);
    expect(repairTeaching([], [ss('t1')], [], [])).toBeNull();
  });
});

describe('teachingIncomeOfMonth lọc học sinh còn hồ sơ', () => {
  it('buổi của học sinh không còn hồ sơ không được cộng vào thu kế hoạch', () => {
    const an = makeStudent('an', 'An', 160 * K, '2026-12-01');
    const ghost = { ...an, id: 'ghost' };
    const xs = [makeTeachSession('t1', an, '2026-12-01'), makeTeachSession('t2', ghost, '2026-12-02')];
    expect(teachingIncomeOfMonth(xs, '2026-12')).toBe(320 * K);
    expect(teachingIncomeOfMonth(xs, '2026-12', [an])).toBe(160 * K);
  });
});
