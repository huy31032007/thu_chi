import { describe, expect, it } from 'vitest';
import { applySessions, paysNextMonth } from '../src/core/sessions';
import { emptyState } from '../src/app/migrate';
import { effectiveItems, paidOf } from '../src/app/derive';
import { applyRemoteState, getState, toggleItemReceived } from '../src/app/state';
import type { PlanItem, SessionLog } from '../src/core/types';

const K = 1000;
const hoc = (over: Partial<PlanItem> = {}): PlanItem => ({
  id: 'hoc', section: 'expense', sourceText: 'Học tiếng Trung 275k', label: 'Học tiếng Trung', unitAmount: 275 * K, quantity: 0, amount: 0,
  priority: 1, isRemainder: false, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false,
  bySession: true, payNextMonth: true, ...over,
});
const logs = (m: string, n: number): SessionLog[] => Array.from({ length: n }, (_, i) => ({ id: `${m}-${i}`, itemId: 'hoc', monthId: m, date: `${m}-0${i + 1}`, count: 1 }));

describe('học trước, trả sau', () => {
  it('tháng này phải nộp = buổi tháng trước; buổi tháng này để tháng sau', () => {
    const [it] = applySessions([hoc()], { hoc: 2 }, { hoc: 4 });
    expect([it.amount, it.sessionsDone, it.sessionsPrev]).toEqual([1100 * K, 2, 4]);
  });
  it('tắt "nộp tháng sau" → cách cũ: tiền theo buổi tháng này', () => {
    expect(paysNextMonth(hoc({ payNextMonth: false }))).toBe(false);
    const [it] = applySessions([hoc({ payNextMonth: false })], { hoc: 2 }, { hoc: 4 });
    expect(it.amount).toBe(550 * K);
  });
  it('tích "đã nộp" tháng 12 trả đúng học phí tháng 11; số dư và Chi đã trả khớp', () => {
    applyRemoteState({
      ...emptyState(),
      months: { '2026-11': { id: '2026-11', items: [hoc()] }, '2026-12': { id: '2026-12', items: [hoc()] } },
      sessions: [...logs('2026-11', 4), ...logs('2026-12', 2)],
    });
    expect(effectiveItems(getState(), '2026-12')[0].amount).toBe(1100 * K);
    toggleItemReceived('hoc', '2026-12', '2026-12-03');
    expect(getState().balance).toBe(-1100 * K);
    expect(paidOf(getState(), '2026-12', 'expense')).toBe(1100 * K);
    // Tháng 1 sẽ phải nộp 2 buổi của tháng 12.
    expect(effectiveItems(getState(), '2027-01')[0].amount).toBe(550 * K);
  });
});
