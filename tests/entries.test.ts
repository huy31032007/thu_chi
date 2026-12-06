import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { effectiveItems, monthOccurrences, summaryOf } from '../src/app/derive';
import { emptyState, migrate, type AppState } from '../src/app/migrate';
import {
  addItemEntry,
  applyRemoteState,
  copyFromMonth,
  deleteGroup,
  deleteItem,
  deleteItemEntry,
  getState,
  onCommit,
  receiveAllEntries,
  toggleEntryReceived,
  toggleItemReceived,
  undo,
  updateItemEntry,
} from '../src/app/state';
import { mergeStates } from '../src/app/sync';
import { applyEntries, entryAmount, entryLedgerId, entryStats, makeEntry, pendingEntryStats, repairEntries, sortEntries, validateEntry } from '../src/core/entries';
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

  it('chép tháng trước: buổi ghi trên kế hoạch mượn vẫn thuộc khoản (giữ id khoản khi tháng đang mượn)', () => {
    applyRemoteState({ ...seed(), months: { '2026-11': { id: '2026-11', items: [baoItem] } } });
    addItemEntry('bao', M, T, '100'); // tháng 12 chưa có kế hoạch riêng → mượn tháng 11
    copyFromMonth('2026-11', M);
    const s = getState();
    const copied = s.months[M].items[0];
    expect(copied.id).toBe('bao');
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

describe('khoản thu có buổi con không sinh lần phát sinh', () => {
  const occOf = () => monthOccurrences(getState(), M);
  const dated = (): AppState => ({ ...seed(), months: { [M]: { id: M, items: [{ ...baoItem, dateRule: { kind: 'day', day: 20 } }] } } });

  it('có buổi con thì bỏ lần phát sinh; xoá hết buổi vẫn không dự kiến tiền (khoản đã ghi theo buổi: chưa dạy = 0đ)', () => {
    applyRemoteState(dated());
    expect(occOf().map((o) => o.itemId)).toEqual(['bao']);
    addItemEntry('bao', M, T, '100');
    expect(occOf()).toEqual([]);
    deleteItemEntry(getState().entries[0].id);
    expect(occOf()).toEqual([]);
    expect(effectiveItems(getState(), M)[0].amount).toBe(0);
  });

  it('tháng sau chưa dạy buổi nào: không mang tiền tháng này sang (0đ, không lần phát sinh)', () => {
    const base = dated();
    applyRemoteState({ ...base, months: { ...base.months, '2027-01': { id: '2027-01', items: [{ ...baoItem, dateRule: { kind: 'day', day: 20 } }] } } });
    addItemEntry('bao', M, T, '100');
    expect(monthOccurrences(getState(), '2027-01')).toEqual([]);
    expect(effectiveItems(getState(), '2027-01')[0].amount).toBe(0);
    expect(effectiveItems(getState(), M)[0].amount).toBe(100 * K);
  });

  it('đã "nhận cả tháng" rồi thêm buổi nhận luôn: chuyển sang từng buổi, số dư giữ rồi cộng thêm, không đếm đôi', () => {
    applyRemoteState(dated());
    toggleItemReceived('bao', M, T);
    const before = getState().balance;
    expect(addItemEntry('bao', M, T, '100', { received: true })).toEqual({ ok: true });
    const s = getState();
    expect(s.balance).toBe(before + 100 * K);
    expect(Object.keys(s.status).filter((k) => k.startsWith(`${M}:bao:`))).toEqual([]);
    expect(s.entries).toHaveLength(2);
    expect(s.entries.every((e) => e.received)).toBe(true);
  });

  it('dấu 0đ "nhận cả tháng" thì bỏ đi, chỉ còn buổi mới', () => {
    applyRemoteState({ ...dated(), status: { [`${M}:bao:0`]: { state: 'done', amount: 0, at: T } } });
    expect(addItemEntry('bao', M, T, '200', { received: true })).toEqual({ ok: true });
    const s = getState();
    expect(s.entries).toHaveLength(1);
    expect(s.status).toEqual({});
  });

  it('status của tháng khác không chặn', () => {
    applyRemoteState({ ...dated(), status: { '2026-11:bao:0': { state: 'done', amount: 1, at: '2026-11-05' } } });
    expect(addItemEntry('bao', M, T, '100')).toEqual({ ok: true });
  });
});

describe('addItemEntry với received: một bước hoàn tác', () => {
  it('thêm và nhận luôn: số dư cộng, bút toán ent:<id>, ngày nhận = t', () => {
    expect(addItemEntry('bao', M, T, '160', { date: '2026-12-03', received: true })).toEqual({ ok: true });
    const s = getState();
    const e = s.entries[0];
    expect([s.balance, e.received, e.receivedAt, e.date]).toEqual([1_160 * K, true, T, '2026-12-03']);
    expect(s.ledger).toHaveLength(1);
    expect(s.ledger[0]).toMatchObject({ kind: 'income', id: entryLedgerId(e.id), amount: 160 * K, date: T, monthId: M });
  });

  it('một lần Hoàn tác gỡ cả buổi lẫn tiền', () => {
    const before = getState();
    addItemEntry('bao', M, T, '160', { received: true });
    expect(undo(lastToken)).toBe(true);
    expect(getState()).toBe(before);
  });

  it('nhận luôn rồi xoá buổi: tiền trả lại', () => {
    addItemEntry('bao', M, T, '160', { received: true });
    deleteItemEntry(getState().entries[0].id);
    expect([getState().balance, getState().ledger.length]).toEqual([1_000 * K, 0]);
  });
});

describe('repairEntries (chuẩn hoá sau khi gộp)', () => {
  const inc = (id: string, amount: number, date = T) => ({ kind: 'income' as const, id, date, monthId: M, amount, label: 'Dạy bảo' });
  const st = (over: Partial<AppState> = {}): AppState => ({ ...seed(), ...over });
  const got = { ...makeEntry('a', 'bao', M, T, 100 * K), received: true, receivedAt: '2026-12-11' };
  const not = makeEntry('b', 'bao', M, T, 50 * K);

  it('không có gì lệch → trả lại đúng đối tượng cũ', () => {
    const s = st({ entries: [got, not], ledger: [inc('ent:a', 100 * K, '2026-12-11')] });
    expect(repairEntries(s)).toBe(s);
  });

  it('buổi đã nhận mà thiếu bút toán → thêm (ngày = receivedAt); idempotent', () => {
    const r = repairEntries(st({ entries: [got] }));
    expect(r.ledger).toEqual([{ kind: 'income', id: 'ent:a', date: '2026-12-11', monthId: M, amount: 100 * K, label: 'Dạy bảo' }]);
    expect(repairEntries(r)).toBe(r);
  });

  it('buổi chưa nhận mà còn bút toán → gỡ; bút toán mồ côi → gỡ; bút toán khác id không đụng', () => {
    const other = inc('conv:x', 5);
    const r = repairEntries(st({ entries: [not], ledger: [inc('ent:b', 50 * K), inc('ent:ghost', 9), other] }));
    expect(r.ledger).toEqual([other]);
  });

  it('số tiền bút toán khác buổi → sửa theo buổi, giữ ngày', () => {
    const r = repairEntries(st({ entries: [got], ledger: [inc('ent:a', 70 * K, '2026-12-03')] }));
    expect(r.ledger).toEqual([inc('ent:a', 100 * K, '2026-12-03')]);
  });

  it('buổi trỏ tới khoản không còn ở tháng nào → bỏ buổi và bút toán của nó', () => {
    const lost = { ...got, id: 'z', itemId: 'gone' };
    const r = repairEntries(st({ entries: [got, lost], ledger: [inc('ent:a', 100 * K), inc('ent:z', 100 * K)] }));
    expect(r.entries.map((e) => e.id)).toEqual(['a']);
    expect(r.ledger.map((e) => e.id)).toEqual(['ent:a']);
  });

  it('bút toán trùng id chỉ giữ một', () => {
    const r = repairEntries(st({ entries: [got], ledger: [inc('ent:a', 100 * K), inc('ent:a', 100 * K)] }));
    expect(r.ledger).toHaveLength(1);
  });
});

describe('đồng bộ buổi con: gộp hai máy', () => {
  const setup = () => {
    applyRemoteState(seed());
    addItemEntry('bao', M, T, '100');
    return getState();
  };

  it('A tích, B sửa số tiền → số tiền mới, đã nhận, số dư theo số tiền mới', () => {
    const base = setup();
    const id = base.entries[0].id;
    toggleEntryReceived(id, T);
    const local = getState();
    applyRemoteState(base);
    updateItemEntry(id, { amountText: '150' });
    const remote = getState();
    const m = mergeStates(base, local, remote);
    expect(m.entries[0]).toMatchObject({ amount: 150 * K, received: true });
    expect(m.ledger).toEqual([expect.objectContaining({ id: entryLedgerId(id), amount: 150 * K })]);
    expect(m.balance).toBe(1_150 * K);
    expect(mergeStates(base, m, m)).toEqual(m);
  });

  it('A xoá buổi đã nhận, B sửa số tiền → giữ bản sửa của B (buổi còn, đã nhận, tiền khớp)', () => {
    const base0 = setup();
    const id = base0.entries[0].id;
    toggleEntryReceived(id, T);
    const base = getState();
    deleteItemEntry(id);
    const local = getState();
    applyRemoteState(base);
    updateItemEntry(id, { amountText: '120' });
    const remote = getState();
    const m = mergeStates(base, local, remote);
    expect(m.entries).toHaveLength(1);
    expect(m.entries[0]).toMatchObject({ amount: 120 * K, received: true });
    expect(m.balance).toBe(1_120 * K);
    expect(m.ledger.filter((l) => l.id === entryLedgerId(id))).toHaveLength(1);
  });

  it('A xoá khoản thu, B tích một buổi của nó → buổi mồ côi và tiền của nó bị gỡ', () => {
    const base = setup();
    const id = base.entries[0].id;
    deleteItem(M, baoItem);
    const local = getState();
    applyRemoteState(base);
    toggleEntryReceived(id, T);
    const remote = getState();
    const m = mergeStates(base, local, remote);
    expect([m.entries.length, m.ledger.length, m.balance]).toEqual([0, 0, 1_000 * K]);
  });
});

describe('số buổi + đơn giá chốt', () => {
  it('count mặc định 1; amount = rate × count; count sai bị từ chối', () => {
    const one = makeEntry('a', 'bao', M, T, null, undefined, { rate: 160 * K });
    expect([one.amount, one.count, one.rate]).toEqual([160 * K, undefined, 160 * K]);
    const three = makeEntry('b', 'bao', M, T, null, undefined, { rate: 160 * K, count: 3 });
    expect([three.amount, three.count]).toEqual([480 * K, 3]);
    expect(entryAmount(160 * K, 3)).toBe(480 * K);
    expect(makeEntry('c', 'bao', M, T, 500 * K, undefined, { rate: 160 * K, count: 3 }).amount).toBe(500 * K);
    for (const bad of [0, -1, 1.5, 201, NaN]) {
      expect(validateEntry(T, 1, bad)).toMatch(/số buổi/i);
      expect(() => makeEntry('x', 'bao', M, T, 1, undefined, { count: bad })).toThrow();
    }
    expect(validateEntry(T, 1, 200)).toBeNull();
  });

  it('entryStats đếm số buổi, tổng tiền theo amount', () => {
    const xs = [makeEntry('a', 'bao', M, T, null, undefined, { rate: 100, count: 3 }), makeEntry('b', 'bao', M, T, 50)];
    expect(entryStats(xs)).toEqual({ count: 4, total: 350, received: 0, pending: 350 });
  });

  it('thêm buổi chốt đơn giá; đổi đơn giá khoản không đổi buổi cũ; sửa số buổi dùng rate của buổi', () => {
    const priced = { ...baoItem, unitAmount: 160 * K, amount: 160 * K };
    applyRemoteState({ ...seed(), months: { [M]: { id: M, items: [priced] } } });
    expect(addItemEntry('bao', M, T, '480', { count: 3 })).toEqual({ ok: true });
    expect(addItemEntry('bao', M, T, '100', { count: 2 })).toEqual({ ok: true });
    const [a, b] = getState().entries;
    expect([a.amount, a.count, a.rate]).toEqual([480 * K, 3, 160 * K]);
    expect([b.amount, b.count, b.rate]).toEqual([100 * K, 2, undefined]);
    const next = { ...getState(), months: { [M]: { id: M, items: [{ ...priced, unitAmount: 200 * K, amount: 200 * K }] } } };
    applyRemoteState(next);
    expect(getState().entries[0].amount).toBe(480 * K);
    expect(updateItemEntry(a.id, { count: 4 })).toEqual({ ok: true });
    const a2 = getState().entries.find((e) => e.id === a.id)!;
    expect([a2.amount, a2.count, a2.rate]).toEqual([640 * K, 4, 160 * K]);
    expect(updateItemEntry(a.id, { count: 0 }).ok).toBe(false);
    expect(updateItemEntry(b.id, { count: 5 })).toEqual({ ok: true });
    expect(getState().entries.find((e) => e.id === b.id)!.amount).toBe(100 * K);
  });

  it('buổi nhiều buổi đã nhận cộng đúng tiền của buổi vào số dư', () => {
    const priced = { ...baoItem, unitAmount: 160 * K, amount: 160 * K };
    applyRemoteState({ ...seed(), months: { [M]: { id: M, items: [priced] } } });
    addItemEntry('bao', M, T, '480', { count: 3 });
    toggleEntryReceived(getState().entries[0].id, T);
    expect(getState().balance).toBe(1_480 * K);
  });
});

describe('khoản dạy kèm chưa có buổi nào trong tháng', () => {
  it('tiền = 0, không dùng số dự kiến/tiền tháng trước còn trong kế hoạch', async () => {
    const { applyEntries } = await import('../src/core/entries');
    const it0 = { id: 'day', section: 'income', label: 'Dạy bảo', unitAmount: 449_000, quantity: 1, amount: 449_000, tracksEntries: true } as unknown as import('../src/core/types').PlanItem;
    const prev = { id: 'e1', itemId: 'day', monthId: '2026-11', date: '2026-11-20', amount: 449_000, received: true } as const;
    const [x] = applyEntries([it0], [prev], '2026-12');
    expect([x.amount, x.entryCount, x.entryTotal]).toEqual([0, 0, 0]);
    const [y] = applyEntries([it0], [prev], '2026-11');
    expect([y.amount, y.entryCount]).toEqual([449_000, 1]);
  });
});

describe('tiền tháng trước tích "đã nhận" ở tháng sau không thành buổi của tháng sau', () => {
  // Tháng 12 từng mượn kế hoạch tháng 11 (số tiền 449k = tổng buổi tháng 11); tích "đã nhận" ở tháng 12 rồi + buổi 160k.
  const N = '2026-11';
  const tracked: PlanItem = { ...baoItem, unitAmount: 160 * K, amount: 449 * K, tracksEntries: true };
  const carried = (): AppState => ({
    ...seed(),
    balance: 1_449 * K,
    months: { [N]: { id: N, items: [tracked] } },
    entries: [makeEntry('n1', 'bao', N, '2026-11-20', 449 * K)],
    status: { [`${M}:bao:0`]: { state: 'done', amount: 449 * K, at: '2026-12-02' } },
  });

  it('+ buổi 160k: tháng 12 chỉ có 1 buổi 160k; 449k thành khoản thu thường, số dư giữ nguyên', () => {
    applyRemoteState(carried());
    expect(addItemEntry('bao', M, T, '160')).toEqual({ ok: true });
    const s = getState();
    expect(effectiveItems(s, M)[0]).toMatchObject({ amount: 160 * K, entryCount: 1, entryReceived: 0 });
    expect(s.balance).toBe(1_449 * K);
    expect(s.status).toEqual({});
    expect(s.entries.map((e) => e.id).filter((id) => id.startsWith('ms:'))).toEqual([]);
    expect(s.ledger.filter((l) => l.kind === 'income').map((l) => [l.id, l.amount, l.date])).toEqual([[`ms:${M}:bao:0`, 449 * K, '2026-12-02']]);
  });

  it('dữ liệu đã lỡ có buổi "Đã nhận cả tháng" thì được sửa khi nạp / đồng bộ, số dư không đổi', () => {
    const msId = `ms:${M}:bao:0`;
    const broken: AppState = {
      ...carried(),
      status: {},
      entries: [makeEntry('n1', 'bao', N, '2026-11-20', 449 * K), { id: msId, itemId: 'bao', monthId: M, date: '2026-12-02', amount: 449 * K, note: 'Đã nhận cả tháng', received: true, receivedAt: '2026-12-02' }, makeEntry('d1', 'bao', M, T, 160 * K)],
      ledger: [{ kind: 'income', id: entryLedgerId(msId), date: '2026-12-02', monthId: M, amount: 449 * K, label: 'Dạy bảo' }],
    };
    const fixed = migrate(structuredClone(broken));
    expect(fixed.balance).toBe(1_449 * K);
    expect(effectiveItems(fixed, M)[0]).toMatchObject({ amount: 160 * K, entryCount: 1 });
    expect(fixed.ledger.map((l) => [l.id, l.kind === 'income' ? l.amount : 0])).toEqual([[msId, 449 * K]]);
    expect(migrate(structuredClone(fixed))).toEqual(fixed);
    const merged = mergeStates(broken, broken, broken);
    expect(merged.balance).toBe(1_449 * K);
    expect(merged.entries.map((e) => e.id)).toEqual(['n1', 'd1']);
  });

  it('khoản mới bắt đầu ghi buổi (tháng trước chưa có buổi) vẫn giữ cách cũ: dấu cả tháng thành một buổi đã nhận', () => {
    applyRemoteState({ ...carried(), entries: [] });
    addItemEntry('bao', M, T, '160');
    expect(getState().entries.map((e) => e.id)).toContain(`ms:${M}:bao:0`);
  });
});

describe('buổi nhận cuối tháng cộng dồn, tích đã nhận thì về 0; buổi nhận luôn cộng thẳng số dư', () => {
  it('chưa nhận cộng dồn; receiveAllEntries nhận hết một lần (hoàn tác được), phần chưa nhận về 0, đã nhận lũy kế', () => {
    addItemEntry('bao', M, T, '160');
    addItemEntry('bao', M, T, '160');
    addItemEntry('bao', M, T, '200', { received: true });
    const s0 = getState();
    expect(s0.balance).toBe(1_200 * K);
    expect(pendingEntryStats(s0.entries, 'bao', M)).toEqual({ count: 2, total: 320 * K, received: 0, pending: 320 * K });
    expect(effectiveItems(s0, M)[0]).toMatchObject({ entryReceived: 200 * K });
    expect(receiveAllEntries('bao', M, T)).toBe(true);
    const s1 = getState();
    expect(s1.balance).toBe(1_520 * K);
    expect(pendingEntryStats(s1.entries, 'bao', M).count).toBe(0);
    expect(effectiveItems(s1, M)[0]).toMatchObject({ entryReceived: 520 * K });
    expect(receiveAllEntries('bao', M, T)).toBe(false);
    undo(lastToken);
    expect(getState().balance).toBe(1_200 * K);
    expect(pendingEntryStats(getState().entries, 'bao', M).count).toBe(2);
  });

  it('số buổi trong một dòng được đếm đủ', () => {
    addItemEntry('bao', M, T, '320', { count: 2 });
    expect(pendingEntryStats(getState().entries, 'bao', M)).toMatchObject({ count: 2, pending: 320 * K });
  });
});
