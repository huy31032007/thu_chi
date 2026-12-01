import { beforeEach, describe, expect, it, vi } from 'vitest';

// Không đụng IndexedDB / localStorage khi test store.
vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { effectiveItems } from '../src/app/derive';
import { emptyState, type AppState } from '../src/app/migrate';
import { addSession, applyRemoteState, copyFromMonth, deleteGroup, deleteItem, getState, onCommit, undo } from '../src/app/state';
import { GROUP_INCOME_EDU, makePlanItem } from '../src/core/plan';
import { sessionsDoneMap } from '../src/core/sessions';
import type { PlanItem } from '../src/core/types';

const K = 1000;
const dayThem: PlanItem = {
  ...makePlanItem({ section: 'income', sourceText: 'dạy thêm 160x4', label: 'dạy thêm', unitAmount: 160 * K, quantity: 4, amount: 640 * K }, 'old-day'),
  groupId: GROUP_INCOME_EDU,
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
    expect(addSession('old-day', 'dạy thêm', '2026-12', '2026-12-01')).toBe(true);
    addSession('old-day', 'dạy thêm', '2026-12', '2026-12-02');
    addSession('old-day', 'dạy thêm', '2026-12', '2026-12-03');
    addSession('old-day', 'dạy thêm', '2026-12', '2026-12-04');
    addSession('old-day', 'dạy thêm', '2026-12', '2026-12-05');
    const it = effectiveItems(getState(), '2026-12')[0];
    expect([it.sessionsDone, it.amount]).toEqual([5, 800 * K]);
  });

  it('"Chép từ tháng trước" giữ nguyên số buổi và tiền (không mồ côi)', () => {
    for (let d = 1; d <= 5; d++) addSession('old-day', 'dạy thêm', '2026-12', `2026-12-0${d}`);
    copyFromMonth('2026-11', '2026-12');
    const s = getState();
    const copied = s.months['2026-12'].items[0];
    expect(copied.id).not.toBe('old-day');
    expect(sessionsDoneMap(s.sessions, '2026-12')).toEqual({ [copied.id]: 5 });
    const it = effectiveItems(s, '2026-12')[0];
    expect([it.sessionsDone, it.amount]).toEqual([5, 800 * K]);
  });

  it('chép không đụng buổi của tháng nguồn', () => {
    addSession('old-day', 'dạy thêm', '2026-11', '2026-11-20');
    addSession('old-day', 'dạy thêm', '2026-12', '2026-12-01');
    copyFromMonth('2026-11', '2026-12');
    expect(sessionsDoneMap(getState().sessions, '2026-11')).toEqual({ 'old-day': 1 });
  });
});

describe('xoá khoản / thư mục kéo theo buổi đã ghi; hoàn tác khôi phục đủ', () => {
  it('xoá khoản ở tháng 11 bỏ cả buổi ghi ở tháng 12 đang mượn khoản đó', () => {
    addSession('old-day', 'dạy thêm', '2026-11', '2026-11-20');
    addSession('old-day', 'dạy thêm', '2026-12', '2026-12-01');
    const before = getState();
    deleteItem('2026-11', dayThem);
    expect(getState().sessions).toEqual([]);
    expect(undo(lastToken)).toBe(true);
    expect(getState()).toBe(before);
  });

  it('xoá thư mục Giáo dục bỏ buổi của các khoản bên trong', () => {
    addSession('old-day', 'dạy thêm', '2026-11', '2026-11-20');
    applyRemoteState({ ...getState(), months: { '2026-11': { ...getState().months['2026-11'], groups: undefined } } });
    deleteGroup('2026-11', GROUP_INCOME_EDU);
    expect(getState().months['2026-11'].items).toEqual([]);
    expect(getState().sessions).toEqual([]);
  });
});
