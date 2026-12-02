import type { ComponentChildren } from 'preact';
import { fmtK } from '../core/money';
import type { ISODate, MonthId } from '../core/dates';
import type { PlanItem } from '../core/types';
import { toggleItemReceived, type AppState } from '../app/state';
import { Check, haptic, IconTrash, NoteNum } from './common';

/** Dòng khoản chi trong Kế hoạch: tích "đã chi" thì tiền mới trừ khỏi số dư và cộng vào Chi. */
export function ExpenseRow({
  s,
  it,
  month,
  t,
  sub,
  tags,
  extra,
  below,
  onEdit,
  onDelete,
}: {
  s: AppState;
  it: PlanItem;
  month: MonthId;
  t: ISODate;
  sub?: string;
  tags: ComponentChildren;
  extra?: ComponentChildren;
  below?: ComponentChildren;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const done = s.status[`${month}:${it.id}:0`]?.state === 'done';
  const subText = sub;
  return (
    <div>
    <div class="row-wrap item-row">
      <button
        type="button"
        class="chk-btn"
        aria-pressed={done}
        aria-label={`Đánh dấu đã chi ${it.label}`}
        onClick={() => {
          haptic();
          toggleItemReceived(it.id, month, t);
        }}
      >
        <Check on={done} />
      </button>
      <button type="button" class="row" onClick={onEdit} aria-label={`${it.label}, ${fmtK(it.amount)}${done ? ', đã chi' : ''}. Sửa`}>
        <span class="grow">
          <span class="t">
            {it.label}
            {tags}
          </span>
          {subText && <span class="s">{subText}</span>}
          {it.note && <span class="s note">{it.note}</span>}
        </span>
        <span class={'amt-cell'}>
          <NoteNum v={it.amount} class="amt math" />
          <span class="unit">k</span>
        </span>
      </button>
      {extra}
      <button type="button" class="row-del" aria-label={`Xoá ${it.label}`} onClick={onDelete}>
        <IconTrash />
      </button>
    </div>
    {below}
    </div>
  );
}
