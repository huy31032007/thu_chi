import { useRef, useState } from 'preact/hooks';
import { diffDays, type ISODate } from '../core/dates';
import { fold, fmtK, toK } from '../core/money';
import type { CutKey } from '../core/types';
import { exportBackup, exportIcs, importBackup } from '../app/backup';
import { todayView } from '../app/derive';
import { setBufferSaved, updateSettings, type AppState } from '../app/state';
import { IconChevron, parseMoneyInput, Sheet, SheetTop, toInput } from './common';
import type { LinkPayload } from '../app/sync';
import { SyncSection } from './SyncSection';

const CUT_NAME: Record<CutKey, string> = { stocks: 'Chứng khoán', partner: 'Người yêu', fun: 'Đi chơi' };

function MoneyField({ id, label, value, onSave, placeholder }: { id: string; label: string; value: number | null; onSave: (n: number | null) => void; placeholder?: string }) {
  const [v, setV] = useState(value === null ? '' : toInput(value));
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
        style={bad ? { color: 'var(--red-ink)' } : undefined}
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

export function SettingsSheet({ s, t, onClose, onToast, onReconcile, link }: { s: AppState; t: ISODate; onClose: () => void; onToast: (m: string) => void; onReconcile: () => void; link?: LinkPayload | null }) {
  const st = s.settings;
  const v = todayView(s, t);
  const fileRef = useRef<HTMLInputElement>(null);
  const [aliasText, setAliasText] = useState(
    Object.entries(st.aliases)
      .map(([k, val]) => `${k} = ${val}`)
      .join('\n'),
  );
  const backupAge = st.lastBackupAt ? diffDays(t, st.lastBackupAt.slice(0, 10)) : null;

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
      const val = m.slice(1).join('=').trim();
      if (k && val) out[k] = val;
    }
    updateSettings({ aliases: out });
  };

  return (
    <Sheet onClose={onClose} labelledBy="set-h">
      <SheetTop id="set-h" title="Cài đặt" onClose={onClose} />

      <SyncSection s={s} onToast={onToast} link={link} />

      <section class="group">
        <h2 class="group-h">Tiền</h2>
        <div class="card">
          <button class="form-row" style={{ width: '100%' }} onClick={onReconcile}>
            <span>Số dư hiện có</span>
            <span class="l2 num" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              {fmtK(s.balance)}
              <IconChevron size={16} />
            </span>
          </button>
          <MoneyField id="s-floor" label="Mức giữ lại" value={st.floor} onSave={(n) => updateSettings({ floor: n ?? 0 })} />
        </div>
        <p class="group-f">Mức giữ lại là số tiền luôn để trong ví, không tính vào tiền tiêu được. Số trần tính bằng nghìn đồng.</p>
      </section>

      <section class="group">
        <h2 class="group-h">Quỹ dự phòng</h2>
        <div class="card">
          <MoneyField id="s-buf" label="Đã có" value={s.bufferSaved} onSave={(n) => setBufferSaved(n ?? 0)} />
          <MoneyField id="s-target" label="Mục tiêu" value={st.bufferTarget} placeholder={toK(v.summary.bufferTarget)} onSave={(n) => updateSettings({ bufferTarget: n })} />
          <label class="form-row">
            <span>Phần dư vào quỹ</span>
            <select value={st.bufferPct} onChange={(e) => updateSettings({ bufferPct: Number(e.currentTarget.value) })}>
              {[25, 50, 75, 100].map((x) => (
                <option key={x} value={x}>
                  {x}%
                </option>
              ))}
            </select>
          </label>
        </div>
        <p class="group-f">
          Để trống mục tiêu = 1 tháng chi cố định ({fmtK(v.summary.expense)}). Đang đạt {v.fund.pct}%.
        </p>
      </section>

      <section class="group">
        <h2 class="group-h">Thứ tự cắt khi hụt tiền</h2>
        <div class="card">
          {st.cutOrder.map((k, i) => (
            <div class="form-row" key={k}>
              <span>
                {i + 1}. {CUT_NAME[k]}
              </span>
              <span style={{ display: 'flex', marginRight: '-10px' }}>
                <button class="icon-btn" aria-label={`Đưa ${CUT_NAME[k]} lên`} disabled={i === 0} onClick={() => moveCut(i, -1)}>
                  ↑
                </button>
                <button class="icon-btn" aria-label={`Đưa ${CUT_NAME[k]} xuống`} disabled={i === st.cutOrder.length - 1} onClick={() => moveCut(i, 1)}>
                  ↓
                </button>
              </span>
            </div>
          ))}
        </div>
        <p class="group-f">Khoản bắt buộc và thiết yếu (học phí, subscription, quỹ, xăng) không bao giờ bị cắt tự động.</p>
      </section>

      <section class="group">
        <h2 class="group-h">
          <label for="s-alias">Viết tắt</label>
        </h2>
        <textarea
          id="s-alias"
          class="field"
          style={{ minHeight: '6rem' }}
          value={aliasText}
          onInput={(e) => setAliasText(e.currentTarget.value)}
          onBlur={saveAliases}
          placeholder={'ngy = Người yêu\nckhoan = Chứng khoán'}
        />
        <p class="group-f">Mỗi dòng một cặp: viết tắt = tên đầy đủ.</p>
      </section>

      <section class="group">
        <h2 class="group-h">Nhập số</h2>
        <div class="card">
          <label class="form-row">
            <span>Số không đơn vị là</span>
            <select value={st.bareUnit} onChange={(e) => updateSettings({ bareUnit: Number(e.currentTarget.value) })}>
              <option value={1000}>nghìn đồng</option>
              <option value={1}>đồng</option>
            </select>
          </label>
        </div>
      </section>

      <section class="group">
        <h2 class="group-h">Sao lưu</h2>
        <div class="stack">
          <button
            class="btn"
            onClick={() =>
              exportBackup(t)
                .then(() => onToast('Đã sao lưu.'))
                .catch(() => undefined)
            }
          >
            Sao lưu ngay
          </button>
          <button class="btn gray" onClick={() => fileRef.current?.click()}>
            Khôi phục từ file
          </button>
          <button
            class="btn gray"
            onClick={() =>
              exportIcs(t)
                .then(() => onToast('Đã xuất lịch nhắc.'))
                .catch(() => undefined)
            }
          >
            Xuất lịch nhắc (.ics)
          </button>
        </div>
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
              onClose();
            } catch (err) {
              onToast((err as Error).message);
            }
            e.currentTarget.value = '';
          }}
        />
        <p class="group-f">
          {backupAge === null ? 'Chưa sao lưu lần nào.' : backupAge === 0 ? 'Đã sao lưu hôm nay.' : `Sao lưu lần cuối ${backupAge} ngày trước.`} Dữ liệu chỉ nằm trên máy này. Trên iPhone, chọn "Lưu vào Tệp" → iCloud Drive.
        </p>
      </section>
    </Sheet>
  );
}
