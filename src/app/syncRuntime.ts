// Gắn bộ đồng bộ vào app thật: IndexedDB, fetch, và các thời điểm tự đồng bộ.
import { useEffect, useState } from 'preact/hooks';
import { migrate } from './migrate';
import { applyRemoteState, getState, loadFailure, onChange } from './state';
import { loadRaw, saveRaw } from './storage';
import { decodeLink, SyncEngine, type LinkPayload, type SyncConfig, type SyncStatus } from './sync';

const SYNC_KEY = 'sync';

/** Địa chỉ máy chủ mặc định (đặt biến VITE_SYNC_URL trên Vercel để điền sẵn). */
export const DEFAULT_SYNC_URL: string = (import.meta.env.VITE_SYNC_URL as string | undefined) ?? '';

export const sync = new SyncEngine({
  getState,
  apply: applyRemoteState,
  migrate,
  fetch: (...a) => fetch(...a),
  load: async () => (await loadRaw(SYNC_KEY)) as SyncConfig | null,
  save: (c) => saveRaw(c, SYNC_KEY),
});

let started = false;
let markReady: () => void = () => undefined;
/** Hoàn tất khi đã nạp cấu hình đồng bộ đã lưu (biết máy này đã bật đồng bộ hay chưa). */
export const syncReady = new Promise<void>((r) => (markReady = r));

/** Đồng bộ khi mở app, sau khi sửa (chờ 1,5 giây), khi quay lại app, khi có mạng lại, và mỗi phút. */
export async function startSync(): Promise<void> {
  if (started) return;
  // Không đọc được dữ liệu máy này (đang dùng dữ liệu trống): đồng bộ lúc này sẽ coi như "đã xoá hết" và đẩy lên máy chủ.
  if (loadFailure()) {
    markReady();
    return;
  }
  started = true;
  await sync.init();
  markReady();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (ms = 1500) => {
    clearTimeout(timer);
    timer = setTimeout(() => void sync.syncNow(), ms);
  };
  onChange(() => soon());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && soon(200));
  window.addEventListener('online', () => soon(200));
  setInterval(() => document.visibilityState === 'visible' && void sync.syncNow(), 60_000);
  void sync.syncNow();
}

export function useSyncStatus(): SyncStatus {
  const [s, set] = useState(sync.getStatus());
  useEffect(() => sync.subscribe(set), []);
  return s;
}

/**
 * Đọc link kết nối trong địa chỉ trang (#sync=…) rồi xoá khỏi thanh địa chỉ ngay,
 * để khoá không nằm lại trong lịch sử hay bị chia sẻ nhầm.
 */
export async function takeLinkFromUrl(): Promise<LinkPayload | null> {
  const hash = location.hash;
  if (!/sync=/.test(hash)) return null;
  history.replaceState(null, '', location.pathname + location.search);
  return decodeLink(hash);
}
