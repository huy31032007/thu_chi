// Gắn bộ đồng bộ vào app thật: IndexedDB, fetch, và các thời điểm tự đồng bộ.
import { useEffect, useState } from 'preact/hooks';
import { migrate } from './migrate';
import { applyRemoteState, getState, onChange } from './state';
import { loadRaw, saveRaw } from './storage';
import { SyncEngine, type SyncConfig, type SyncStatus } from './sync';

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

/** Đồng bộ khi mở app, sau khi sửa (chờ 1,5 giây), khi quay lại app, khi có mạng lại, và mỗi phút. */
export async function startSync(): Promise<void> {
  if (started) return;
  started = true;
  await sync.init();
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
