import { beforeEach, describe, expect, it, vi } from 'vitest';

// Không đụng IndexedDB / localStorage khi test store.
vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { effectiveItems } from '../src/app/derive';
import { emptyState, migrate, type AppState } from '../src/app/migrate';
import { addSession, applyRemoteState, copyFromMonth, deleteGroup, deleteItem, getState, onCommit, undo } from '../src/app/state';
import { GROUP_EXPENSE_EDU, makePlanItem } from '../src/core/plan';
import { sessionsDoneMap } from '../src/core/sessions';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const dayThem: PlanItem = {
  ...makePlanItem({ section: 'expense', sourceText: 'học thêm 160x4', label: 'học thêm', unitAmount: 160 * K, quantity: 4, amount: 640 * K }, 'old-day'),
  groupId: GROUP_EXPENSE_EDU,
  bySession: true,
  dateRule: { kind: 'day', day: 30 },
};

function seed(): AppState {
  return { ...emptyState(), months: { '2026-11': { id: '2026-11', items: [dayThem] } } };
}

let lastToken = 0;
onCommit((e) => (lastToken = e.token));

beforeEach(() => applyRemoteState(seed()));

describe('buổi ghi trên kế hoạch mượn của tháng trước', () => {
  it('tháng 12 chưa có kế hoạch: +1 buổi ghi theo id khoản tháng 11', () => {
    expect(addSession('old-day', 'học thêm', '2026-12', '2026-12-01')).toBe(true);
    addSession('old-day', 'học thêm', '2026-12', '2026-12-02');
    addSession('old-day', 'học thêm', '2026-12', '2026-12-03');
    addSession('old-day', 'học thêm', '2026-12', '2026-12-04');
    addSession('old-day', 'học thêm', '2026-12', '2026-12-05');
    const it = effectiveItems(getState(), '2026-12')[0];
    expect([it.sessionsDone, it.amount]).toEqual([5, 800 * K]);
  });

  it('"Chép từ tháng trước" giữ nguyên số buổi và tiền (không mồ côi)', () => {
    for (let d = 1; d <= 5; d++) addSession('old-day', 'học thêm', '2026-12', `2026-12-0${d}`);
    copyFromMonth('2026-11', '2026-12');
    const s = getState();
    const copied = s.months['2026-12'].items[0];
    expect(copied.id).toBe('old-day'); // tháng 12 đang mượn tháng 11 → giữ id khoản
    expect(sessionsDoneMap(s.sessions, '2026-12')).toEqual({ [copied.id]: 5 });
    const it = effectiveItems(s, '2026-12')[0];
    expect([it.sessionsDone, it.amount]).toEqual([5, 800 * K]);
  });

  it('chép không đụng buổi của tháng nguồn', () => {
    addSession('old-day', 'học thêm', '2026-11', '2026-11-20');
    addSession('old-day', 'học thêm', '2026-12', '2026-12-01');
    copyFromMonth('2026-11', '2026-12');
    expect(sessionsDoneMap(getState().sessions, '2026-11')).toEqual({ 'old-day': 1 });
  });
});

describe('xoá khoản / thư mục kéo theo buổi đã ghi; hoàn tác khôi phục đủ', () => {
  it('xoá khoản ở tháng 11 bỏ cả buổi ghi ở tháng 12 đang mượn khoản đó', () => {
    addSession('old-day', 'học thêm', '2026-11', '2026-11-20');
    addSession('old-day', 'học thêm', '2026-12', '2026-12-01');
    const before = getState();
    deleteItem('2026-11', dayThem);
    expect(getState().sessions).toEqual([]);
    expect(undo(lastToken)).toBe(true);
    expect(getState()).toBe(before);
  });

  it('xoá thư mục Giáo dục (đi học) bỏ buổi của các khoản bên trong', () => {
    addSession('old-day', 'học thêm', '2026-11', '2026-11-20');
    applyRemoteState({ ...getState(), months: { '2026-11': { ...getState().months['2026-11'], groups: undefined } } });
    deleteGroup('2026-11', GROUP_EXPENSE_EDU);
    expect(getState().months['2026-11'].items).toEqual([]);
    expect(getState().sessions).toEqual([]);
  });
});

// ───────────── Chốt tháng, chia tiền, tiền về ngoài kế hoạch (không còn quỹ dự phòng) ─────────────
import {
  addItemEntry,
  applyMonthClose,
  monthClose,
  receiveExtra,
  toggleEntryReceived,
  toggleSplitRow,
  unreceiveExtra,
} from '../src/app/state';

describe('chốt tháng với buổi con', () => {
  const T = '2026-12-10';
  const M = '2026-12';
  const teach: PlanItem = {
    ...makePlanItem({ section: 'income', sourceText: 'Dạy An', label: 'Dạy An', unitAmount: 160 * K, quantity: 1, amount: 0 }, 'an'),
    groupId: 'thu-co-dinh',
    dateRule: { kind: 'none' },
    dateIsGuess: false,
  };
  const fresh = () => applyRemoteState({ ...emptyState(), balance: 1_000 * K, balanceSetAt: '2026-12-01', months: { [M]: { id: M, items: [teach] } } });

  it('tiền buổi đã nhận vào Thu thực tế đúng một lần (theo ngày nhận); Thu kế hoạch = tổng các buổi', () => {
    fresh();
    addItemEntry('an', M, T, '160', { date: '2026-11-28' });
    addItemEntry('an', M, T, '160', { date: '2026-12-02', received: true });
    addItemEntry('an', M, T, '160', { date: '2026-12-03' }); // chưa nhận
    toggleEntryReceived(getState().entries[0].id, T);
    const dec = monthClose(M, T);
    expect(dec.actualIncome).toBe(320 * K);
    expect(dec.plannedIncome).toBe(480 * K);
  });

  it('chốt tháng chia phần dư: chỉ chuyển chứng khoán; chốt hai lần không chuyển hai lần', () => {
    fresh();
    addItemEntry('an', M, T, '600', { received: true });
    applyMonthClose(M, T, 'split');
    const once = getState();
    const c = once.closedMonths[M];
    expect(c).toMatchObject({ choice: 'split', stocks: c.leftover });
    expect(c).not.toHaveProperty('buffer');
    expect(c.stocks).toBeGreaterThan(0);
    expect(once.ledger.filter((e) => e.kind === 'transfer').map((e) => [e.id, e.kind === 'transfer' ? e.target : ''])).toEqual([[`close:${M}:stocks`, 'stocks']]);
    expect(once.balance).toBe(1_600 * K - c.stocks);
    applyMonthClose(M, T, 'split');
    expect(getState()).toBe(once);
  });

  it('đề xuất chuyển KHÔNG nới theo công thức Tiêu được mới: vẫn giới hạn bởi dự phóng có khoản chi hạn sau', () => {
    const rent = { ...makePlanItem({ section: 'expense', sourceText: 'thuê 900', label: 'thuê', unitAmount: 900 * K, quantity: 1, amount: 900 * K }, 'rent'), groupId: 'chi-co-dinh', dateRule: { kind: 'day' as const, day: 25 }, priority: 0 as const };
    applyRemoteState({ ...emptyState(), balance: 1_000 * K, balanceSetAt: '2026-12-01', months: { [M]: { id: M, items: [teach, rent] } } });
    addItemEntry('an', M, T, '1000', { received: true }); // số dư 2.000k, thuê 900k chưa tới hạn
    const c = monthClose(M, T);
    // Tiêu được hôm nay (không trừ khoản hạn sau) = 2.000 − 200 = 1.800k; dự phóng giữ 900k thuê → tối đa chuyển 900k
    expect(c.actualNet).toBe(1_000 * K);
    expect(c.leftover).toBe(900 * K);
  });
});

describe('tiền về ngoài kế hoạch + bảng chia (không còn quỹ dự phòng)', () => {
  const T = '2026-12-10';
  it('bảng chia chỉ có hàng chứng khoán; chuyển/bỏ chuyển cộng trừ số dư đúng', () => {
    const items = [
      makePlanItem({ section: 'income', sourceText: 'lương', label: 'lương', unitAmount: 5000 * K, quantity: 1, amount: 5000 * K }, 'sal'),
      makePlanItem({ section: 'allocation', sourceText: 'Chứng khoán', label: 'Chứng khoán', unitAmount: 0, quantity: 1, amount: 0 }, 'ck'),
    ].map((i) => (i.section === 'allocation' ? { ...i, isRemainder: true } : { ...i, dateRule: { kind: 'none' as const } }));
    applyRemoteState({ ...emptyState(), balance: 1_000 * K, balanceSetAt: '2026-12-01', months: { '2026-12': { id: '2026-12', items } } });
    const occId = receiveExtra('thưởng', 1_000 * K, T);
    let s = getState();
    const sp = s.splits[occId];
    expect(sp.rows.some((r) => (r.kind as string) === 'buffer')).toBe(false);
    expect(s.balance).toBe(2_000 * K);
    const stocks = sp.rows.find((r) => r.kind === 'stocks');
    if (stocks) {
      toggleSplitRow(occId, stocks.key, T);
      expect(getState().balance).toBe(2_000 * K - stocks.amount);
      toggleSplitRow(occId, stocks.key, T);
      expect(getState().balance).toBe(2_000 * K);
    }
    unreceiveExtra(occId);
    s = getState();
    expect([s.balance, s.splits[occId], s.ledger.length]).toEqual([1_000 * K, undefined, 0]);
  });

  it('dữ liệu cũ đã migrate: hàng chia "buffer" (nay là chứng khoán) bỏ-chuyển gỡ đúng bút toán, số dư trả lại', () => {
    const s0 = migrate({
      schemaVersion: 5,
      balance: 693_000,
      months: {},
      splits: {
        o: { inflowOccId: 'o', monthId: '2026-12', label: 'x', received: 10, createdAt: T, waiting: null, rows: [{ key: 'buffer', kind: 'buffer', label: 'Quỹ dự phòng', sub: '', amount: 7_000 }], done: ['buffer'] },
      },
      ledger: [{ kind: 'transfer', id: 'split:o:buffer', date: T, monthId: '2026-12', target: 'buffer', amount: 7_000 }],
    });
    applyRemoteState(s0);
    toggleSplitRow('o', 'buffer', T);
    expect([getState().balance, getState().ledger.length, getState().splits.o.done]).toEqual([700_000, 0, []]);
    toggleSplitRow('o', 'buffer', T);
    expect([getState().balance, getState().ledger[0]]).toMatchObject([693_000, { target: 'stocks', amount: 7_000 }]);
  });
});

describe('dữ liệu Đi dạy cũ sau khi migrate dùng được như buổi con thường', () => {
  const T = '2026-12-10';
  const raw = () => ({
    schemaVersion: 5,
    balance: 1_330 * K,
    months: { '2026-12': { id: '2026-12', groups: [{ id: 'thu-co-dinh', section: 'income', name: 'Các khoản thu cố định' }], items: [] } },
    ledger: [{ kind: 'income', id: 'x1', date: '2026-12-05', monthId: '2026-12', amount: 330 * K, label: 'Đi dạy · An' }],
    students: [{ id: 'an', name: 'An', rate: 160 * K, createdAt: '2026-12-01' }],
    teachSessions: [
      { id: 's1', studentId: 'an', date: '2026-12-02', rate: 160 * K, paymentId: 'p1' },
      { id: 's2', studentId: 'an', date: '2026-12-03', rate: 160 * K, paymentId: 'p1' },
      { id: 's3', studentId: 'an', date: '2026-12-04', rate: 160 * K },
    ],
    teachPayments: [{ id: 'p1', studentId: 'an', date: '2026-12-05', amount: 330 * K, sessionIds: ['s1', 's2'], entryId: 'x1' }],
  });

  it('số dư giữ nguyên; bỏ tích / xoá buổi trả đúng số tiền của buổi; tích buổi còn lại cộng đúng', () => {
    applyRemoteState(migrate(raw()));
    const s0 = getState();
    expect(s0.balance).toBe(1_330 * K);
    expect(effectiveItems(s0, '2026-12')[0]).toMatchObject({ entryCount: 3, entryTotal: 480 * K, entryReceived: 320 * K });
    toggleEntryReceived('te:s1', T);
    expect(getState().balance).toBe(1_170 * K);
    toggleEntryReceived('te:s3', T);
    expect(getState().balance).toBe(1_330 * K);
    toggleEntryReceived('te:s3', T);
    expect(getState().balance).toBe(1_170 * K);
    // Lệch 10k "Điều chỉnh khi chuyển đổi" vẫn nằm trong sổ → số dư luôn = Σ bút toán gốc + phần ngoài sổ
    expect(getState().ledger.some((e) => e.id === 'conv:p1')).toBe(true);
  });
});

