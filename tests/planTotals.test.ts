import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { effectiveItems, paidOf, paidOfItem } from '../src/app/derive';
import { emptyState, type AppState } from '../src/app/migrate';
import { applyRemoteState, getState } from '../src/app/state';
import { makeEntry } from '../src/core/entries';
import { makePlanItem } from '../src/core/plan';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const M = '2026-12';
const T = '2026-12-10';
const mk = (section: 'income' | 'expense', id: string, amount: number): PlanItem => ({
  ...makePlanItem({ section, sourceText: `${id} ${amount / K}k`, label: id, unitAmount: amount, quantity: 1, amount }, id),
  groupId: section === 'income' ? 'thu-co-dinh' : 'chi-co-dinh',
  dateRule: { kind: 'none' },
  dateIsGuess: false,
});
const luong = mk('income', 'luong', 500 * K);
const bao = mk('income', 'bao', 424 * K);
const tien = mk('expense', 'tien', 200 * K);
const xang = mk('expense', 'xang', 130 * K);

const seed = (patch: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  balance: 1_000 * K,
  balanceSetAt: '2026-12-01',
  months: { [M]: { id: M, items: [luong, bao, tien, xang] } },
  ...patch,
});
const done = (amount: number) => ({ state: 'done' as const, amount, at: T });
beforeEach(() => applyRemoteState(seed()));

describe('paidOfItem / paidOf', () => {
  it('bằng 0 khi chưa tích', () => {
    const s = getState();
    for (const id of ['luong', 'bao', 'tien', 'xang']) expect(paidOfItem(s, M, id)).toBe(0);
    expect([paidOf(s, M, 'income'), paidOf(s, M, 'expense')]).toEqual([0, 0]);
  });

  it('đúng khi đã tích, kể cả nhiều lần trong tháng (:0 :1), bỏ qua khoá khác tháng / khoản khác / chưa done', () => {
    applyRemoteState(
      seed({
        status: {
          [`${M}:tien:0`]: done(100 * K),
          [`${M}:tien:1`]: done(60 * K),
          [`${M}:tien:2`]: { state: 'skipped' } as never,
          [`${M}:tienx:0`]: done(999 * K),
          [`2026-11:tien:0`]: done(777 * K),
        },
      }),
    );
    const s = getState();
    expect(paidOfItem(s, M, 'tien')).toBe(160 * K);
    expect(paidOfItem(s, M, 'xang')).toBe(0);
  });

  it('khoản thu: buổi đã nhận cộng, chưa nhận không cộng', () => {
    applyRemoteState(
      seed({
        entries: [
          { ...makeEntry('a', 'bao', M, T, 100 * K), received: true },
          makeEntry('b', 'bao', M, T, 80 * K),
          { ...makeEntry('c', 'luong', M, T, 50 * K), received: true },
        ],
      }),
    );
    const s = getState();
    expect(paidOfItem(s, M, 'bao')).toBe(100 * K);
    expect(paidOfItem(s, M, 'luong')).toBe(50 * K);
    expect(paidOf(s, M, 'income')).toBe(150 * K);
  });

  it('Σ theo section + chi nhanh = paidOf', () => {
    applyRemoteState(
      seed({
        status: { [`${M}:luong:0`]: done(500 * K), [`${M}:tien:0`]: done(200 * K), [`${M}:xang:0`]: done(130 * K) },
        entries: [{ ...makeEntry('a', 'bao', M, T, 100 * K), received: true }],
        ledger: [
          { kind: 'expense', id: 'q1', date: T, monthId: M, amount: 45 * K, label: 'cafe', sourceText: 'cafe 45k' },
          { kind: 'expense', id: 'q2', date: '2026-11-30', monthId: '2026-11', amount: 9 * K, label: 'cũ', sourceText: 'cũ 9k' },
        ],
      }),
    );
    const s = getState();
    const sum = (sec: 'income' | 'expense') => effectiveItems(s, M).filter((i) => i.section === sec).reduce((a, i) => a + paidOfItem(s, M, i.id), 0);
    expect(sum('income')).toBe(600 * K);
    expect(paidOf(s, M, 'income')).toBe(sum('income'));
    expect(paidOf(s, M, 'expense')).toBe(sum('expense') + 45 * K);
    expect(paidOf(s, M, 'expense')).toBe(375 * K);
  });
});
