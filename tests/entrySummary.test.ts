import { describe, expect, it } from 'vitest';
import { entrySummary } from '../src/ui/IncomeRow';
import { makeEntry } from '../src/core/entries';
import { emptyState } from '../src/app/migrate';
import { makePlanItem } from '../src/core/plan';

const K = 1000;
const M = '2026-12';
const bao = { ...makePlanItem({ section: 'income', sourceText: 'Dạy bảo', label: 'Dạy bảo', unitAmount: 449 * K, quantity: 1, amount: 0 }, 'bao'), tracksEntries: true };
const st = (entries: ReturnType<typeof makeEntry>[]) => ({ ...emptyState(), entries });
const got = (e: ReturnType<typeof makeEntry>) => ({ ...e, received: true, receivedAt: '2026-12-05' });

describe('entrySummary: chỉ hiện buổi chưa nhận + đã nhận lũy kế', () => {
  it('chưa có buổi', () => expect(entrySummary(st([]), bao, M)).toBe('Chưa có buổi nào'));
  it('chỉ chưa nhận: không có chữ "đã nhận"', () =>
    expect(entrySummary(st([makeEntry('a', 'bao', M, '2026-12-02', 160 * K), makeEntry('b', 'bao', M, '2026-12-03', 160 * K)]), bao, M)).toBe('2 buổi chưa nhận 320k'));
  it('có cả hai', () =>
    expect(entrySummary(st([makeEntry('a', 'bao', M, '2026-12-02', 160 * K), got(makeEntry('b', 'bao', M, '2026-12-03', 200 * K))]), bao, M)).toBe('1 buổi chưa nhận 160k · đã nhận 200k'));
  it('đã nhận hết: về 0, chỉ còn lũy kế', () => expect(entrySummary(st([got(makeEntry('b', 'bao', M, '2026-12-03', 200 * K))]), bao, M)).toBe('Đã nhận 200k'));
  it('buổi tháng khác không tính', () => expect(entrySummary(st([makeEntry('a', 'bao', '2026-11', '2026-11-20', 449 * K)]), bao, M)).toBe('Chưa có buổi nào'));
});

import { pendingSummary } from '../src/ui/IncomeRow';
describe('pendingSummary (Hôm nay): buổi đã nhận không hiện', () => {
  it('chỉ chưa nhận, chưa nhận đồng nào', () => expect(pendingSummary(st([makeEntry('a', 'bao', M, '2026-12-02', 160 * K)]), bao, M)).toBe('1 buổi chưa nhận'));
  it('có cả hai: kèm số đã nhận', () =>
    expect(pendingSummary(st([makeEntry('a', 'bao', M, '2026-12-02', 160 * K), got(makeEntry('b', 'bao', M, '2026-12-03', 449 * K))]), bao, M)).toBe('1 buổi chưa nhận · đã nhận 449k'));
  it('nhận tiền luôn: hiện đã nhận, không còn "chưa có buổi"', () =>
    expect(pendingSummary(st([got(makeEntry('b', 'bao', M, '2026-12-07', 200 * K))]), bao, M)).toBe('Đã nhận 200k tháng này'));
  it('chưa có buổi', () => expect(pendingSummary(st([]), bao, M)).toBe('Chưa có buổi chờ nhận'));
});

import { todayEntryAmount } from '../src/ui/IncomeRow';
describe('todayEntryAmount (Hôm nay): số bên phải', () => {
  it('còn buổi chờ: phần chưa nhận', () =>
    expect(todayEntryAmount(st([makeEntry('a', 'bao', M, '2026-12-02', 160 * K), got(makeEntry('b', 'bao', M, '2026-12-03', 449 * K))]), bao, M)).toEqual({ v: 160 * K, received: false }));
  it('nhận hết: số đã nhận, màu xanh', () => expect(todayEntryAmount(st([got(makeEntry('b', 'bao', M, '2026-12-07', 200 * K))]), bao, M)).toEqual({ v: 200 * K, received: true }));
  it('chưa có gì: 0', () => expect(todayEntryAmount(st([]), bao, M)).toEqual({ v: 0, received: false }));
});
