import { useRef, useState } from 'preact/hooks';
import { addMonths, monthNum, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { parseLine } from '../core/parser/line';
import type { PlanItem, Section } from '../core/types';
import { addLine, copyFromMonth, summaryOf, type AppState } from '../app/state';
import { IconChevron, IconWarn, NoteNum } from './common';

interface Props {
  s: AppState;
  month: MonthId;
  onMonth: (m: MonthId) => void;
  onEdit: (id: string) => void;
  onPaste: () => void;
}

const SECTION_NAME: Record<Section, string> = { income: 'Thu', expense: 'Chi', allocation: 'Chia' };

function Line({ it, onEdit, tag }: { it: PlanItem; onEdit: (id: string) => void; tag?: string }) {
  return (
    <button class="line" onClick={() => onEdit(it.id)} aria-label={`${it.sourceText}, ${fmtK(it.amount)}. Sửa`}>
      <span class="lbl">
        {it.sourceText}
        {tag && <span class="tag">{tag}</span>}
      </span>
      <span class="val">
        <NoteNum v={it.amount} />
      </span>
    </button>
  );
}

export function PlanTab({ s, month, onMonth, onEdit, onPaste }: Props) {
  const items = s.months[month]?.items ?? [];
  const prev = addMonths(month, -1);
  const prevItems = s.months[prev]?.items ?? [];
  const sum = summaryOf(s, month);
  const [section, setSection] = useState<Section>('expense');
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const by = (sec: Section) => items.filter((i) => i.section === sec);
  const rem = items.find((i) => i.isRemainder);
  const cutOf = (id: string) => sum.cuts.filter((c) => c.itemId === id).reduce((a, c) => a + c.amount, 0);

  const preview = text.trim() ? parseLine(text, { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases }) : null;
  const previewText = !preview
    ? ''
    : preview.ok
      ? `${preview.label} · ${preview.isProduct ? `${fmtK(preview.unitAmount)} × ${preview.quantity} = ` : ''}${fmtK(preview.amount)} · ${SECTION_NAME[section]}`
      : preview.message;

  const submit = (e: Event) => {
    e.preventDefault();
    if (!text.trim()) return;
    const r = addLine(month, section, text);
    if (!r.ok) return setErr(r.message);
    setText('');
    setErr(null);
  };

  const fmtWarn = sum.warnings.includes('chi_over_income')
    ? `Chi vượt thu ${fmtK(-sum.surplus)}.`
    : sum.warnings.includes('alloc_over_surplus')
      ? `Phần chia vượt phần còn lại ${fmtK(-sum.remainder)}. Đã cắt theo thứ tự trong cài đặt.`
      : null;

  return (
    <main class="screen plain" aria-labelledby="plan-h">
      <div class="head">
        <div style={{ display: 'flex', alignItems: 'center', gap: '2px', marginLeft: '-12px' }}>
          <button class="icon-btn" aria-label={`Tháng ${monthNum(prev)}`} onClick={() => onMonth(prev)}>
            <IconChevron left />
          </button>
          <h1 id="plan-h">Tháng {monthNum(month)}</h1>
          <button class="icon-btn" aria-label={`Tháng ${monthNum(addMonths(month, 1))}`} onClick={() => onMonth(addMonths(month, 1))}>
            <IconChevron />
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div class="empty">
          <h2>Lập kế hoạch tháng {monthNum(month)}</h2>
          <p>Dán ghi chú thu chi của bạn hoặc gõ từng dòng.</p>
          <div class="stack">
            {prevItems.length > 0 && (
              <button class="btn" onClick={() => copyFromMonth(prev, month)}>
                Chép từ tháng {monthNum(prev)}
              </button>
            )}
            <button class={prevItems.length ? 'btn secondary' : 'btn'} onClick={onPaste}>
              Dán từ Ghi chú
            </button>
            <button class="btn secondary" onClick={() => inputRef.current?.focus()}>
              Gõ từng dòng
            </button>
          </div>
        </div>
      ) : (
        <div class="sheet-lines">
          <h2>Thu</h2>
          {by('income').map((it) => (
            <Line key={it.id} it={it} onEdit={onEdit} />
          ))}
          <div class="line total">
            <span>Tổng thu</span>
            <span class="val">
              <NoteNum v={sum.income} />
            </span>
          </div>

          <h2>Chi phải trả</h2>
          {by('expense').map((it) => (
            <Line key={it.id} it={it} onEdit={onEdit} />
          ))}
          <div class="line total">
            <span>Còn lại để chia</span>
            <span class="val">
              <NoteNum v={sum.surplus} />
            </span>
          </div>

          <h2>Chia phần còn lại</h2>
          {by('allocation')
            .filter((i) => !i.isRemainder)
            .map((it) => {
              const c = cutOf(it.id);
              return <Line key={it.id} it={it} onEdit={onEdit} tag={c ? `cắt ${fmtK(c)}` : undefined} />;
            })}
          {rem ? (
            <>
              {sum.split.buffer > 0 && (
                <button class="line derived" onClick={() => onEdit(rem.id)}>
                  <span class="lbl">
                    quỹ dự phòng<span class="tag">{sum.split.stocks > 0 ? 'nửa phần dư' : 'phần dư'}</span>
                  </span>
                  <span class="val">
                    <NoteNum v={sum.split.buffer} />
                  </span>
                </button>
              )}
              <button class="line derived" onClick={() => onEdit(rem.id)}>
                <span class="lbl">
                  {rem.label.toLowerCase()}
                  <span class="tag">{sum.split.buffer > 0 ? 'nửa phần dư' : 'phần dư'}</span>
                </span>
                <span class="val">
                  <NoteNum v={sum.split.stocks} />
                </span>
              </button>
            </>
          ) : (
            sum.remainder !== 0 && (
              <div class="line derived">
                <span class="lbl muted">Chưa chia</span>
                <span class="val">
                  <NoteNum v={sum.remainder} />
                </span>
              </div>
            )
          )}
          {fmtWarn && (
            <p class="alert">
              <IconWarn />
              <span>{fmtWarn}</span>
            </p>
          )}
          <p class="note" style={{ margin: '0.5rem 0 0' }}>
            <button class="link-btn" style={{ padding: 0 }} onClick={onPaste}>
              Dán thêm từ Ghi chú
            </button>
          </p>
        </div>
      )}

      <form class="adder" onSubmit={submit}>
        <div class="seg" role="group" aria-label="Thêm vào nhóm" style={{ marginBottom: '10px' }}>
          {(['income', 'expense', 'allocation'] as Section[]).map((sec) => (
            <button type="button" key={sec} aria-pressed={section === sec} onClick={() => setSection(sec)}>
              {SECTION_NAME[sec]}
            </button>
          ))}
        </div>
        <label for="newline">Thêm dòng</label>
        <input
          id="newline"
          ref={inputRef}
          class="field"
          type="text"
          placeholder="cafe 45"
          autocomplete="off"
          enterkeyhint="done"
          value={text}
          onInput={(e) => {
            setText(e.currentTarget.value);
            setErr(null);
          }}
        />
        <p class={'preview' + (err || (preview && !preview.ok) ? ' err' : '')} aria-live="polite">
          {err ?? previewText}
        </p>
      </form>
    </main>
  );
}
