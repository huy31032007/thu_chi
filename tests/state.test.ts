import { beforeEach, describe, expect, it, vi } from 'vitest';

// Không đụng IndexedDB / localStorage khi test store.
vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { effectiveItems } from '../src/app/derive';
import { emptyState, type AppState } from '../src/app/migrate';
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
    expect(copied.id).not.toBe('old-day');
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

// ───────────── Đi dạy: thu tiền chạm vào số dư ─────────────
import {
  addStudent,
  addTeachSession,
  applyMonthClose,
  collectTeaching,
  monthClose,
  deleteStudent,
  deleteTeachSession,
  revertTeachPayment,
  toggleSplitRow,
  unreceiveExtra,
  updateStudent,
  updateTeachSession,
} from '../src/app/state';

describe('Đi dạy', () => {
  const T = '2026-12-10';
  const fresh = () => applyRemoteState({ ...emptyState(), balance: 1_000 * K, balanceSetAt: '2026-12-01' });
  const setup = (n = 3) => {
    fresh();
    expect(addStudent('An', '160', T)).toEqual({ ok: true });
    const id = getState().students[0].id;
    for (let i = 0; i < n; i++) addTeachSession(id, T, `2026-12-0${i + 1}`);
    return id;
  };

  it('thêm học sinh: kiểm tra đầu vào, không trùng tên', () => {
    fresh();
    expect(addStudent('', '160', T)).toMatchObject({ ok: false, field: 'name' });
    expect(addStudent('An', 'abc', T)).toMatchObject({ ok: false, field: 'rate' });
    expect(addStudent('An', '0', T)).toMatchObject({ ok: false });
    expect(addStudent('An', '160k', T)).toEqual({ ok: true });
    expect(addStudent(' an ', '200', T)).toMatchObject({ ok: false, field: 'name' });
    expect(addStudent('x'.repeat(61), '160', T)).toMatchObject({ ok: false, field: 'name' }); // tên quá dài: lỗi ở ô tên, không phải ô giá
    expect(getState().students[0].rate).toBe(160 * K);
  });

  it('chấm buổi: mặc định hôm nay, dạy bù ngày khác kèm ghi chú, ngày sai bị từ chối', () => {
    const id = setup(0);
    expect(addTeachSession(id, T)).toEqual({ ok: true });
    expect(addTeachSession(id, T, '2026-12-03', 'dạy bù')).toEqual({ ok: true });
    expect(addTeachSession(id, T, '2026-13-40')).toMatchObject({ ok: false, field: 'date' });
    const ss = getState().teachSessions;
    expect(ss.map((s) => [s.date, s.note, s.rate])).toEqual([[T, undefined, 160 * K], ['2026-12-03', 'dạy bù', 160 * K]]);
  });

  it('thu tiền: số dư tăng đúng, buổi thành Đã thu, có bảng chia; hoàn lại trả đủ', () => {
    const id = setup(3);
    const ids = getState().teachSessions.map((s) => s.id);
    const r = collectTeaching(id, ids.slice(0, 2), T);
    expect(r.ok).toBe(true);
    let s = getState();
    expect(s.balance).toBe(1_000 * K + 320 * K);
    expect(s.teachSessions.filter((x) => x.paymentId).length).toBe(2);
    expect(s.teachPayments).toHaveLength(1);
    expect(s.ledger.filter((e) => e.kind === 'income')).toHaveLength(1);
    expect(r.ok && s.splits[r.splitId]).toBeTruthy();
    // không thu lại buổi đã thu
    expect(collectTeaching(id, [ids[0]], T)).toMatchObject({ ok: false });
    expect(getState().balance).toBe(1_320 * K);
    expect(revertTeachPayment(s.teachPayments[0].id)).toBe(true);
    s = getState();
    expect(s.balance).toBe(1_000 * K);
    expect(s.teachSessions.some((x) => x.paymentId)).toBe(false);
    expect(s.teachPayments).toEqual([]);
    expect(s.ledger).toEqual([]);
    expect(Object.keys(s.splits)).toEqual([]);
  });

  it('hoàn lại khi đã chuyển một phần vào quỹ: số dư và quỹ về đúng', () => {
    const id = setup(2);
    const r = collectTeaching(id, getState().teachSessions.map((s) => s.id), T);
    if (!r.ok) throw new Error(r.message);
    const sp = getState().splits[r.splitId];
    const row = sp.rows.find((x) => x.kind === 'buffer' || x.kind === 'stocks');
    if (row) toggleSplitRow(r.splitId, row.key, T);
    revertTeachPayment(getState().teachPayments[0].id);
    const s = getState();
    expect([s.balance, s.bufferSaved, s.ledger.length]).toEqual([1_000 * K, 0, 0]);
  });

  it('"Bỏ đánh dấu đã nhận" ở bảng chia của lần thu cũng hoàn lại cả lần thu', () => {
    const id = setup(2);
    const r = collectTeaching(id, getState().teachSessions.map((s) => s.id), T);
    if (!r.ok) throw new Error(r.message);
    unreceiveExtra(r.splitId);
    const s = getState();
    expect([s.balance, s.teachPayments.length, s.teachSessions.some((x) => x.paymentId)]).toEqual([1_000 * K, 0, false]);
  });

  it('hoàn tác (Undo) lần thu khôi phục nguyên trạng', () => {
    const id = setup(2);
    const before = getState();
    collectTeaching(id, getState().teachSessions.map((s) => s.id), T);
    expect(undo(lastToken)).toBe(true);
    expect(getState()).toBe(before);
  });

  it('buổi đã thu không sửa/xoá được; học sinh đã có lần thu chỉ ẩn được', () => {
    const id = setup(2);
    const ss = getState().teachSessions;
    collectTeaching(id, [ss[0].id], T);
    expect(deleteTeachSession(ss[0].id)).toBe(false);
    expect(updateTeachSession(ss[0].id, { note: 'x' })).toMatchObject({ ok: false });
    expect(updateTeachSession(ss[1].id, { date: '2026-12-08', note: ' bù ' })).toEqual({ ok: true });
    expect(getState().teachSessions.find((x) => x.id === ss[1].id)).toMatchObject({ date: '2026-12-08', note: 'bù' });
    expect(deleteTeachSession(ss[1].id)).toBe(true);
    expect(deleteStudent(id)).toBe(false);
    expect(updateStudent(id, { archived: true })).toEqual({ ok: true });
    expect(getState().students[0].archived).toBe(true);
  });

  it('hoàn lại lần thu chuyển từ bản cũ (tiền vào qua "đã nhận"): bỏ đánh dấu đó, số dư giảm đúng số đã nhận', () => {
    const st = { id: 'st:an:160000', name: 'An', rate: 160 * K, createdAt: '2026-10-01' };
    const occ = '2026-10:a10:0';
    const legacy: AppState = {
      ...emptyState(),
      balance: 2_000 * K,
      students: [st],
      teachSessions: [{ id: 'ts:l1:0', studentId: st.id, date: '2026-10-05', rate: 160 * K, paymentId: 'tp:2026-10:a10' }],
      teachPayments: [{ id: 'tp:2026-10:a10', studentId: st.id, date: '2026-10-30', amount: 640 * K, sessionIds: ['ts:l1:0'], entryId: '', legacyOccIds: [occ] }],
      status: { [occ]: { state: 'done', amount: 640 * K }, 'x:y:0': { state: 'done', amount: 1 } },
      splits: { [occ]: { inflowOccId: occ, monthId: '2026-10', label: 'Dạy', received: 640 * K, rows: [], done: [], waiting: null, createdAt: '2026-10-30' } },
    };
    applyRemoteState(legacy);
    expect(revertTeachPayment('tp:2026-10:a10')).toBe(true);
    const s = getState();
    expect(s.balance).toBe(1_360 * K);
    expect(Object.keys(s.status)).toEqual(['x:y:0']);
    expect(s.splits).toEqual({});
    expect(s.teachSessions[0].paymentId).toBeUndefined();
    expect(s.teachPayments).toEqual([]);
    expect(undo(lastToken)).toBe(true);
    expect(getState()).toBe(legacy);
  });

  it('chốt tháng: tiền dạy đã thu tính một lần vào Thu thực tế (theo ngày thu); Thu kế hoạch tính theo ngày dạy', () => {
    const id = setup(0);
    addTeachSession(id, T, '2026-11-28'); // dạy tháng 11, thu tháng 12
    addTeachSession(id, T, '2026-12-02');
    addTeachSession(id, T, '2026-12-03'); // chưa thu
    const ss = getState().teachSessions;
    collectTeaching(id, [ss[0].id, ss[1].id], T);
    const dec = monthClose('2026-12', T);
    expect(dec.actualIncome).toBe(320 * K);
    expect(dec.plannedIncome).toBe(320 * K); // 2 buổi dạy trong tháng 12 (đã thu hay chưa)
    expect(monthClose('2026-11', T).actualIncome).toBe(0);
    expect(monthClose('2026-11', T).plannedIncome).toBe(160 * K);
  });

  it('chốt tháng: lần thu dạy chuyển từ bản cũ vẫn vào Thu thực tế; chốt hai lần không chuyển tiền hai lần', () => {
    const occ = '2026-12:a:0';
    applyRemoteState({
      ...emptyState(),
      balance: 5_000 * K,
      students: [{ id: 'st', name: 'An', rate: 160 * K, createdAt: '2026-12-01' }],
      teachSessions: [{ id: 'ts', studentId: 'st', date: '2026-12-02', rate: 160 * K, paymentId: 'tp' }],
      teachPayments: [{ id: 'tp', studentId: 'st', date: '2026-12-05', amount: 640 * K, sessionIds: ['ts'], entryId: '', legacyOccIds: [occ] }],
      status: { [occ]: { state: 'done', amount: 640 * K } },
    });
    expect(monthClose('2026-12', T).actualIncome).toBe(640 * K);
    applyMonthClose('2026-12', T, 'split');
    const once = getState();
    applyMonthClose('2026-12', T, 'split');
    expect(getState()).toBe(once);
  });

  it('đổi đơn giá: buổi chưa thu đổi theo, buổi đã thu giữ nguyên; xoá học sinh chưa thu tiền', () => {
    const id = setup(3);
    const ss = getState().teachSessions;
    collectTeaching(id, [ss[0].id], T);
    expect(updateStudent(id, { rateText: '180' })).toEqual({ ok: true });
    expect(getState().teachSessions.map((x) => x.rate / K)).toEqual([160, 180, 180]);
    expect(updateStudent(id, { rateText: '' })).toMatchObject({ ok: false, field: 'rate' });
    fresh();
    addStudent('Bình', '100', T);
    const b = getState().students[0].id;
    addTeachSession(b, T);
    expect(deleteStudent(b)).toBe(true);
    expect([getState().students.length, getState().teachSessions.length]).toEqual([0, 0]);
  });
});
