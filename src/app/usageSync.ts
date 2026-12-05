// Đẩy số đếm cách dùng của MÁY NÀY vào dữ liệu đồng bộ (state.usage[mã máy]). Mỗi máy chỉ ghi khoá của mình
// nên gộp ba chiều không bao giờ xung đột. Ít khi ghi (tối đa vài phút một lần) để không kích hoạt đồng bộ liên tục.

import { deepEqual } from '../core/merge3';
import { commit } from './state';
import { getUsage, loadUsage } from './usage';

const EVERY_MS = 5 * 60_000;

export async function flushUsage(): Promise<void> {
  await loadUsage();
  const { device, days } = getUsage();
  if (!Object.keys(days).length) return;
  commit(null, (st) => {
    if (deepEqual(st.usage?.[device], days)) return st;
    return { ...st, usage: { ...st.usage, [device]: structuredClone(days) } };
  });
}

let started = false;
export function startUsageSync(): () => void {
  if (started) return () => undefined;
  started = true;
  const first = setTimeout(() => void flushUsage(), 15_000);
  const tick = setInterval(() => document.visibilityState === 'visible' && void flushUsage(), EVERY_MS);
  const hide = () => document.visibilityState === 'hidden' && void flushUsage();
  document.addEventListener('visibilitychange', hide);
  return () => {
    started = false;
    clearTimeout(first);
    clearInterval(tick);
    document.removeEventListener('visibilitychange', hide);
  };
}
