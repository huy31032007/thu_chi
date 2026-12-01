import { useState } from 'preact/hooks';
import type { Occurrence } from '../core/cashflow';
import { dayNum, ddmm, type ISODate } from '../core/dates';
import { fmtK } from '../core/money';
import { setReceivedAmount, toggleSplitRow, type AppState } from '../app/state';
import { Check, CloseButton, haptic, IconClock, Money, parseMoneyInput, Sheet, toInput } from './common';

interface Props {
  s: AppState;
  occId: string;
  /** Lần phát sinh gốc (không có với tiền về ngoài kế hoạch). */
  occ?: Occurrence;
  t: ISODate;
  onClose: () => void;
  onUnreceive: () => void;
}

const KIND_SUB: Record<string, string> = { buffer: 'Chuyển sang quỹ', stocks: 'Chuyển sang tài khoản chứng khoán' };

export function SplitSheet({ s, occId, occ, t, onClose, onUnreceive }: Props) {
  const sp = s.splits[occId];
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(sp ? toInput(sp.received) : '');
  if (!sp) return null;
  const actionable = sp.rows.filter((r) => r.kind !== 'keep');
  const doneCount = actionable.filter((r) => sp.done.includes(r.key)).length;
  const assigned = sp.rows.reduce((a, r) => a + r.amount, 0);
  // Tiền về từ một lần thu Đi dạy: dùng đúng tên thao tác ở sheet học sinh.
  const fromTeaching = !!sp.extraEntryId && s.teachPayments.some((p) => p.entryId === sp.extraEntryId);

  return (
    <Sheet onClose={onClose} labelledBy="split-h">
      <div class="sheet-top" style={{ alignItems: 'flex-start' }}>
        <div>
          <p>Vừa nhận · {sp.label}</p>
          <h1 id="split-h" tabIndex={-1} class="big-amt green" style={{ margin: '2px 0 0' }}>
            <Money v={sp.received} sign />
          </h1>
        </div>
        <CloseButton onClick={onClose} />
      </div>

      {occ && sp.done.length === 0 &&
        (edit ? (
          <form
            style={{ display: 'flex', gap: '8px' }}
            onSubmit={(e) => {
              e.preventDefault();
              const n = parseMoneyInput(val);
              if (n === null || n < 0) return;
              setReceivedAmount(occ, n, t);
              setEdit(false);
            }}
          >
            <label class="sr-only" for="recv">
              Số tiền nhận thật
            </label>
            <input id="recv" class="field num" inputMode="decimal" value={val} data-autofocus onInput={(e) => setVal(e.currentTarget.value)} />
            <button class="btn" style={{ width: 'auto' }}>
              Tính lại
            </button>
          </form>
        ) : (
          <p>
            Nhận khác kế hoạch?{' '}
            <button class="text-btn" style={{ minHeight: 0, fontSize: 'inherit' }} onClick={() => setEdit(true)}>
              Sửa số tiền
            </button>
          </p>
        ))}

      <p>
        {sp.windowEnd
          ? `Khoản thu tiếp theo dự kiến muộn nhất ngày ${dayNum(sp.windowEnd)}. Chia theo thứ tự: khoản bắt buộc đến hạn trước, thiết yếu, rồi quỹ dự phòng.`
          : 'Chia theo thứ tự: khoản bắt buộc, thiết yếu, rồi quỹ dự phòng.'}
      </p>

      <div class="card" style={{ ['--inset' as string]: '54px' }}>
        {sp.rows.length === 0 && <div class="row l2">Không có khoản nào cần giữ.</div>}
        {sp.rows.map((r) => {
          const done = sp.done.includes(r.key);
          const inner = (
            <>
              {r.kind === 'keep' ? <span style={{ width: '26px', flex: 'none' }} /> : <Check on={done} />}
              <span class="grow">
                <span class="t">{r.label}</span>
                <span class="s">{done ? 'Đã chuyển' : (KIND_SUB[r.kind] ?? r.sub)}</span>
              </span>
              <Money v={r.amount} class="amt gold" />
            </>
          );
          return r.kind === 'keep' ? (
            <div class="row" key={r.key}>
              {inner}
            </div>
          ) : (
            <button
              class={'row' + (done ? ' done' : '')}
              key={r.key}
              aria-pressed={done}
              onClick={() => {
                haptic();
                toggleSplitRow(occId, r.key, t);
              }}
            >
              {inner}
            </button>
          );
        })}
      </div>

      {sp.waiting && (
        <div class="strip" style={{ margin: 0, background: 'var(--sheet-surface)' }}>
          <span class="ic l2">
            <IconClock />
          </span>
          <div class="body" style={{ color: 'var(--label-2)' }}>
            {sp.waiting}
          </div>
        </div>
      )}

      <p style={{ textAlign: 'center', fontSize: '0.8125rem' }} class="num">
        Đã chuyển {doneCount}/{actionable.length} · đã chia {fmtK(assigned)} · tạo {ddmm(sp.createdAt)}
      </p>
      <button class="btn" onClick={onClose}>
        Xong
      </button>
      <button class="btn danger" onClick={onUnreceive}>
        {fromTeaching ? 'Hoàn lại lần thu' : 'Bỏ đánh dấu đã nhận'}
      </button>
    </Sheet>
  );
}
