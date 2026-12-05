import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { fmtK, speakVnd } from '../core/money';
import { ddmm, type ISODate, type MonthId } from '../core/dates';
import { paysNextMonth, pickTuition, unpaidSessions } from '../core/sessions';
import type { PlanItem } from '../core/types';
import { deleteEntry, payTuition, setPaymentNote, toggleItemReceived, tuitionPayments, type AppState } from '../app/state';
import { Check, haptic, IconChevron, IconTrash, NoteNum, Sheet, SheetTop } from './common';

/**
 * Dòng khoản chi trong Kế hoạch: tích "đã chi" thì tiền mới trừ khỏi số dư và cộng vào Chi.
 * Khoản học phí "nộp sau": ô tích mở bảng xác nhận nộp các buổi chưa nộp → số buổi về 0; có lịch sử các lần nộp.
 */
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
  const arrears = paysNextMonth(it);
  const [confirm, setConfirm] = useState(false);
  const [payCount, setPayCount] = useState(0);
  const [history, setHistory] = useState(false);
  const [payNote, setPayNote] = useState('');
  const [editNote, setEditNote] = useState<string | null>(null);
  const payments = arrears ? tuitionPayments(s, it.id) : [];
  const unpaid = it.sessionsDone ?? 0;
  const payAmount = arrears ? pickTuition(unpaidSessions(s.sessions, s.ledger, it.id), it, payCount).amount : 0;
  const done = arrears ? false : s.status[`${month}:${it.id}:0`]?.state === 'done';

  return (
    <div>
      <div class="row-wrap item-row">
        <button
          type="button"
          class="chk-btn"
          aria-pressed={done}
          disabled={arrears && unpaid <= 0}
          aria-label={arrears ? `Nộp học phí ${it.label}: ${unpaid} buổi` : `Đánh dấu đã chi ${it.label}`}
          onClick={() => {
            haptic();
            if (arrears) {
              setPayCount(unpaid);
              setConfirm(true);
            }
            else toggleItemReceived(it.id, month, t);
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
            {sub && <span class="s">{sub}</span>}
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
      {arrears && payments.length > 0 && (
        <div class="pay-history">
          <button type="button" class="text-btn pay-history-btn" aria-expanded={history} onClick={() => setHistory((x) => !x)}>
            <span class={'folder-chev' + (history ? ' open' : '')} aria-hidden="true">
              <IconChevron size={14} />
            </span>
            Lịch sử nộp ({payments.length}) · gần nhất {ddmm(payments[0].date)} {fmtK(payments[0].amount)}
          </button>
          {history && (
            <ul>
              {payments.map((p) => (
                <li key={p.id}>
                  <span class="l2 num">{ddmm(p.date)}</span>
                  <span class="grow">
                    {p.sessionIds?.length ?? 0} buổi
                    {editNote === p.id ? (
                      <input
                        type="text"
                        class="pay-note-input"
                        placeholder="vd: nộp cho tháng 10, tháng 11"
                        maxLength={200}
                        autocomplete="off"
                        data-autofocus
                        defaultValue={p.note ?? ''}
                        aria-label={`Ghi chú lần nộp ngày ${ddmm(p.date)}`}
                        onBlur={(e) => {
                          setPaymentNote(p.id, e.currentTarget.value);
                          setEditNote(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur();
                          if (e.key === 'Escape') setEditNote(null);
                        }}
                      />
                    ) : (
                      <button type="button" class="text-btn pay-note-btn" onClick={() => setEditNote(p.id)} aria-label={`Sửa ghi chú lần nộp ngày ${ddmm(p.date)}`}>
                        {p.note ? p.note : '+ ghi chú'}
                      </button>
                    )}
                  </span>
                  <span class="num red">{fmtK(p.amount)}</span>
                  <button type="button" class="row-del" aria-label={`Xoá lần nộp ngày ${ddmm(p.date)} (các buổi quay lại thành chưa nộp)`} onClick={() => deleteEntry(p.id)}>
                    <IconTrash />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {below}
      {confirm && (
        <Sheet onClose={() => setConfirm(false)} labelledBy="pay-h">
          <SheetTop id="pay-h" title={`Nộp học phí ${it.label}`} onClose={() => setConfirm(false)} />
          <div class="card pay-sum">
            <div class="form-row">
              <span>Nộp số buổi (chưa nộp {unpaid})</span>
              <span class="stepper" role="group" aria-label="Số buổi nộp">
                <button type="button" aria-label="Bớt 1 buổi" disabled={payCount <= 1} onClick={() => setPayCount((n) => n - 1)}>
                  −
                </button>
                <output aria-live="polite">{payCount}</output>
                <button type="button" aria-label="Thêm 1 buổi" disabled={payCount >= unpaid} onClick={() => setPayCount((n) => n + 1)}>
                  +
                </button>
              </span>
            </div>
            <div class="row">
              <span class="grow">Đơn giá</span>
              <span class="num">{fmtK(it.unitAmount)}</span>
            </div>
            <label class="form-row">
              <span>Ghi chú</span>
              <input type="text" placeholder="vd: nộp cho tháng 10, tháng 11" maxLength={200} autocomplete="off" value={payNote} onInput={(e) => setPayNote(e.currentTarget.value)} />
            </label>
            <div class="day-total">
              <span>Nộp hôm nay ({ddmm(t)})</span>
              <span class="v red" aria-label={speakVnd(payAmount)}>
                {fmtK(payAmount)}
              </span>
            </div>
          </div>
          <p class="group-f">{payCount >= unpaid ? 'Sau khi xác nhận, số buổi về 0 để bạn đánh dấu lại từ đầu.' : `Còn lại ${unpaid - payCount} buổi chưa nộp.`} Lần nộp được lưu trong lịch sử.</p>
          <button
            class="btn"
            data-autofocus
            onClick={() => {
              const r = payTuition(it.id, month, t, payCount, payNote);
              if (r.ok) {
                setConfirm(false);
                setPayNote('');
              }
            }}
          >
            Xác nhận đã nộp {fmtK(payAmount)}
          </button>
          <button class="btn gray" onClick={() => setConfirm(false)}>
            Huỷ
          </button>
        </Sheet>
      )}
    </div>
  );
}
