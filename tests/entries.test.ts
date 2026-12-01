import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { effectiveItems, summaryOf } from '../src/app/derive';
import { emptyState, type AppState } from '../src/app/migrate';
import {
  addItemEntry,
  applyRemoteState,
  copyFromMonth,
  deleteGroup,
  deleteItem,
  deleteItemEntry,
  getState,
  onCommit,
  toggleEntryReceived,
  toggleItemReceived,
  undo,
  updateItemEntry,
} from '../src/app/state';
import { mergeStates } from '../src/app/sync';
import { applyEntries, entryLedgerId, entryStats, makeEntry, sortEntries, validateEntry } from '../src/core/entries';
import { makePlanItem } from '../src/core/plan';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const T = '2026-12-10';
const M = '2026-12';
const baoItem: PlanItem = {
  ...makePlanItem({ section: 'income', sourceText: 'Dạy bảo 424k', label: 'Dạy bảo', unitAmount: 424 * K, quantity: 1, amount: 424 * K }, 'bao'),
  groupId: 'thu-co-dinh',
  dateRule: { kind: 'none' },
  dateIsGuess: false,
};
const seed = (): AppState => ({ ...emptyState(), balance: 1_000 * K, balanceSetAt: '2026-12-01', months: { [M]: { id: M, items: [baoItem] } } });
let lastToken = 0;
onCommit((e) => (lastToken = e.token));
beforeEach(() => applyRemoteState(seed()));

describe('core/entries', () => {
  it('kiểm tra đầu vào, chuẩn hoá ghi chú, sắp mới nhất trước', () => {
    expect(validateEntry('2026-12-10', 160 * K)).toBeNull();
    expect(validateEntry('2026-02-30', 1)).toMatch(/ngày/i);
    expect(validateEntry(T, null)).toMatch(/số tiền/i);
    expect(validateEntry(T, -1)).toMatch(/số tiền/i);
    expect(validateEntry(T, 1.5)).toMatch(/số tiền/i);
    expect(validateEntry(T, 2e9)).toMatch(/lớn/i);
    expect(makeEntry('a', 'bao', M, T, 0).amount).toBe(0);
    expect(makeEntry('a', 'bao', M, T, 5, '  dạy   bù ').note).toBe('dạy bù');
    expect('note' in makeEntry('a', 'bao', M, T, 5, '  ')).toBe(false);
    expect(() => makeEntry('a', 'bao', M, '2026-13-01', 5)).toThrow();
    const xs = [makeEntry('1', 'bao', M, '2026-12-02', 1), makeEntry('2', 'bao', M, '2026-12-09', 1), makeEntry('3', 'bao', M, '2026-12-09', 1)];
    expect(sortEntries(xs).map((e) => e.id)).toEqual(['3', '2', '1']);
    expect(entryStats([{ ...xs[0], amount: 100, received: true }, { ...xs[1], amount: 50 }])).toEqual({ count: 2, total: 150, received: 100, pending: 50 });
  });

  it('applyEntries: có buổi thì tiền = tổng buổi; chưa có thì giữ số dự kiến; giữ tham chiếu khi không đổi', () => {
    const es = [{ ...makeEntry('a', 'bao', M, T, 100 * K), received: true }, makeEntry('b', 'bao', M, T, 80 * K), makeEntry('c', 'bao', '2026-11', T.replace('12', '11'), 999 * K)];
    const [x] = applyEntries([baoItem], es, M);
    expect([x.amount, x.entryCount, x.entryTotal, x.entryReceived]).toEqual([180 * K, 2, 180 * K, 100 * K]);
    expect(applyEntries([baoItem], [], M)[0].amount).toBe(424 * K);
    const items = [baoItem];
    expect(applyEntries(items, [], M)).toBe(items);
    const once = applyEntries(items, es, M);
    expect(applyEntries(once, es, M)).toBe(once);
    const exp = { ...baoItem, section: 'expense' as const };
    expect(applyEntries([exp], es, M)[0]).toBe(exp); // khoản chi không đổi
  });
});

describe('thêm / tích đã nhận buổi con', () => {
  it('thêm buổi: tổng khoản thu và tổng Thu tháng nhảy theo; chưa tích thì chưa cộng tiền', () => {
    expect(addItemEntry('bao', M, T, '100')).toEqual({ ok: true });
    expect(addItemEntry('bao', M, T, '150k', { date: '2026-12-03', note: 'dạy bù' })).toEqual({ ok: true });
    const s = getState();
    expect(s.balance).toBe(1_000 * K);
    const it = effectiveItems(s, M)[0];
    expect([it.amount, it.entryCount, it.entryReceived]).toEqual([250 * K, 2, 0]);
    expect(summaryOf(s, M).income).toBe(250 * K);
    expect(s.months[M].items[0].tracksEntries).toBe(true);
    expect(s.months[M].items[0].amount).toBe(424 * K); // số dự kiến gốc không bị ghi đè
  });

  it('lỗi nhập: khoản không tồn tại / không phải khoản thu / ngày sai / số tiền sai', () => {
    expect(addItemEntry('nope', M, T, '100')).toMatchObject({ ok: false });
    expect(addItemEntry('bao', M, T, 'abc')).toMatchObject({ ok: false, field: 'amount' });
    expect(addItemEntry('bao', M, T, '100', { date: '2026-13-40' })).toMatchObject({ ok: false, field: 'date' });
    expect(getState().entries).toEqual([]);
  });

  it('tích đã nhận cộng đúng tiền; bỏ tích trả lại; không cộng hai lần', () => {
    addItemEntry('bao', M, T, '160');
    const id = getState().entries[0].id;
    expect(toggleEntryReceived(id, T)).toBe(true);
    let s = getState();
    expect([s.balance, s.entries[0].received, s.entries[0].receivedAt]).toEqual([1_160 * K, true, T]);
    expect(s.ledger.map((e) => e.id)).toEqual([entryLedgerId(id)]);
    expect(effectiveItems(s, M)[0].entryReceived).toBe(160 * K);
    toggleEntryReceived(id, T);
    s = getState();
    expect([s.balance, s.entries[0].received, 'receivedAt' in s.entries[0], s.ledger.length]).toEqual([1_000 * K, false, false, 0]);
  });

  it('hoàn tác (Undo) việc tích trả đúng số dư', () => {
    addItemEntry('bao', M, T, '160');
    const before = getState();
    toggleEntryReceived(before.entries[0].id, T);
    expect(undo(lastToken)).toBe(true);
    expect(getState()).toBe(before);
  });

  it('sửa số tiền buổi đã nhận: số dư chỉnh theo chênh lệch; sửa ngày/ghi chú không đổi số dư', () => {
    addItemEntry('bao', M, T, '160');
    const id = getState().entries[0].id;
    toggleEntryReceived(id, T);
    expect(updateItemEntry(id, { amountText: '200', note: ' x ' })).toEqual({ ok: true });
    let s = getState();
    expect([s.balance, s.entries[0].amount, s.entries[0].note, s.ledger.length, s.ledger[0].kind === 'income' ? s.ledger[0].amount : -1]).toEqual([1_200 * K, 200 * K, 'x', 1, 200 * K]);
    updateItemEntry(id, { date: '2026-12-05' });
    s = getState();
    expect([s.balance, s.entries[0].date]).toEqual([1_200 * K, '2026-12-05']);
    expect(updateItemEntry(id, { amountText: 'xyz' })).toMatchObject({ ok: false, field: 'amount' });
    expect(updateItemEntry(id, { date: '2026-02-30' })).toMatchObject({ ok: false, field: 'date' });
    expect(updateItemEntry('nope', {})).toMatchObject({ ok: false });
  });

  it('xoá buổi đã nhận trả lại tiền; xoá buổi chưa nhận không đụng số dư', () => {
    addItemEntry('bao', M, T, '160');
    addItemEntry('bao', M, T, '40');
    const [a, b] = getState().entries;
    toggleEntryReceived(a.id, T);
    expect(deleteItemEntry(a.id)).toBe(true);
    expect([getState().balance, getState().ledger.length, getState().entries.length]).toEqual([1_000 * K, 0, 1]);
    expect(deleteItemEntry(b.id)).toBe(true);
    expect([getState().balance, getState().entries.length]).toEqual([1_000 * K, 0]);
    expect(deleteItemEntry('nope')).toBe(false);
  });

  it('xoá khoản thu (hoặc thư mục) trả lại tiền các buổi đã nhận; hoàn tác khôi phục tất cả', () => {
    addItemEntry('bao', M, T, '160');
    addItemEntry('bao', M, T, '40');
    toggleEntryReceived(getState().entries[0].id, T);
    const before = getState();
    deleteItem(M, baoItem);
    let s = getState();
    expect([s.balance, s.entries.length, s.ledger.length]).toEqual([1_000 * K, 0, 0]);
    expect(undo(lastToken)).toBe(true);
    expect(getState()).toBe(before);
    deleteGroup(M, 'thu-co-dinh');
    s = getState();
    expect([s.balance, s.entries.length, s.ledger.length]).toEqual([1_000 * K, 0, 0]);
  });

  it('chép tháng trước: buổi ghi trên kế hoạch mượn đi theo id khoản mới', () => {
    applyRemoteState({ ...seed(), months: { '2026-11': { id: '2026-11', items: [baoItem] } } });
    addItemEntry('bao', M, T, '100'); // tháng 12 chưa có kế hoạch riêng → mượn tháng 11
    copyFromMonth('2026-11', M);
    const s = getState();
    const copied = s.months[M].items[0];
    expect(copied.id).not.toBe('bao');
    expect(s.entries[0].itemId).toBe(copied.id);
    expect(effectiveItems(s, M)[0].amount).toBe(100 * K);
    expect(copied.tracksEntries).toBe(true);
  });
});

describe('tích đã nhận cho khoản thu không có buổi con', () => {
  it('cộng tiền, bỏ tích trả tiền, dùng cùng id lần phát sinh với Sắp tới', () => {
    expect(toggleItemReceived('bao', M, T)).toBe(true);
    let s = getState();
    expect(s.balance).toBe(1_424 * K);
    expect(s.status[`${M}:bao:0`]).toMatchObject({ state: 'done', amount: 424 * K, at: T });
    expect(Object.keys(s.splits)).toEqual([]); // không mở bảng chia
    toggleItemReceived('bao', M, T);
    s = getState();
    expect([s.balance, s.status[`${M}:bao:0`]]).toEqual([1_000 * K, undefined]);
  });
  it('khoản có buổi con thì không tích ở cấp khoản; khoản chi/không tồn tại bị từ chối', () => {
    addItemEntry('bao', M, T, '100');
    expect(toggleItemReceived('bao', M, T)).toBe(false);
    expect(toggleItemReceived('nope', M, T)).toBe(false);
    expect(getState().balance).toBe(1_000 * K);
  });
});

describe('đồng bộ: hai máy cùng tích một buổi chỉ cộng một lần', () => {
  it('gộp theo id bút toán', () => {
    addItemEntry('bao', M, T, '160');
    const base = getState();
    const id = base.entries[0].id;
    toggleEntryReceived(id, T);
    const local = getState();
    applyRemoteState(base);
    toggleEntryReceived(id, '2026-12-11');
    const remote = getState();
    const merged = mergeStates(base, local, remote);
    expect(merged.balance).toBe(1_160 * K);
    expect(merged.ledger.filter((e) => e.id === entryLedgerId(id))).toHaveLength(1);
    expect(merged.entries[0].received).toBe(true);
  });
  it('hai máy cùng thêm buổi khác nhau: giữ đủ cả hai', () => {
    const base = seed();
    applyRemoteState(base);
    addItemEntry('bao', M, T, '100');
    const local = getState();
    applyRemoteState(base);
    addItemEntry('bao', M, T, '200');
    const remote = getState();
    const merged = mergeStates(base, local, remote);
    expect(merged.entries.map((e) => e.amount).sort()).toEqual([100 * K, 200 * K]);
  });
});
