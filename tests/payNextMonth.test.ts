import { beforeEach, describe, expect, it } from 'vitest';
import { applySessions, foldTuitionStatus, paysNextMonth, unpaidSessionsMap } from '../src/core/sessions';
import { buildJournal } from '../src/core/journal';
import { emptyState, migrate } from '../src/app/migrate';
import { effectiveItems, monthExpenseTxns, paidOf } from '../src/app/derive';
import { addSession, applyRemoteState, copyFromMonth, deleteEntry, getState, payTuition, removeSession, setPaymentNote, tuitionPayments } from '../src/app/state';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const hoc = (over: Partial<PlanItem> = {}): PlanItem => ({
  id: 'hoc', section: 'expense', sourceText: 'Học tiếng Trung 275k', label: 'Học tiếng Trung', unitAmount: 275 * K, quantity: 0, amount: 0,
  priority: 1, isRemainder: false, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false,
  bySession: true, payNextMonth: true, ...over,
});

describe('học phí theo chu kỳ nộp (học trước, trả sau)', () => {
  beforeEach(() => applyRemoteState({ ...emptyState(), months: { '2026-11': { id: '2026-11', items: [hoc()] } } }));

  it('tiền = buổi chưa nộp × đơn giá, nhảy theo +1; khoản chi theo buổi luôn là nộp sau', () => {
    for (let i = 0; i < 3; i++) addSession('hoc', 'Học tiếng Trung', '2026-11', '2026-11-20');
    expect(effectiveItems(getState(), '2026-11')[0]).toMatchObject({ amount: 825 * K, sessionsDone: 3 });
    expect(paysNextMonth(hoc({ payNextMonth: false }))).toBe(true);
    expect(paysNextMonth(hoc({ section: 'income' }))).toBe(false);
    expect(applySessions([hoc()], { hoc: 2 }, { hoc: 9 })[0].amount).toBe(9 * 275 * K);
  });

  it('ghi chú lần nộp: lưu khi nộp, sửa và xoá được; không ảnh hưởng số tiền', () => {
    for (let i = 0; i < 2; i++) addSession('hoc', 'Học tiếng Trung', '2026-11', '2026-11-20');
    payTuition('hoc', '2026-11', '2026-11-25', undefined, '  nộp cho tháng 10, tháng 11 ');
    const [p] = tuitionPayments(getState(), 'hoc');
    expect(p.note).toBe('nộp cho tháng 10, tháng 11');
    setPaymentNote(p.id, 'chuyển khoản');
    expect(tuitionPayments(getState(), 'hoc')[0]).toMatchObject({ note: 'chuyển khoản', amount: 550 * K });
    setPaymentNote(p.id, '   ');
    expect('note' in tuitionPayments(getState(), 'hoc')[0]).toBe(false);
  });

  it('nộp có xác nhận: ghi 1 khoản chi ngày nộp, số buổi về 0, lưu lịch sử; buổi mới đếm lại từ 0', () => {
    for (let i = 0; i < 5; i++) addSession('hoc', 'Học tiếng Trung', '2026-11', '2026-11-20');
    // Sang tháng 12 (chép kế hoạch giữ id khoản học phí), còn nợ 5 buổi tháng 11.
    copyFromMonth('2026-11', '2026-12');
    expect(effectiveItems(getState(), '2026-12')[0]).toMatchObject({ id: 'hoc', amount: 1375 * K, sessionsDone: 5 });
    const r = payTuition('hoc', '2026-12', '2026-12-03');
    expect(r).toEqual({ ok: true, amount: 1375 * K, count: 5 });
    const s = getState();
    expect(s.balance).toBe(-1375 * K);
    expect(effectiveItems(s, '2026-12')[0]).toMatchObject({ amount: 0, sessionsDone: 0 });
    expect(tuitionPayments(s, 'hoc')).toHaveLength(1);
    expect(paidOf(s, '2026-12', 'expense')).toBe(1375 * K);
    expect(monthExpenseTxns(s, '2026-12').reduce((a, t) => a + t.amount, 0)).toBe(1375 * K);
    expect(buildJournal({ month: '2026-12', ledger: s.ledger, status: s.status, months: s.months }).map((j) => [j.date, j.chi, j.note])).toEqual([['2026-12-03', 1375 * K, 'nộp học phí']]);
    // Buổi mới sau khi nộp đếm lại từ đầu; "−" không đụng buổi đã nộp.
    addSession('hoc', 'Học tiếng Trung', '2026-12', '2026-12-05');
    expect(unpaidSessionsMap(getState().sessions, getState().ledger).hoc).toBe(1);
    removeSession('hoc', 'Học tiếng Trung', '2026-12');
    removeSession('hoc', 'Học tiếng Trung', '2026-12');
    expect(getState().sessions).toHaveLength(5);
    expect(payTuition('hoc', '2026-12', '2026-12-06')).toEqual({ ok: false, message: 'Chưa có buổi nào cần nộp' });
  });

  it('xoá lần nộp: tiền trả lại, các buổi quay lại thành chưa nộp', () => {
    for (let i = 0; i < 2; i++) addSession('hoc', 'Học tiếng Trung', '2026-11', '2026-11-20');
    payTuition('hoc', '2026-11', '2026-11-30');
    deleteEntry(tuitionPayments(getState(), 'hoc')[0].id);
    expect(getState().balance).toBe(0);
    expect(effectiveItems(getState(), '2026-11')[0].sessionsDone).toBe(2);
  });
});

describe('nộp một phần', () => {
  it('chọn số buổi: nộp buổi cũ trước, còn lại vẫn chưa nộp', () => {
    applyRemoteState({ ...emptyState(), months: { '2026-12': { id: '2026-12', items: [hoc()] } } });
    for (let i = 0; i < 7; i++) addSession('hoc', 'Học tiếng Trung', '2026-12', '2026-12-05');
    expect(payTuition('hoc', '2026-12', '2026-12-06', 5)).toEqual({ ok: true, amount: 1375 * K, count: 5 });
    expect(effectiveItems(getState(), '2026-12')[0].sessionsDone).toBe(2);
  });
});

describe('đã nộp kiểu cũ (tích trạng thái) → chuyển thành lần nộp, không trừ tiền lần nữa', () => {
  it('trạng thái đã chi 1.375k + 5 buổi → 1 lần nộp phủ 5 buổi, số dư giữ nguyên, chạy lại không đổi', () => {
    applyRemoteState({ ...emptyState(), months: { '2026-12': { id: '2026-12', items: [hoc()] } } });
    for (let i = 0; i < 5; i++) addSession('hoc', 'Học tiếng Trung', '2026-12', '2026-12-01');
    const before = getState();
    const old = { ...before, balance: -1375 * K, status: { '2026-12:hoc:0': { state: 'done' as const, amount: 1375 * K, at: '2026-12-02T08:00:00Z' } } };
    const f = foldTuitionStatus(old);
    expect(f.balance).toBe(-1375 * K);
    expect(f.status).toEqual({});
    const pay = f.ledger.find((e) => e.id === 'tuition:2026-12:hoc:0');
    expect(pay).toMatchObject({ amount: 1375 * K, paysItemId: 'hoc' });
    expect((pay as { sessionIds?: string[] }).sessionIds).toHaveLength(5);
    expect(unpaidSessionsMap(f.sessions, f.ledger).hoc ?? 0).toBe(0);
    expect(foldTuitionStatus(f)).toEqual(f);
    // Mở app (migrate) cũng tự chuyển: không còn buổi chưa nộp.
    const m = migrate(JSON.parse(JSON.stringify(old)));
    expect(m.balance).toBe(-1375 * K);
    expect(unpaidSessionsMap(m.sessions, m.ledger).hoc ?? 0).toBe(0);
    expect(effectiveItems(m, '2026-12')[0].amount).toBe(0);
  });
});

describe('đơn giá chốt: đổi giá sau khi ghi', () => {
  beforeEach(() => applyRemoteState({ ...emptyState(), months: { '2026-11': { id: '2026-11', items: [hoc()] } } }));

  it('buổi đã ghi giữ giá cũ, buổi mới theo giá mới, nộp tiền = tổng giá đã chốt', () => {
    addSession('hoc', 'Học tiếng Trung', '2026-11', '2026-11-20', 2);
    const st = getState();
    applyRemoteState({ ...st, months: { '2026-11': { id: '2026-11', items: [hoc({ unitAmount: 300 * K })] } } });
    expect(effectiveItems(getState(), '2026-11')[0].amount).toBe(550 * K);
    addSession('hoc', 'Học tiếng Trung', '2026-11', '2026-11-21');
    expect(effectiveItems(getState(), '2026-11')[0].amount).toBe(850 * K);
    const r = payTuition('hoc', '2026-11', '2026-11-25');
    expect(r).toMatchObject({ ok: true, amount: 850 * K, count: 3 });
  });
});
