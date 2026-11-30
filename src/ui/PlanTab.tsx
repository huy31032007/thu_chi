import { useRef, useState } from 'preact/hooks';
import { addMonths, monthNum, monthTitle, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { parseLine } from '../core/parser/line';
import type { PlanItem, Section } from '../core/types';
import { envelopesOf, summaryOf } from '../app/derive';
import { addLine, copyFromMonth, type AppState } from '../app/state';
import { IconChevron, NoteNum, Segmented } from './common';

interface Props {
  s: AppState;
  month: MonthId;
  onMonth: (m: MonthId) => void;
  onEdit: (id: string) => void;
  onPaste: () => void;
  onClose: () => void;
}

const SECTION_NAME: Record<Section, string> = { income: 'Thu', expense: 'Chi', allocation: 'Linh hoạt' };

function Tags({ it }: { it: PlanItem }) {
  return (
    <>
      {it.autopay && <span class="tag blue">Auto-pay</span>}
      {it.currency === 'USD' && <span class="tag">USD</span>}
      {it.dateIsGuess && <span class="tag orange">ngày ví dụ</span>}
    </>
  );
}

export function PlanTab({ s, month, onMonth, onEdit, onPaste, onClose }: Props) {
  const items = s.months[month]?.items ?? [];
  const prev = addMonths(month, -1);
  const prevItems = s.months[prev]?.items ?? [];
  const sum = summaryOf(s, month);
  const envs = envelopesOf(s, month);
  const [section, setSection] = useState<Section>('expense');
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const opts = { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases };

  const by = (sec: Section) => items.filter((i) => i.section === sec);
  const rem = items.find((i) => i.isRemainder);
  const flex = by('allocation').filter((i) => !i.isRemainder);
  const cutTotal = sum.cuts.reduce((a, c) => a + c.amount, 0);
  const closed = s.closedMonths[month];

  const preview = text.trim() ? parseLine(text, opts) : null;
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

  const line = (it: PlanItem, right?: preact.ComponentChildren, sub?: string) => (
    <button key={it.id} class="row" onClick={() => onEdit(it.id)} aria-label={`${it.sourceText}, ${fmtK(it.amount)}. Sửa`}>
      <span class="grow">
        <span class="t">
          {it.sourceText}
          <Tags it={it} />
        </span>
        {sub && <span class="s">{sub}</span>}
      </span>
      {right ?? <NoteNum v={it.amount} class="amt math" />}
    </button>
  );

  return (
    <main class="screen" style={{ paddingTop: 0 }} aria-labelledby="plan-h">
      <div class="summary">
        <div class="navbar" style={{ padding: '0 4px 6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', marginLeft: '-8px' }}>
            <button class="icon-btn" aria-label={`Tháng ${monthNum(prev)}`} onClick={() => onMonth(prev)}>
              <IconChevron left />
            </button>
            <h1 id="plan-h" style={{ margin: 0, fontSize: '1.0625rem', fontWeight: 600 }} aria-label={monthTitle(month)}>
              Tháng {monthNum(month)} <span class="l2" style={{ fontWeight: 400 }}>{month.slice(0, 4)}</span>
            </h1>
            <button class="icon-btn" aria-label={`Tháng ${monthNum(addMonths(month, 1))}`} onClick={() => onMonth(addMonths(month, 1))}>
              <IconChevron />
            </button>
          </div>
          <div style={{ display: 'flex', gap: '4px' }}>
            <button class="text-btn" onClick={onPaste}>
              Dán
            </button>
            {items.length > 0 && (
              <button class="text-btn" style={{ fontWeight: 600 }} onClick={onClose}>
                {closed ? 'Đã chốt' : 'Chốt tháng'}
              </button>
            )}
          </div>
        </div>
        {items.length > 0 && (
          <div class="summary-card" aria-label="Tóm tắt tháng">
            <div>
              <div class="k">Thu</div>
              <div class="v green">{fmtK(sum.income)}</div>
            </div>
            <div>
              <div class="k">Chi</div>
              <div class="v">{fmtK(sum.expense)}</div>
            </div>
            <div>
              <div class="k">Còn lại</div>
              <div class={'v ' + (sum.surplus < 0 ? 'red' : 'gold')}>{fmtK(sum.surplus)}</div>
            </div>
            <div class="flow">
              {rem ? (
                <>
                  <span>Hứng dư</span>
                  <b>{fmtK(Math.max(0, sum.remainder))}</b>
                  <span aria-hidden="true">→</span>
                  <span>Quỹ</span>
                  <b>{fmtK(sum.split.buffer)}</b>
                  <span aria-hidden="true">/</span>
                  <span>{rem.label}</span>
                  <b>{fmtK(sum.split.stocks)}</b>
                </>
              ) : (
                <span>Chưa có khoản hứng phần còn lại</span>
              )}
              {cutTotal > 0 && <span class="red" style={{ width: '100%' }}>Đã tự cắt giảm {fmtK(cutTotal)} vì chi vượt thu</span>}
            </div>
          </div>
        )}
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
            <button class={prevItems.length ? 'btn gray' : 'btn'} onClick={onPaste}>
              Dán từ Ghi chú
            </button>
            <button class="btn gray" onClick={() => inputRef.current?.focus()}>
              Gõ từng dòng
            </button>
          </div>
        </div>
      ) : (
        <>
          <section class="group">
            <h2 class="group-h">
              <span>Thu nhập</span>
              <NoteNum v={sum.income} class="num" />
            </h2>
            <div class="card">{by('income').map((it) => line(it))}</div>
          </section>

          <section class="group">
            <h2 class="group-h">
              <span>Chi cố định & Thiết yếu</span>
              <NoteNum v={sum.expense} class="num" />
            </h2>
            <div class="card">{by('expense').map((it) => line(it))}</div>
          </section>

          {flex.length > 0 && (
            <section class="group">
              <h2 class="group-h">
                <span>Ngân sách linh hoạt</span>
              </h2>
              <div class="card">
                {flex.map((it) => {
                  const env = envs.find((e) => e.itemId === it.id);
                  const after = sum.allocations[it.id] ?? it.amount;
                  const right =
                    after !== it.amount ? (
                      <span class="amt">
                        <span class="struck num">{fmtK(it.amount).replace('k', '')}</span>
                        <NoteNum v={after} class="math" />
                      </span>
                    ) : undefined;
                  const sub = env && env.spent > 0 ? `Đã tiêu ${fmtK(env.spent)} · còn ${fmtK(env.remaining)}${env.over ? ' · vượt hạn mức' : ''}` : undefined;
                  return line(it, right, sub);
                })}
              </div>
            </section>
          )}

          <section class="group">
            <h2 class="group-h">
              <span>Quỹ & Đầu tư</span>
            </h2>
            <div class="card">
              {rem ? (
                <>
                  <button class="row" onClick={() => onEdit(rem.id)}>
                    <span class="grow">
                      <span class="t">Quỹ dự phòng</span>
                      <span class="s">{sum.split.buffer > 0 ? `${s.settings.bufferPct}% phần dư tới khi đủ mục tiêu` : 'Đã đủ mục tiêu'}</span>
                    </span>
                    <NoteNum v={sum.split.buffer} class="amt math" />
                  </button>
                  {line(rem, <NoteNum v={sum.split.stocks} class="amt math" />, 'Nhận phần còn lại, chuyển cuối cùng')}
                </>
              ) : (
                <div class="row">
                  <span class="grow l2">Chưa chia</span>
                  <NoteNum v={sum.remainder} class="amt math" />
                </div>
              )}
            </div>
            {sum.remainder < 0 && <p class="group-f red">Phần chia vượt phần còn lại {fmtK(-sum.remainder)}. Đã cắt theo thứ tự trong Cài đặt.</p>}
          </section>
        </>
      )}

      <form class="adder" onSubmit={submit}>
        <h2 class="group-h" style={{ padding: '0 16px' }}>
          <label for="newline">Thêm dòng</label>
        </h2>
        <div style={{ marginBottom: '8px' }}>
          <Segmented
            label="Thêm vào nhóm"
            value={section}
            onChange={setSection}
            options={[
              ['income', 'Thu'],
              ['expense', 'Chi'],
              ['allocation', 'Linh hoạt'],
            ]}
          />
        </div>
        <input
          id="newline"
          ref={inputRef}
          class="field"
          type="text"
          placeholder="xăng 130x4"
          autocomplete="off"
          enterkeyhint="done"
          value={text}
          onInput={(e) => {
            setText(e.currentTarget.value);
            setErr(null);
          }}
        />
        <p class={'preview' + (err || (preview && !preview.ok) ? ' err' : preview?.ok ? ' gold' : '')} aria-live="polite">
          {err ?? previewText}
        </p>
      </form>
    </main>
  );
}
