import { useRef, useState } from 'preact/hooks';
import { diffDays, type ISODate } from '../core/dates';
import { monthsToBufferTarget } from '../core/engine';
import { fold, fmtK, toK } from '../core/money';
import type { CutKey } from '../core/types';
import { exportBackup, exportIcs, importBackup } from '../app/backup';
import { setBalance, setBufferSaved, summaryOf, updateSettings, type AppState } from '../app/state';
import { CloseButton, parseMoneyInput, Sheet } from './common';

const CUT_NAME: Record<CutKey, string> = { stocks: 'Chứng khoán', partner: 'Người yêu', fun: 'Đi chơi' };

function MoneyField({ id, label, value, onSave, placeholder }: { id: string; label: string; value: number | null; onSave: (n: number | null) => void; placeholder?: string }) {
  const [v, setV] = useState(value === null ? '' : toK(value).replace(/\./g, '').replace(',', '.'));
  const [bad, setBad] = useState(false);
  return (
    <label class="form-row" for={id}>
      <span>{label}</span>
      <input
        id={id}
        inputMode="decimal"
        value={v}
        placeholder={placeholder}
        aria-invalid={bad}
        style={bad ? { borderColor: 'var(--warn-line)' } : undefined}
        onInput={(e) => {
          setV(e.currentTarget.value);
          setBad(false);
        }}
        onBlur={() => {
          if (!v.trim()) return onSave(null);
          const n = parseMoneyInput(v);
          if (n === null) return setBad(true);
          onSave(n);
        }}
      />
    </label>
  );
}

export function SettingsSheet({ s, t, onClose, onToast }: { s: AppState; t: ISODate; onClose: () => void; onToast: (m: string) => void }) {
  const st = s.settings;
  const sum = summaryOf(s, t.slice(0, 7));
  const fileRef = useRef<HTMLInputElement>(null);
  const [aliasText, setAliasText] = useState(
    Object.entries(st.aliases)
      .map(([k, v]) => `${k} = ${v}`)
      .join('\n'),
  );
  const target = st.bufferTarget ?? sum.bufferTarget;
  const months = monthsToBufferTarget(s.bufferSaved, target, sum.split.buffer);
  const backupAge = st.lastBackupAt ? diffDays(t, st.lastBackupAt) : null;

  const moveCut = (i: number, d: -1 | 1) => {
    const arr = [...st.cutOrder];
    const j = i + d;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    updateSettings({ cutOrder: arr });
  };

  const saveAliases = () => {
    const out: Record<string, string> = {};
    for (const line of aliasText.split('\n')) {
      const m = line.split('=');
      if (m.length < 2) continue;
      const k = fold(m[0]);
      const v = m.slice(1).join('=').trim();
      if (k && v) out[k] = v;
    }
    updateSettings({ aliases: out });
  };

  return (
    <Sheet onClose={onClose} labelledBy="set-h">
      <div class="sheet-top">
        <h1 id="set-h">Cài đặt</h1>
        <CloseButton onClick={onClose} />
      </div>

      <p class="section-label">Tiền</p>
      <div class="card">
        <MoneyField id="s-bal" label="Số dư hiện có" value={s.balance} onSave={(n) => n !== null && setBalance(n, t)} />
        <p class="hint">Nhập số dư thật để đối chiếu. Số trần tính bằng nghìn đồng, vd 2900 hoặc 2tr9.</p>
        <MoneyField id="s-floor" label="Mức giữ lại" value={st.floor} onSave={(n) => updateSettings({ floor: n ?? 0 })} />
        <p class="hint">Số tiền luôn để trong ví, không tính vào tiền tiêu được.</p>
      </div>

      <p class="section-label">Quỹ dự phòng</p>
      <div class="card">
        <MoneyField id="s-buf" label="Đã có" value={s.bufferSaved} onSave={(n) => setBufferSaved(n ?? 0)} />
        <MoneyField
          id="s-target"
          label="Mục tiêu"
          value={st.bufferTarget}
          placeholder={toK(sum.bufferTarget)}
          onSave={(n) => updateSettings({ bufferTarget: n })}
        />
        <p class="hint">
          Để trống = 1 tháng chi cố định ({fmtK(sum.expense)}). Mỗi tháng góp {fmtK(sum.split.buffer)}
          {months === 0 ? ', quỹ đã đủ: phần còn lại về hết chứng khoán.' : months ? `, đủ sau khoảng ${months} tháng.` : '.'}
        </p>
      </div>

      <p class="section-label">Thứ tự cắt khi hụt tiền</p>
      <div class="card">
        {st.cutOrder.map((k, i) => (
          <div class="form-row" key={k}>
            <span>
              {i + 1}. {CUT_NAME[k]}
            </span>
            <span style={{ display: 'flex' }}>
              <button class="icon-btn" aria-label={`Đưa ${CUT_NAME[k]} lên`} disabled={i === 0} onClick={() => moveCut(i, -1)}>
                ↑
              </button>
              <button class="icon-btn" aria-label={`Đưa ${CUT_NAME[k]} xuống`} disabled={i === st.cutOrder.length - 1} onClick={() => moveCut(i, 1)}>
                ↓
              </button>
            </span>
          </div>
        ))}
        <p class="hint">Khoản bắt buộc và thiết yếu (học phí, subscription, quỹ, xăng) không bao giờ bị cắt tự động.</p>
      </div>

      <p class="section-label">Viết tắt</p>
      <div class="card card-pad">
        <label for="s-alias" class="sr-only">
          Viết tắt, mỗi dòng một cặp
        </label>
        <textarea
          id="s-alias"
          class="field"
          style={{ minHeight: '6.5rem' }}
          value={aliasText}
          onInput={(e) => setAliasText(e.currentTarget.value)}
          onBlur={saveAliases}
          placeholder={'ngy = Người yêu\nckhoan = Chứng khoán'}
        />
        <p class="preview">Mỗi dòng một cặp: viết tắt = tên đầy đủ.</p>
      </div>

      <p class="section-label">Nhập số</p>
      <div class="card">
        <label class="form-row">
          <span>Số không đơn vị là</span>
          <select value={st.bareUnit} onChange={(e) => updateSettings({ bareUnit: Number(e.currentTarget.value) })}>
            <option value={1000}>nghìn đồng</option>
            <option value={1}>đồng</option>
          </select>
        </label>
      </div>

      <p class="section-label">Sao lưu</p>
      <div class="card card-pad stack">
        <p style={{ fontSize: '0.875rem' }}>
          {backupAge === null ? 'Chưa sao lưu lần nào.' : backupAge === 0 ? 'Đã sao lưu hôm nay.' : `Sao lưu lần cuối ${backupAge} ngày trước.`} Dữ liệu chỉ nằm trên máy này; Safari có thể xoá nếu lâu không mở app.
        </p>
        <button
          class="btn"
          onClick={() =>
            exportBackup(t)
              .then(() => onToast('Đã xuất sao lưu.'))
              .catch(() => undefined)
          }
        >
          Sao lưu ngay
        </button>
        <button class="btn secondary" onClick={() => fileRef.current?.click()}>
          Khôi phục từ file
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          class="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={async (e) => {
            const f = e.currentTarget.files?.[0];
            if (!f) return;
            try {
              await importBackup(f);
              onToast('Đã khôi phục dữ liệu.');
              onClose();
            } catch (err) {
              onToast((err as Error).message);
            }
            e.currentTarget.value = '';
          }}
        />
        <button
          class="btn secondary"
          onClick={() =>
            exportIcs(t)
              .then(() => onToast('Đã xuất lịch nhắc.'))
              .catch(() => undefined)
          }
        >
          Xuất lịch nhắc (.ics)
        </button>
        <p class="preview">Mở file .ics bằng Lịch để được nhắc trước 1 ngày mỗi khoản đến hạn.</p>
      </div>
    </Sheet>
  );
}
