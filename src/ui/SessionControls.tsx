import type { ISODate, MonthId } from '../core/dates';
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
  const planned = Math.round(item.quantity) || 0;
  const money = new Intl.NumberFormat('vi-VN').format(Math.round((item.unitAmount * done) / 1000));
  return `Đã ${done}/${planned} buổi · ${new Intl.NumberFormat('vi-VN').format(Math.round(item.unitAmount / 1000))}k/buổi · ${income ? 'kiếm' : 'chi'} ${money}k`;
}
