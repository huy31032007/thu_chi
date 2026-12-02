import { beforeEach, describe, expect, it } from 'vitest';
import { applySessions, paysNextMonth, unpaidSessionsMap } from '../src/core/sessions';
import { buildJournal } from '../src/core/journal';
import { emptyState } from '../src/app/migrate';
import { effectiveItems, monthExpenseTxns, paidOf } from '../src/app/derive';
import { addSession, applyRemoteState, copyFromMonth, deleteEntry, getState, payTuition, removeSession, tuitionPayments } from '../src/app/state';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const hoc = (over: Partial<PlanItem> = {}): PlanItem => ({
  id: 'hoc', section: 'expense', sourceText: 'Học tiếng Trung 275k', label: 'Học tiếng Trung', unitAmount: 275 * K, quantity: 0, amount: 0,
  priority: 1, isRemainder: false, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false,
  bySession: true, payNextMonth: true, ...over,
});

describe('học phí theo chu kỳ nộp (học trước, trả sau)', () => {
  beforeEach(() => applyRemoteState({ ...emptyState(), months: { '2026-11': { id: '2026-11', items: [hoc()] } } }));

  it('tiền = buổi chưa nộp × đơn giá, nhảy theo +1; tắt nộp sau thì như cũ', () => {
    for (let i = 0; i < 3; i++) addSession('hoc', 'Học tiếng Trung', '2026-11', '2026-11-20');
    expect(effectiveItems(getState(), '2026-11')[0]).toMatchObject({ amount: 825 * K, sessionsDone: 3 });
    expect(paysNextMonth(hoc({ payNextMonth: false }))).toBe(false);
    expect(applySessions([hoc({ payNextMonth: false })], { hoc: 2 }, { hoc: 9 })[0].amount).toBe(550 * K);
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
