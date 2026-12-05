import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_VERSION } from '../src/app/migrate';

// Nạp dữ liệu đã lưu bị lỗi: không được ghi đè mất bản gốc, không được bật đồng bộ.
const saved: { value: unknown; key?: string }[] = [];
let stored: unknown = null;
vi.mock('../src/app/storage', () => ({
  loadRaw: async () => stored,
  saveRaw: async (value: unknown, key?: string) => void saved.push({ value, key }),
}));

async function freshStore() {
  vi.resetModules();
  return import('../src/app/state');
}

beforeEach(() => {
  saved.length = 0;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('initStore khi dữ liệu đã lưu không đọc được', () => {
  it('dữ liệu do bản app mới hơn ghi: giữ bản gốc ở khoá riêng, KHÔNG ghi đè dữ liệu chính, báo lỗi nạp', async () => {
    stored = { schemaVersion: 999, balance: 123 };
    const st = await freshStore();
    await st.initStore();
    expect(st.loadFailure()).toBeInstanceOf((await import('../src/app/migrate')).NewerSchemaError);
    expect(saved).toEqual([{ value: stored, key: st.UNREADABLE_KEY }]);
    st.updateSettings({ floor: 1 });
    vi.runAllTimers();
    expect(saved.filter((x) => x.key === undefined)).toEqual([]);
  });

  it('dữ liệu hỏng: giữ bản gốc trước khi lưu dữ liệu trống; khôi phục sao lưu thì lưu bình thường', async () => {
    stored = 'rác';
    const st = await freshStore();
    await st.initStore();
    expect(st.loadFailure()).not.toBeNull();
    expect(saved[0]).toEqual({ value: 'rác', key: st.UNREADABLE_KEY });
    const { emptyState } = await import('../src/app/migrate');
    st.replaceState({ ...emptyState(), balance: 5 });
    vi.runAllTimers();
    expect(st.loadFailure()).toBeNull();
    expect(saved.at(-1)).toMatchObject({ key: undefined, value: { balance: 5 } });
  });

  it('dữ liệu schema 5 (còn Đi dạy/quỹ): nâng lên 6, lưu lại bản đã nâng cấp, dọn khoá cũ', async () => {
    stored = { schemaVersion: 5, balance: 7, bufferSaved: 99, students: [], teachSessions: [], teachPayments: [], settings: { floor: 1, bufferPct: 50, bufferTarget: null } };
    const st = await freshStore();
    await st.initStore();
    expect(st.loadFailure()).toBeNull();
    const s = st.getState() as unknown as Record<string, unknown>;
    expect([s.schemaVersion, s.balance]).toEqual([SCHEMA_VERSION, 7]);
    for (const k of ['bufferSaved', 'students', 'teachSessions', 'teachPayments']) expect(s).not.toHaveProperty(k);
    expect(saved.at(-1)).toMatchObject({ key: undefined, value: { schemaVersion: SCHEMA_VERSION } });
  });

  it('dữ liệu bình thường: không có lỗi nạp', async () => {
    stored = { schemaVersion: 6, balance: 7 };
    const st = await freshStore();
    await st.initStore();
    expect(st.loadFailure()).toBeNull();
    expect(st.getState().balance).toBe(7);
  });
});
