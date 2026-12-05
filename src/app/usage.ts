// Bộ đếm cách dùng app, chỉ nằm trên máy (IndexedDB, khoá riêng 'usage'). Không lưu nội dung giao dịch, không gửi đi đâu.
// Mỗi ngày một bảng đếm: { 'tab:plan': 3, 'sheet:quick': 5, save: 7, ... }.

import { todayVN, type ISODate } from '../core/dates';
import { loadRaw, saveRaw } from './storage';

const KEY = 'usage';
const KEEP_DAYS = 120;

export type DayCounts = Record<string, number>;
export interface UsageStore {
  v: 1;
  /** Mã ngẫu nhiên của máy này (mỗi máy ghi số đếm riêng → hai máy không đè nhau khi đồng bộ). */
  device: string;
  days: Record<ISODate, DayCounts>;
}
/** Số đếm các máy trong dữ liệu đồng bộ: mã máy → ngày → sự kiện → số lần. */
export type SyncedUsage = Record<string, Record<ISODate, DayCounts>>;

const newDevice = () => (globalThis.crypto?.randomUUID?.() ?? `d${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`).slice(0, 36);

let store: UsageStore = { v: 1, device: newDevice(), days: {} };
let loaded = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function sanitizeDays(days: unknown): Record<ISODate, DayCounts> {
  const out: Record<ISODate, DayCounts> = {};
  if (!days || typeof days !== 'object' || Array.isArray(days)) return out;
  for (const [d, counts] of Object.entries(days as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !counts || typeof counts !== 'object') continue;
    const c: DayCounts = {};
    for (const [k, v] of Object.entries(counts as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) c[k] = Math.floor(v);
    if (Object.keys(c).length) out[d] = c;
  }
  return out;
}

/** Làm sạch số đếm các máy đọc từ dữ liệu đồng bộ / file sao lưu (bỏ mọi thứ không phải số đếm). */
export function sanitizeSynced(raw: unknown): SyncedUsage {
  const out: SyncedUsage = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [dev, days] of Object.entries(raw as Record<string, unknown>)) {
    const clean = sanitizeDays(days);
    if (dev && Object.keys(clean).length) out[dev] = clean;
  }
  return out;
}

function sanitize(raw: unknown): UsageStore {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { device?: unknown; days?: unknown };
  const device = typeof r.device === 'string' && r.device ? r.device : newDevice();
  return { v: 1, device, days: sanitizeDays(r.days) };
}

/** Gộp số đếm máy này (chính xác nhất) với các máy khác trong dữ liệu đồng bộ. Máy này không bị đếm đôi. */
export function combinedUsage(synced: SyncedUsage | undefined, own: UsageStore = store): UsageStore {
  const days: Record<ISODate, DayCounts> = {};
  const add = (d: Record<ISODate, DayCounts>) => {
    for (const [date, counts] of Object.entries(d)) {
      const cur = (days[date] ??= {});
      for (const [k, v] of Object.entries(counts)) cur[k] = (cur[k] ?? 0) + v;
    }
  };
  add(own.days);
  let devices = 1;
  for (const [dev, d] of Object.entries(synced ?? {})) if (dev !== own.device) (add(d), devices++);
  return { v: 1, device: own.device, days, devices } as UsageStore & { devices: number };
}

export const deviceCount = (u: UsageStore): number => (u as UsageStore & { devices?: number }).devices ?? 1;

function prune(s: UsageStore): void {
  const ds = Object.keys(s.days).sort();
  for (const d of ds.slice(0, Math.max(0, ds.length - KEEP_DAYS))) delete s.days[d];
}

function schedule(): void {
  if (!loaded) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    prune(store);
    void saveRaw(store, KEY);
  }, 1500);
}

/** Đọc số đếm đã lưu rồi cộng dồn với những gì đã đếm trong lúc chờ nạp. */
export async function loadUsage(): Promise<void> {
  if (loaded) return;
  const saved = sanitize(await loadRaw(KEY));
  for (const [d, counts] of Object.entries(store.days)) {
    const cur = (saved.days[d] ??= {});
    for (const [k, v] of Object.entries(counts)) cur[k] = (cur[k] ?? 0) + v;
  }
  store = saved;
  loaded = true;
  schedule(); // ghi cả mã máy lần đầu
}

/** Ghi một sự kiện cho hôm nay (giờ VN). Không bao giờ ném lỗi. */
export function track(event: string, date: ISODate = todayVN()): void {
  try {
    const day = (store.days[date] ??= {});
    day[event] = (day[event] ?? 0) + 1;
    schedule();
  } catch {
    /* bộ đếm không được phá app */
  }
}

/** Tổng số lần từng sự kiện trong `days` ngày gần nhất tính đến `until` (mặc định hôm nay), nhiều nhất lên đầu. */
export function usageTotals(days = 30, until: ISODate = todayVN(), s: UsageStore = store): { event: string; count: number }[] {
  const from = new Date(`${until}T00:00:00Z`).getTime() - (days - 1) * 86_400_000;
  const sum = new Map<string, number>();
  for (const [d, counts] of Object.entries(s.days)) {
    const t = new Date(`${d}T00:00:00Z`).getTime();
    if (t < from || d > until) continue;
    for (const [k, v] of Object.entries(counts)) sum.set(k, (sum.get(k) ?? 0) + v);
  }
  return [...sum].map(([event, count]) => ({ event, count })).sort((a, b) => b.count - a.count || a.event.localeCompare(b.event));
}

/** Số ngày có mở app trong `days` ngày gần nhất. */
export function activeDays(days = 30, until: ISODate = todayVN(), s: UsageStore = store): number {
  const from = new Date(`${until}T00:00:00Z`).getTime() - (days - 1) * 86_400_000;
  return Object.entries(s.days).filter(([d, c]) => new Date(`${d}T00:00:00Z`).getTime() >= from && d <= until && (c.open ?? 0) > 0).length;
}

export const getUsage = (): UsageStore => store;

const EVENT_NAMES: Record<string, string> = {
  'tab:today': 'Tab Hôm nay',
  'tab:plan': 'Tab Kế hoạch',
  'tab:budget': 'Tab Ngân sách',
  'tab:cal': 'Tab Lịch',
  'sheet:quick': 'Chi nhanh',
  'sheet:inflow': 'Tiền về',
  'sheet:reconcile': 'Đối soát số dư',
  'sheet:deficit': 'Gỡ hụt',
  'sheet:close': 'Chốt tháng',
  'sheet:analysis': 'Phân tích tháng',
  'sheet:health': 'Tổng kết tháng',
  'sheet:settings': 'Cài đặt',
  'sheet:paste': 'Dán ghi chú',
  'sheet:item': 'Sửa khoản trong kế hoạch',
  'sheet:split': 'Bảng chia tiền',
  'sheet:addDay': 'Thêm khoản theo ngày',
  'quick:live': 'Chi nhanh ghi ngay trong ngày',
  'quick:backfill': 'Chi nhanh ghi bù ngày khác',
  save: 'Lần lưu thay đổi',
  open: 'Lần mở app',
};
export const eventName = (e: string): string => EVENT_NAMES[e] ?? e;
