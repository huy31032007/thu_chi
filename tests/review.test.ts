// Các lỗi tìm được khi soát logic/dữ liệu (buổi con, tích đã nhận, chép tháng, xoá khoản, chốt tháng, đồng bộ, migration).
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { effectiveItems, monthOccurrences, summaryOf, todayView } from '../src/app/derive';
import { emptyState, migrate, type AppState } from '../src/app/migrate';
import {
  addItemEntry,
  applyRemoteState,
  copyFromMonth,
  deleteEntry,
  deleteItem,
  getState,
  monthClose,
  toggleEntryReceived,
  toggleItemReceived,
  toggleOccurrence,
  updateItem,
  updateItemEntry,
} from '../src/app/state';
import { mergeStates, moneyFromOps } from '../src/app/sync';
import { entriesOfItem, entryLedgerId, foldMonthStatus, MONTH_STATUS_NOTE, repairEntries } from '../src/core/entries';
import { makePlanItem } from '../src/core/plan';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const T = '2026-12-10';
const M = '2026-12';
const N = '2026-11';

const income = (id: string, label: string, amount: number, extra: Partial<PlanItem> = {}): PlanItem => ({
  ...makePlanItem({ section: 'income', sourceText: label, label, unitAmount: amount, quantity: 1, amount }, id),
  groupId: 'thu-co-dinh',
  dateRule: { kind: 'none' },
  dateIsGuess: false,
  ...extra,
});
const start = (months: AppState['months'], extra: Partial<AppState> = {}): AppState => ({ ...emptyState(), balance: 1_000 * K, balanceSetAt: '2026-11-01', months, ...extra });
/** Số dư phải luôn = phần ngoài thao tác ban đầu + ảnh hưởng của các thao tác (bất biến mà đồng bộ dựa vào). */
const rest = (s: AppState) => s.balance - moneyFromOps(s).balance;

beforeEach(() => applyRemoteState(start({})));

describe('tích "đã nhận" khoản thu về nhiều lần trong tháng (hằng tuần)', () => {
  // Dạy 4 buổi thứ Bảy, 200k mỗi buổi → 4 lần phát sinh 200k.
  const weekly = income('w', 'Dạy Lan', 800 * K, { unitAmount: 200 * K, quantity: 4, dateRule: { kind: 'weekly', weekday: 6 } });

  it('tích ở Kế hoạch = nhận đủ cả 4 lần; Sắp tới không còn lần nào chờ; bỏ tích trả đúng tiền', () => {
    applyRemoteState(start({ [M]: { id: M, items: [weekly] } }));
    const occ = monthOccurrences(getState(), M);
    expect(occ.map((o) => o.amount)).toEqual([200 * K, 200 * K, 200 * K, 200 * K]);
    toggleItemReceived('w', M, T);
    let s = getState();
    expect(s.balance).toBe(1_800 * K);
    expect(occ.every((o) => s.status[o.id]?.state === 'done')).toBe(true);
    // Trước đây chỉ `:0` được đánh dấu (cả 800k) → 3 lần còn "chờ": dự phóng đếm thêm 600k, tích tiếp ở Sắp tới cộng tiền lần hai.
    expect(todayView(s, T).occ.filter((o) => o.itemId === 'w' && o.monthId === M && !s.status[o.id])).toEqual([]);
    expect(rest(s)).toBe(1_000 * K);
    toggleItemReceived('w', M, T);
    s = getState();
    expect([s.balance, Object.keys(s.status)]).toEqual([1_000 * K, []]);
  });

  it('một lần đã tích riêng ở Sắp tới thì tích cả tháng chỉ cộng các lần còn lại', () => {
    applyRemoteState(start({ [M]: { id: M, items: [weekly] } }));
    const occ = monthOccurrences(getState(), M);
    toggleOccurrence(occ[2], T);
    expect(getState().balance).toBe(1_200 * K);
    toggleItemReceived('w', M, T);
    expect(getState().balance).toBe(1_800 * K);
    toggleItemReceived('w', M, T);
    const s = getState();
    expect([s.balance, Object.keys(s.status), Object.keys(s.splits)]).toEqual([1_000 * K, [], []]);
  });
});

describe('"Chép từ tháng trước" khi tháng đang mượn kế hoạch', () => {
  const luong = income('luong', 'Lương', 10_000 * K, { dateRule: { kind: 'day', day: 5 } });

  it('khoản đã nhận trong tháng mượn vẫn là đã nhận sau khi chép (không hiện lại để tích lần hai)', () => {
    applyRemoteState(start({ [N]: { id: N, items: [luong] } }));
    const occ = monthOccurrences(getState(), M)[0];
    toggleOccurrence(occ, T);
    expect(getState().balance).toBe(11_000 * K);
    copyFromMonth(N, M);
    const s = getState();
    const after = monthOccurrences(s, M);
    expect(after).toHaveLength(1);
    expect(s.status[after[0].id]?.state).toBe('done');
    expect(todayView(s, T).occ.filter((o) => o.monthId === M && o.section === 'income' && !s.status[o.id])).toEqual([]);
  });

  it('chép từ tháng KHÔNG phải tháng đang mượn → id mới như cũ', () => {
    applyRemoteState(start({ '2026-10': { id: '2026-10', items: [income('a', 'A', 1)] }, [N]: { id: N, items: [luong] } }));
    copyFromMonth('2026-10', M);
    expect(getState().months[M].items[0].id).not.toBe('a');
  });
});

describe('xoá khoản ở một tháng không đụng buổi của tháng khác còn giữ khoản cùng id', () => {
  const lan = income('lan', 'Lan', 0, { tracksEntries: true });

  it('tháng 11 và 12 cùng có khoản "lan" (chép giữ id / dữ liệu chuyển đổi): xoá ở tháng 12 giữ buổi + tiền tháng 11', () => {
    applyRemoteState(start({ [N]: { id: N, items: [lan] }, [M]: { id: M, items: [lan, income('x', 'X', 1)] } }));
    addItemEntry('lan', N, '2026-11-20', '200', { received: true });
    addItemEntry('lan', M, T, '150', { received: true });
    expect(getState().balance).toBe(1_350 * K);
    deleteItem(M, lan);
    const s = getState();
    expect(s.entries.map((e) => [e.monthId, e.amount])).toEqual([[N, 200 * K]]);
    expect(s.balance).toBe(1_200 * K);
    expect(effectiveItems(s, N)[0].amount).toBe(200 * K);
    expect(repairEntries(s)).toBe(s);
  });

  it('tháng chỉ mượn kế hoạch của tháng bị xoá khoản → buổi ở đó bỏ theo, tiền trả lại (như trước)', () => {
    applyRemoteState(start({ [N]: { id: N, items: [lan, income('x', 'X', 1)] } }));
    addItemEntry('lan', M, T, '150', { received: true }); // tháng 12 mượn tháng 11
    deleteItem(N, lan);
    const s = getState();
    expect([s.entries.length, s.ledger.length, s.balance]).toEqual([0, 0, 1_000 * K]);
  });
});

describe('chốt tháng: khoản thu không có ngày đã tích "đã nhận"', () => {
  it('vào Thu thực tế (trước đây bị bỏ vì không có lần phát sinh)', () => {
    applyRemoteState(start({ [M]: { id: M, items: [income('bo', 'Bố cho', 1_600 * K)] } }));
    expect(monthOccurrences(getState(), M)).toEqual([]);
    toggleItemReceived('bo', M, T);
    const c = monthClose(M, T);
    expect(c.actualIncome).toBe(1_600 * K);
    expect(c.actualNet).toBe(1_600 * K);
  });
});

describe('đồng bộ: máy A tích "nhận cả tháng", máy B thêm buổi con cho cùng khoản', () => {
  const bao = income('bao', 'Dạy Bảo', 424 * K, { dateRule: { kind: 'day', day: 20 } });

  function scenario() {
    const base = start({ [M]: { id: M, items: [bao] } });
    applyRemoteState(base);
    toggleItemReceived('bao', M, '2026-12-08');
    const a = getState();
    applyRemoteState(base);
    addItemEntry('bao', M, T, '160', { received: true });
    addItemEntry('bao', M, T, '200');
    const b = getState();
    return { base, a, b };
  }

  it('dấu cả tháng thành một buổi đã nhận hiện được; số dư = cả hai khoản tiền; không có tiền ẩn', () => {
    const { base, a, b } = scenario();
    const m = mergeStates(base, a, b);
    expect(m.balance).toBe(1_000 * K + 424 * K + 160 * K);
    expect(m.status).toEqual({});
    const ms = m.entries.find((e) => e.id === `ms:${M}:bao:0`);
    expect(ms).toMatchObject({ itemId: 'bao', monthId: M, amount: 424 * K, received: true, receivedAt: '2026-12-08', note: MONTH_STATUS_NOTE });
    expect(m.ledger.filter((l) => l.id === entryLedgerId(ms!.id))).toHaveLength(1);
    // Khoản giờ = tổng các buổi (424 + 160 + 200), đã nhận 584k — khớp số dư.
    expect(effectiveItems(m, M)[0]).toMatchObject({ amount: 784 * K, entryReceived: 584 * K });
    expect(summaryOf(m, M).income).toBe(784 * K);
    expect(repairEntries(m)).toBe(m);
    expect(foldMonthStatus(m)).toBe(m);
    expect(rest(m)).toBe(1_000 * K);
    // Hội tụ: gộp theo chiều ngược lại ra cùng tiền và cùng buổi.
    const m2 = mergeStates(base, b, a);
    expect(m2.balance).toBe(m.balance);
    expect(m2.entries.map((e) => e.id).sort()).toEqual(m.entries.map((e) => e.id).sort());
    // Bỏ nhận buổi "cả tháng" trả đúng 424k.
    applyRemoteState(m);
    toggleEntryReceived(ms!.id, T);
    expect(getState().balance).toBe(1_160 * K);
  });

  it('chỉ chuyển khi khoản THẬT SỰ có buổi trong tháng đó; khoản chi / tháng khác không đụng', () => {
    const s = { ...start({ [M]: { id: M, items: [bao] } }), status: { [`${M}:bao:0`]: { state: 'done' as const, amount: 1, at: T } } };
    expect(foldMonthStatus(s)).toBe(s);
  });
});

describe('migration: Đi dạy gắn vào khoản thu cùng tên đã "nhận cả tháng"', () => {
  it('dấu cả tháng thành buổi đã nhận, số dư giữ nguyên, không còn tiền ẩn', () => {
    const base = { sourceText: 'Lan 800', priority: 0, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false, isRemainder: false };
    const raw = {
      schemaVersion: 5,
      balance: 3_000_000,
      months: { '2026-10': { id: '2026-10', items: [{ ...base, id: 'lan', section: 'income', label: 'Lan', unitAmount: 800_000, quantity: 1, amount: 800_000, dateRule: { kind: 'day', day: 5 }, groupId: 'thu-co-dinh' }] } },
      status: { '2026-10:lan:0': { state: 'done', amount: 800_000, at: '2026-10-05' } },
      ledger: [],
      students: [{ id: 's1', name: 'Lan', rate: 200_000, createdAt: '2026-10-01' }],
      teachSessions: [{ id: 'a', studentId: 's1', date: '2026-10-12', rate: 200_000 }],
      teachPayments: [],
    };
    const s = migrate(raw);
    expect(s.balance).toBe(3_000_000);
    expect(s.status).toEqual({});
    expect(s.entries.map((e) => [e.id, e.itemId, e.amount, e.received])).toEqual([
      ['te:a', 'lan', 200_000, false],
      ['ms:2026-10:lan:0', 'lan', 800_000, true],
    ]);
    expect(s.ledger.map((l) => [l.id, l.kind === 'income' ? l.amount : 0])).toEqual([['ent:ms:2026-10:lan:0', 800_000]]);
    expect(repairEntries(s)).toBe(s);
    expect(migrate(structuredClone(s))).toEqual(s);
  });
});

describe('đồng bộ: khoản cùng id ở hai tháng, đổi nhóm ở một tháng', () => {
  it('dấu đã nhận tháng 11 vẫn tính là tiền VÀO khi máy kia đổi khoản cùng id ở tháng 12 thành khoản chi', () => {
    const x = income('x', 'Thưởng', 10 * K, { dateRule: { kind: 'day', day: 5 } });
    const base = start({ [N]: { id: N, items: [x] }, [M]: { id: M, items: [x, income('y', 'Y', 1)] } });
    // Máy A: tháng 12 đổi "Thưởng" thành khoản chi (không đụng tiền).
    const local: AppState = { ...base, months: { ...base.months, [M]: { id: M, items: [{ ...x, section: 'expense' }, income('y', 'Y', 1)] } } };
    // Máy B: tích đã nhận "Thưởng" tháng 11 (+10k).
    const remote: AppState = { ...base, status: { [`${N}:x:0`]: { state: 'done', amount: 10 * K, at: '2026-11-05' } }, balance: base.balance + 10 * K };
    expect(moneyFromOps(remote).balance).toBe(10 * K);
    const m = mergeStates(base, local, remote);
    expect(m.balance).toBe(1_010 * K); // trước đây 990k: dấu tháng 11 bị tính theo nhóm "chi" của tháng 12
  });
});

describe('góp ý của reviewer giao diện (phần logic)', () => {
  const bao = income('bao', 'Dạy Bảo', 0, { tracksEntries: true });

  it('buổi cùng ngày: buổi thêm sau đứng đầu (không theo id ngẫu nhiên) → "buổi gần nhất" đúng', () => {
    applyRemoteState(start({ [M]: { id: M, items: [bao] } }));
    addItemEntry('bao', M, T, '150');
    addItemEntry('bao', M, T, '180');
    addItemEntry('bao', M, T, '200');
    const s = getState();
    // Đặt id theo thứ tự ngược để chắc thứ tự không đến từ id.
    const ids = ['zz', 'mm', 'aa'];
    const xs = s.entries.map((e, i) => ({ ...e, id: ids[i] }));
    expect(entriesOfItem(xs, 'bao', M).map((e) => e.amount)).toEqual([200 * K, 180 * K, 150 * K]);
    expect(entriesOfItem(s.entries, 'bao', M)[0].amount).toBe(200 * K);
  });

  it('sửa ngày buổi sang tháng khác: buổi chuyển sang tháng của ngày mới; tiền đã nhận giữ ngày/tháng nhận', () => {
    applyRemoteState(start({ [N]: { id: N, items: [bao] } })); // tháng 12 mượn kế hoạch tháng 11
    addItemEntry('bao', M, T, '160', { received: true });
    const id = getState().entries[0].id;
    expect(updateItemEntry(id, { date: '2026-11-30' })).toEqual({ ok: true });
    const s = getState();
    expect(s.entries[0]).toMatchObject({ monthId: N, date: '2026-11-30', received: true });
    expect(s.ledger).toEqual([expect.objectContaining({ id: entryLedgerId(id), date: T, monthId: M, amount: 160 * K })]);
    expect(s.balance).toBe(1_160 * K);
    expect([effectiveItems(s, N)[0].amount, effectiveItems(s, M)[0].amount]).toEqual([160 * K, 0]);
    expect(repairEntries(s)).toBe(s);
  });

  it('dời buổi sang tháng mà khoản không có trong kế hoạch / đã nhận cả tháng → từ chối, kèm thông báo', () => {
    applyRemoteState(start({ [N]: { id: N, items: [income('khac', 'Khác', 1)] }, [M]: { id: M, items: [bao] } }));
    addItemEntry('bao', M, T, '160');
    const id = getState().entries[0].id;
    const r = updateItemEntry(id, { date: '2026-11-30' });
    expect(r).toEqual({ ok: false, field: 'date', message: 'Khoản này không có trong kế hoạch tháng 11. Chọn ngày trong tháng 12.' });
    applyRemoteState({ ...start({ [M]: { id: M, items: [bao] } }), entries: getState().entries, status: { '2027-01:bao:0': { state: 'done', amount: 5, at: '2027-01-02' } } });
    expect(updateItemEntry(id, { date: '2027-01-03' })).toMatchObject({ ok: false, field: 'date' });
    expect(getState().entries[0].monthId).toBe(M);
  });

  it('đổi khoản thu có buổi con / đã đánh dấu sang Chi → từ chối; đổi thư mục, đổi tên vẫn được', () => {
    applyRemoteState(start({ [M]: { id: M, items: [bao, income('luong', 'Lương', 5_000 * K, { dateRule: { kind: 'day', day: 5 } })] } }));
    addItemEntry('bao', M, T, '160', { received: true });
    expect(updateItem(M, 'bao', { section: 'expense' })).toBe('Khoản này đang có buổi con. Xoá các buổi trước khi đổi sang nhóm khác.');
    expect(effectiveItems(getState(), M)[0].section).toBe('income');
    expect(updateItem(M, 'bao', { section: 'income', label: 'Dạy Bảo 2', groupId: 'khac' })).toBeNull();
    toggleItemReceived('luong', M, T);
    expect(updateItem(M, 'luong', { section: 'expense' })).toMatch(/đã đánh dấu/);
    toggleItemReceived('luong', M, T);
    expect(updateItem(M, 'luong', { section: 'expense' })).toBeNull();
    expect(getState().balance).toBe(1_160 * K);
  });

  it('không xoá riêng bút toán tiền vào của buổi con (phải bỏ tích / xoá buổi)', () => {
    applyRemoteState(start({ [M]: { id: M, items: [bao] } }));
    addItemEntry('bao', M, T, '160', { received: true });
    const before = getState();
    deleteEntry(entryLedgerId(before.entries[0].id));
    expect(getState()).toBe(before);
  });
});
