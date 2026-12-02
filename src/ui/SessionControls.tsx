import type { ISODate, MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { MAX_SESSIONS_PER_ITEM, paysNextMonth } from '../core/sessions';
import type { PlanItem } from '../core/types';
import { addSession, removeSession } from '../app/state';
import { haptic } from './common';

/** Nút − / +1 buổi cho khoản theo buổi: ghi một buổi thì tiền tự tăng. */
export function SessionControls({ item, month, t }: { item: PlanItem; month: MonthId; t: ISODate }) {
  const done = item.sessionsDone ?? 0;
  return (
    <span class="sess-ctl">
      <button
        type="button"
        class="sess-btn"
        aria-label={`Bỏ 1 buổi ${item.label}`}
        disabled={done <= 0}
        onClick={() => {
          haptic();
          removeSession(item.id, item.label, month);
        }}
      >
        −
      </button>
      <button
        type="button"
        class="sess-btn plus"
        aria-label={`Ghi thêm 1 buổi ${item.label}`}
        disabled={done >= MAX_SESSIONS_PER_ITEM}
        onClick={() => {
          haptic();
          addSession(item.id, item.label, month, t);
        }}
      >
        +1
      </button>
    </span>
  );
}

/** "Đã 2/4 buổi · 160k/buổi · kiếm 320k" */
export function sessionSummary(item: PlanItem, income: boolean): string {
  const done = item.sessionsDone ?? 0;
  if (paysNextMonth(item)) {
    const prev = item.sessionsPrev ?? 0;
    return `Nộp cho tháng trước: ${prev} buổi = ${fmtK(item.unitAmount * prev)} · Tháng này ${done} buổi (${fmtK(item.unitAmount * done)}, nộp tháng sau)`;
  }
  // fmtK: giữ phần lẻ (45,5k) thay vì làm tròn mất tiền khi hiển thị.
  return `${done} buổi · ${fmtK(item.unitAmount)}/buổi · ${income ? 'kiếm' : 'chi'} ${fmtK(item.unitAmount * done)}`;
}
