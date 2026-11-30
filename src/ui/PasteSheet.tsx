import { useState } from 'preact/hooks';
import { monthNum, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { parseNote } from '../core/parser/note';
import { importNote, type AppState } from '../app/state';
import { CloseButton, Sheet } from './common';

export const SAMPLE_NOTE = `icloud 90
music 35k
quỹ 100k
claude 600
học phí 1375
xăng 130×4 = 520

thu
đi làm 1000
bố cho 1600
dạy thêm 1: 160×4 = 640
dạy thêm 2: 200×8 = 1.600

còn lại : 4840 - 2720 = 2.120

Đi chơi unc 500
ngy 1000
ckhoan: 2120 - 1000 - 500 = 620`;

export function PasteSheet({ s, month, onClose, onDone }: { s: AppState; month: MonthId; onClose: () => void; onDone: (n: number) => void }) {
  const [text, setText] = useState('');
  const r = text.trim() ? parseNote(text, { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases }) : null;
  const total = (sec: string) => (r ? r.items.filter((i) => i.section === sec).reduce((a, i) => a + i.amount, 0) : 0);
  const canRead = typeof navigator.clipboard?.readText === 'function';

  return (
    <Sheet onClose={onClose} labelledBy="paste-h">
      <div class="sheet-top">
        <h1 id="paste-h">Dán ghi chú tháng {monthNum(month)}</h1>
        <CloseButton onClick={onClose} />
      </div>
      <p>Chép toàn bộ ghi chú thu chi trong Notes rồi dán vào đây. Dòng "thu" bắt đầu nhóm Thu; sau dòng "còn lại" là phần chia. Dòng tổng sẽ được tính lại.</p>
      <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
        {canRead && (
          <button
            class="link-btn"
            style={{ padding: 0 }}
            onClick={async () => {
              try {
                setText(await navigator.clipboard.readText());
              } catch {
                /* người dùng từ chối quyền */
              }
            }}
          >
            Dán từ bộ nhớ tạm
          </button>
        )}
        <button class="link-btn" style={{ padding: 0 }} onClick={() => setText(SAMPLE_NOTE)}>
          Dùng ghi chú mẫu
        </button>
      </div>
      <label for="paste-in" class="sr-only">
        Nội dung ghi chú
      </label>
      <textarea id="paste-in" class="field" value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder={'icloud 90\nmusic 35k\n…\nthu\nđi làm 1000'} />
      {r && (
        <p aria-live="polite" style={{ fontSize: '0.875rem' }}>
          Đọc được {r.items.length} dòng: thu <span class="gold">{fmtK(total('income'))}</span>, chi <span class="gold">{fmtK(total('expense'))}</span>, chia{' '}
          <span class="gold">{fmtK(total('allocation'))}</span>.
          {r.errors.length > 0 && <span style={{ color: 'var(--warn-ink)' }}> Không hiểu {r.errors.length} dòng: {r.errors.map((e) => `"${e.line}"`).join(', ')}.</span>}
        </p>
      )}
      <button
        class="btn"
        disabled={!r || r.items.length === 0}
        onClick={() => {
          const res = importNote(month, text);
          onDone(res.items.length);
        }}
      >
        Thêm vào kế hoạch
      </button>
    </Sheet>
  );
}
