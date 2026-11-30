import { useState } from 'preact/hooks';
import type { Occurrence } from '../core/cashflow';
import { dayNum, type ISODate } from '../core/dates';
import { fmtK, toK } from '../core/money';
import { setReceivedAmount, toggleSplitRow, type AppState } from '../app/state';
import { CloseButton, haptic, IconClock, Money, parseMoneyInput, Sheet } from './common';

interface Props {
  s: AppState;
  occ: Occurrence;
  t: ISODate;
  onClose: () => void;
  onUnreceive: () => void;
}

export function SplitSheet({ s, occ, t, onClose, onUnreceive }: Props) {
  const sp = s.splits[occ.id];
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(sp ? toK(sp.received).replace(/\./g, '') : '');
  if (!sp) return null;
  const actionable = sp.rows.filter((r) => r.kind !== 'keep');
  const doneCount = actionable.filter((r) => sp.done.includes(r.key)).length;

  return (
    <Sheet onClose={onClose} labelledBy="split-h">
      <div class="sheet-top">
        <div>
          <p class="muted">Vừa nhận: {sp.label}</p>
          <h1 id="split-h" class="big" style={{ color: 'var(--in)', margin: '2px 0 0' }}>
            <Money v={sp.received} sign />
          </h1>
        </div>
        <CloseButton onClick={onClose} />
      </div>

      {sp.done.length === 0 &&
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
            <input id="recv" class="field" inputMode="decimal" value={val} onInput={(e) => setVal(e.currentTarget.value)} />
            <button class="btn" style={{ width: 'auto', minHeight: '48px' }}>
              Tính lại
            </button>
          </form>
        ) : (
          <p>
            Nhận khác kế hoạch?{' '}
            <button class="link-btn" style={{ minHeight: 0, padding: 0, fontSize: 'inherit' }} onClick={() => setEdit(true)}>
              Sửa số tiền
            </button>
          </p>
        ))}

      <p>
        {sp.windowEnd
          ? `Khoản thu tiếp theo dự kiến ngày ${dayNum(sp.windowEnd)}. Giữ tiền cho các khoản đến hạn trước ngày đó theo thứ tự dưới đây.`
          : 'Giữ tiền cho các khoản sắp đến hạn theo thứ tự dưới đây.'}
      </p>

      <div class="card">
        {sp.rows.length === 0 && <div class="row muted">Không có khoản nào cần giữ.</div>}
        {sp.rows.map((r, i) => {
          const done = sp.done.includes(r.key);
          const inner = (
            <>
              <span class={'tick' + (done ? ' on' : '')} aria-hidden="true" style={r.kind === 'keep' ? { visibility: 'hidden' } : undefined}>
                {done ? '✓' : ''}
              </span>
              <span class="grow">
                <span class="t">{r.label}</span>
                <span class="s">{done ? 'Đã chuyển' : r.sub}</span>
              </span>
              <Money v={r.amount} class="amt gold" />
            </>
          );
          const style = i === 0 ? { borderTop: 0 } : undefined;
          return r.kind === 'keep' ? (
            <div class="row" key={r.key} style={style}>
              {inner}
            </div>
          ) : (
            <button
              class="row"
              key={r.key}
              style={style}
              aria-pressed={done}
              onClick={() => {
                haptic();
                toggleSplitRow(occ.id, r.key);
              }}
            >
              {inner}
            </button>
          );
        })}
      </div>

      {sp.waiting && (
        <div class="card card-pad" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
          <span class="muted" style={{ flex: 'none', marginTop: '1px' }}>
            <IconClock />
          </span>
          <p style={{ fontSize: '0.875rem' }}>{sp.waiting}</p>
        </div>
      )}

      <p class="muted" style={{ textAlign: 'center', fontSize: '0.875rem' }}>
        Đã chuyển {doneCount} trên {actionable.length} khoản
        {s.bufferSaved > 0 ? ` · Quỹ dự phòng ${fmtK(s.bufferSaved)}` : ''}
      </p>
      <button class="btn" onClick={onClose}>
        Xong
      </button>
      <button class="link-btn" style={{ alignSelf: 'center' }} onClick={onUnreceive}>
        Bỏ đánh dấu đã nhận
      </button>
    </Sheet>
  );
}
