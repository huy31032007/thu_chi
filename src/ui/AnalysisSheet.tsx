import { useState } from 'preact/hooks';
import { buildMonthPack, monthStats, type PackInput } from '../core/analysis';
import { addMonths, monthNum, type ISODate, type MonthId } from '../core/dates';
import { deleteAnalysis, monthClose, monthGroups, saveAnalysis, type AppState } from '../app/state';
import { effectiveItems, monthOccurrences } from '../app/derive';
import { healthPackText } from '../app/health';
import { copyText, Sheet, SheetTop } from './common';

function packInput(s: AppState, m: MonthId, t: ISODate): PackInput {
  const c = monthClose(m, t);
  return {
    month: m,
    items: effectiveItems(s, m),
    groups: monthGroups(s, m),
    occurrences: monthOccurrences(s, m),
    status: s.status,
    ledger: s.ledger,
    tags: s.tags,
    close: c,
  };
}

/** Bước 1: sao chép gói thông tin cho Claude. Bước 2: dán câu trả lời về → lưu vào thư mục phân tích của tháng. */
export function AnalysisSheet({ s, t, month, onClose }: { s: AppState; t: ISODate; month: MonthId; onClose: () => void; onToast?: (m: string) => void }) {
  const saved = s.analyses.find((a) => a.monthId === month);
  const [text, setText] = useState(saved?.text ?? '');
  const [editing, setEditing] = useState(!saved);
  const [status, setStatus] = useState('');

  const copyPack = async () => {
    const prevM = addMonths(month, -1);
    const prev = s.months[prevM] ? { month: prevM, stats: monthStats(packInput(s, prevM, t)) } : undefined;
    const pack = buildMonthPack(packInput(s, month, t), prev, saved) + '\n' + healthPackText(s, month);
    setStatus((await copyText(pack)) ? 'Đã sao chép. Dán vào Claude rồi chép câu trả lời về đây.' : 'Không sao chép được. Thử lại hoặc cấp quyền clipboard.');
  };

  return (
    <Sheet onClose={onClose} labelledBy="an-h">
      <SheetTop id="an-h" title={`Phân tích tháng ${monthNum(month)}`} onClose={onClose} />
      <div class="stack" style={{ gap: '14px' }}>
        <section class="group">
          <h2 class="group-h">1. Gửi số liệu cho Claude</h2>
          <button class="btn" onClick={copyPack}>
            Sao chép gói thông tin
          </button>
          <p class="group-f" role="status">
            {status}
          </p>
          <p class="group-f">Gồm thu chi thực tế, tổng theo nhãn và thư mục, từng khoản chi, và lời nhờ phân tích. Dán vào Claude (app hoặc web).</p>
        </section>
        <section class="group">
          <h2 class="group-h">2. Lưu phân tích về app</h2>
          {editing ? (
            <>
              <textarea
                class="field"
                rows={10}
                placeholder="Dán câu trả lời của Claude vào đây"
                value={text}
                onInput={(e) => setText(e.currentTarget.value)}
                aria-label="Phân tích của Claude"
              />
              <button
                class="btn"
                disabled={!text.trim()}
                onClick={() => {
                  saveAnalysis(month, text);
                  setEditing(false);
                }}
              >
                Lưu phân tích
              </button>
            </>
          ) : (
            <>
              <p class="analysis-text">{saved?.text}</p>
              <button class="btn gray" onClick={() => setEditing(true)}>
                Sửa
              </button>
              <button
                class="btn danger"
                onClick={() => {
                  deleteAnalysis(month);
                  setText('');
                  setEditing(true);
                }}
              >
                Xoá phân tích
              </button>
            </>
          )}
        </section>
      </div>
    </Sheet>
  );
}
