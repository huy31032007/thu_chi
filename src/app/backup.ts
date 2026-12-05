import { addMonths, type ISODate } from '../core/dates';
import { fmtK } from '../core/money';
import { monthOccurrences } from './derive';
import { migrate, type AppState } from './migrate';
import { getState, replaceState, updateSettings } from './state';
import { getUsage } from './usage';

/** Chia sẻ file qua Web Share API (iOS: lưu vào Tệp/iCloud Drive), dự phòng tải file. Ném AbortError nếu người dùng huỷ. */
async function deliver(name: string, mime: string, text: string): Promise<void> {
  const file = new File([text], name, { type: mime });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  // iPhone (PWA): bảng chia sẻ cho phép lưu vào Tệp / iCloud Drive.
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], title: name });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportBackup(t: ISODate): Promise<void> {
  const s = getState();
  const now = new Date().toISOString();
  const body = JSON.stringify({ ...s, settings: { ...s.settings, lastBackupAt: now }, exportedAt: now, usage: getUsage() }, null, 2);
  await deliver(`thu-chi-${t}.json`, 'application/json', body);
  // Chỉ ghi mốc khi chia sẻ/tải thành công (huỷ thì deliver ném lỗi).
  updateSettings({ lastBackupAt: now });
}

export async function importBackup(file: File): Promise<void> {
  const text = await file.text();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('File không phải JSON.');
  }
  const next: AppState = migrate(raw);
  replaceState(next);
}

/** Xuất lịch .ics các ngày đến hạn/ngày về (phương án nhắc khi Web Push không dùng được). */
export async function exportIcs(t: ISODate, months = 3): Promise<void> {
  const s = getState();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//thu-chi//vi', 'CALSCALE:GREGORIAN'];
  const stamp = t.replace(/-/g, '') + 'T000000Z';
  for (let k = 0; k < months; k++) {
    const m = addMonths(t.slice(0, 7), k);
    for (const o of monthOccurrences(s, m)) {
      const d = o.expected.replace(/-/g, '');
      const title = o.section === 'income' ? `Nhận ${o.label} ${fmtK(o.amount, { sign: true })}` : `Trả ${o.label} ${fmtK(o.amount)}`;
      lines.push(
        'BEGIN:VEVENT',
        `UID:${o.id}@thu-chi`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${d}`,
        `SUMMARY:${title.replace(/[,;]/g, ' ')}`,
        'BEGIN:VALARM',
        'TRIGGER:-P1D',
        'ACTION:DISPLAY',
        `DESCRIPTION:${title.replace(/[,;]/g, ' ')}`,
        'END:VALARM',
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  await deliver(`thu-chi-lich-${t}.ics`, 'text/calendar', lines.join('\r\n'));
}
