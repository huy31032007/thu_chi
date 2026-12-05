import { useState } from 'preact/hooks';
import type { Mode, Occurrence } from '../core/cashflow';
import { addMonths, dateInMonth, daysInMonth, dayNum, diffDays, lastDayOf, monthNum, monthTitle, weekday, type ISODate, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { forecastDays, HORIZON_DAYS, monthOccurrences } from '../app/derive';
import { deleteEntry, isEditableEntry, updateLedgerEntry, type AppState } from '../app/state';
import { isValidISO, longDate } from '../core/dates';
import { buildJournal, dailyTotals, journalTotals, type JournalRow } from '../core/journal';
import { Check, IconChevron, IconPlus, Money, Sheet, SheetTop, toInput } from './common';

interface Props {
  s: AppState;
  t: ISODate;
  selected: ISODate;
  onSelect: (d: ISODate) => void;
  onToggle: (o: Occurrence) => void;
  onEditItem: (monthId: MonthId, itemId: string) => void;
  onAddOnDay: (d: ISODate) => void;
  onAnalysis: (m: MonthId) => void;
  onHealth: (m: MonthId) => void;
}

interface DayRow {
  occ: Occurrence;
  signed: number;
  done: boolean;
  late: boolean;
}

/** Sửa / xoá một dòng trong sổ thu chi khi ghi sai. */
function LedgerEditSheet({ s, row, onClose }: { s: AppState; row: JournalRow; onClose: () => void }) {
  const [label, setLabel] = useState(row.label);
  const [amount, setAmount] = useState(toInput(row.thu || row.chi));
  const [date, setDate] = useState<ISODate>(row.date);
  const [err, setErr] = useState<{ field: string; message: string } | null>(null);
  void s;
  const submit = (e: Event) => {
    e.preventDefault();
    const r = updateLedgerEntry(row.id, { label, amountText: amount, date });
    if (!r.ok) return setErr({ field: r.field, message: r.message });
    onClose();
  };
  return (
    <Sheet onClose={onClose} labelledBy="led-h">
      <SheetTop id="led-h" title="Sửa khoản đã ghi" onClose={onClose} />
      <form class="stack" onSubmit={submit} style={{ gap: '14px' }}>
        <div class="ent-field">
          <label for="led-label">Nội dung</label>
          <input id="led-label" class="field" type="text" autocomplete="off" value={label} aria-invalid={err?.field === 'label'} onInput={(e) => { setLabel(e.currentTarget.value); setErr(null); }} />
        </div>
        <div class="ent-field">
          <label for="led-amt">Số tiền</label>
          <input id="led-amt" class="field num" type="text" inputMode="text" autocomplete="off" placeholder="vd 45 hoặc 1tr2" value={amount} aria-invalid={err?.field === 'amount'} onInput={(e) => { setAmount(e.currentTarget.value); setErr(null); }} />
        </div>
        <div class="ent-field">
          <label for="led-date">Ngày</label>
          <input id="led-date" class="field" type="date" value={date} aria-invalid={err?.field === 'date'} onInput={(e) => { setDate(e.currentTarget.value); setErr(null); }} />
          <span class="add-hint gold">{isValidISO(date) ? longDate(date) : 'Chọn ngày'}</span>
        </div>
        {err && <p class="add-hint red" role="alert">{err.message}</p>}
        <button class="btn" type="submit">Lưu</button>
        <button
          class="btn gray"
          type="button"
          onClick={() => {
            deleteEntry(row.id);
            onClose();
          }}
        >
          Xoá khoản này
        </button>
      </form>
    </Sheet>
  );
}

// Nhớ đóng/mở các mục giữa các lần đổi tab.
let closedMemo: Record<string, boolean> = {};

export function CalendarTab({ s, t, selected, onSelect, onToggle, onEditItem, onAddOnDay, onAnalysis, onHealth }: Props) {
  const mode: Mode = 'normal';
  const [closed, setClosed] = useState<Record<string, boolean>>(closedMemo);
  const toggleSec = (k: string) =>
    setClosed((c) => {
      closedMemo = { ...c, [k]: !c[k] };
      return closedMemo;
    });
  const month: MonthId = selected.slice(0, 7);
  const n = daysInMonth(month);
  const horizon = Math.min(130, Math.max(HORIZON_DAYS, diffDays(lastDayOf(month), t) + 1));
  const days = forecastDays(s, t, mode, horizon);
  const byDate = new Map(days.map((d) => [d.date, d]));
  const monthOcc = monthOccurrences(s, month);
  const journal = buildJournal({ month, ledger: s.ledger, status: s.status, months: s.months });
  const jTotals = journalTotals(journal);
  const totalsByDay = dailyTotals(journal);

  const rowsFor = (date: ISODate): DayRow[] => {
    const rows: DayRow[] = [];
    for (const o of monthOcc) {
      const st = s.status[o.id];
      if (st && o.expected === date) {
        if (st.state === 'done') {
          const amt = st.amount ?? o.amount;
          rows.push({ occ: o, signed: o.section === 'income' ? amt : -amt, done: true, late: false });
        } else rows.push({ occ: o, signed: o.section === 'income' ? o.amount : -o.amount, done: false, late: false }); // 'skipped': bỏ tích, có thể tích lại
      }
    }
    const f = byDate.get(date);
    if (f) for (const e of f.events) rows.push({ occ: e.occ, signed: e.signed, done: false, late: e.late });
    else if (date < t)
      for (const o of monthOcc)
        if (o.expected === date && !s.status[o.id]) rows.push({ occ: o, signed: o.section === 'income' ? o.amount : -o.amount, done: false, late: true });
    return rows;
  };

  const lead = (weekday(dateInMonth(month, 1)) + 6) % 7; // tuần bắt đầu Thứ Hai
  const cells: (ISODate | null)[] = [...Array(lead).fill(null)];
  for (let d = 1; d <= n; d++) cells.push(dateInMonth(month, d));
  while (cells.length % 7) cells.push(null);

  const sel = rowsFor(selected);
  const shownOcc = new Set(sel.map((r) => r.occ.id));
  const monthOccIds = new Set(monthOcc.map((o) => o.id));
  // Dòng sổ `st:` của khoản đã có dòng "Đã trả" ở ngày dự kiến thì không hiện lại ở ngày tích (tránh đếm đôi).
  const extra = journal.filter((r) => r.date === selected && !(r.id.startsWith('st:') && (shownOcc.has(r.id.slice(3)) || monthOccIds.has(r.id.slice(3)))));
  const thisMonth = t.slice(0, 7);
  const [editRow, setEditRow] = useState<JournalRow | null>(null);

  return (
    <main class="screen" aria-labelledby="cal-h">
      <div class="navbar">
        <div style={{ display: 'flex', alignItems: 'center', marginLeft: '-12px' }}>
          <button class="icon-btn" aria-label={`Tháng ${monthNum(addMonths(month, -1))}`} onClick={() => onSelect(dateInMonth(addMonths(month, -1), 1))}>
            <IconChevron left />
          </button>
          <h1 id="cal-h" style={{ margin: 0, fontSize: '1.0625rem', fontWeight: 600, minWidth: '8.5rem', textAlign: 'center' }}>
            {monthTitle(month)}
          </h1>
          <button class="icon-btn" aria-label={`Tháng ${monthNum(addMonths(month, 1))}`} onClick={() => onSelect(dateInMonth(addMonths(month, 1), 1))}>
            <IconChevron />
          </button>
        </div>
        {month !== thisMonth || selected !== t ? (
          <button class="pill" onClick={() => onSelect(t)}>
            Hôm nay
          </button>
        ) : null}
      </div>

      <div class="dk-cols">
        <div class="dk-col dk-side">
      <section class="group" aria-label="Lịch dòng tiền">
        <div class="card">
          <div class="cal-month-sum">
            <span>
              Thu <b class="green">{fmtK(jTotals.thu)}</b>
            </span>
            <span>
              Chi <b class="red">{fmtK(jTotals.chi)}</b>
            </span>
            <span>
              Chênh lệch <b class={jTotals.net < 0 ? 'red' : 'green'}>{(jTotals.net < 0 ? '−' : '') + fmtK(Math.abs(jTotals.net))}</b>
            </span>
          </div>
          <div class="cal-head" aria-hidden="true">
            {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div class="cal">
            {cells.map((c, i) => {
              if (!c) return <span key={'b' + i} class="cell blank" aria-hidden="true" />;
              const rows = rowsFor(c);
              const ins = rows.some((r) => r.signed > 0);
              const outs = rows.some((r) => r.signed < 0);
              const cls = ['cell', c < t ? 'past' : '', c === t ? 'today' : ''].join(' ');
              const day = totalsByDay.get(c) ?? { thu: 0, chi: 0 };
              const aria =
                `${dayNum(c)} tháng ${monthNum(month)}` +
                (c === t ? ', hôm nay' : '') +
                (ins ? ', có tiền vào' : '') +
                (outs ? ', có tiền ra' : '') +
                (day.thu > 0 ? `, nhận ${fmtK(day.thu)}` : '') +
                (day.chi > 0 ? `, tiêu ${fmtK(day.chi)}` : '');
              return (
                <button key={c} class={cls} aria-pressed={c === selected} aria-label={aria} onClick={() => onSelect(c)}>
                  <span class="cell-n">{dayNum(c)}</span>
                  {day.thu > 0 && (
                    <span class="cell-amt pos" aria-hidden="true">
                      +{fmtK(day.thu)}
                    </span>
                  )}
                  {day.chi > 0 && (
                    <span class="cell-amt neg" aria-hidden="true">
                      −{fmtK(day.chi)}
                    </span>
                  )}
                  <span class="dots" aria-hidden="true">
                    {ins && <i class="in" />}
                    {outs && <i />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section class="group" aria-labelledby="day-h">
        <h2 class="group-h" id="day-h">
          <span>
            {dayNum(selected)} tháng {monthNum(month)}
            {selected === t ? ' · Hôm nay' : ''}
          </span>
        </h2>
        <div class="card" style={{ ['--inset' as string]: '54px' }}>
          {sel.length === 0 && extra.length === 0 && <div class="row l2">Không có khoản nào</div>}
          {sel.map((r) => {
            const inflow = r.signed > 0;
            return (
              <div class="row-wrap" key={r.occ.id}>
                <button
                  class="icon-btn"
                  style={{ marginLeft: '6px', marginRight: '-14px' }}
                  aria-pressed={r.done}
                  aria-label={`${r.done ? 'Bỏ đánh dấu' : inflow ? 'Đánh dấu đã nhận' : 'Đánh dấu đã trả'} ${r.occ.label}`}
                  onClick={() => onToggle(r.occ)}
                >
                  <Check on={r.done} />
                </button>
                <button class={'row' + (r.done ? ' done' : '')} onClick={() => r.occ.itemId && onEditItem(r.occ.monthId, r.occ.itemId)}>
                  <span class="grow">
                    <span class="t">{r.occ.label}</span>
                    <span class="s">
                      {r.done ? (inflow ? 'Đã nhận' : 'Đã trả') : r.late ? 'Trễ hạn' : r.occ.moved ? 'Đã dời tới ngày này' : inflow ? 'Tiền vào' : 'Tiền ra'}
                    </span>
                  </span>
                  <Money v={r.signed} sign class={'amt' + (inflow ? ' green' : '')} />
                  <span class="chev">
                    <IconChevron size={16} />
                  </span>
                </button>
              </div>
            );
          })}
          {extra.map((r) => (
            <div class="row" key={r.id}>
              <span class="grow">
                <span class="t">{r.label}</span>
                <span class="s">{r.note ?? (r.thu > 0 ? 'Tiền vào' : 'Tiền ra')}</span>
              </span>
              <Money v={r.thu > 0 ? r.thu : -r.chi} sign class={'amt' + (r.thu > 0 ? ' green' : '')} />
            </div>
          ))}
          <button class="row" style={{ color: 'var(--tint)' }} onClick={() => onAddOnDay(selected)}>
            <IconPlus />
            <span class="grow">Thêm khoản ngày này</span>
          </button>
        </div>
      </section>
        </div>
        <div class="dk-col">
      <section class="group" aria-label="Sổ thu chi">
        <h2 class="group-h">
          <button type="button" class="section-toggle" aria-expanded={!closed.ledger} onClick={() => toggleSec('ledger')}>
            <span class={'folder-chev' + (closed.ledger ? '' : ' open')} aria-hidden="true">
              <IconChevron size={18} />
            </span>
            <span>Sổ thu chi tháng {monthNum(month)}</span>
          </button>
        </h2>
        {!closed.ledger && <div class="card ledger">
          <div class="ledger-row ledger-head" aria-hidden="true">
            <span>Ngày</span>
            <span>Diễn giải</span>
            <span class="r">Thu</span>
            <span class="r">Chi</span>
          </div>
          {journal.length === 0 && <div class="row l2">Chưa có khoản thu chi nào trong tháng.</div>}
          {journal.map((r) => {
            const stItem = r.id.startsWith('st:') ? r.id.slice(3).split(':') : null;
            const canEdit = isEditableEntry(s, r.id);
            const go = canEdit
              ? () => setEditRow(r)
              : stItem && stItem.length >= 3
                ? () => onEditItem(stItem[0], stItem.slice(1, -1).join(':'))
                : null;
            const cells = (
              <>
                <span class="l2">{String(dayNum(r.date)).padStart(2, '0')}/{String(monthNum(month)).padStart(2, '0')}</span>
                <span>
                  {r.label}
                  {r.note && <span class="l2"> · {r.note}</span>}
                </span>
                <span class="r green">{r.thu > 0 ? fmtK(r.thu) : ''}</span>
                <span class="r red">{r.chi > 0 ? fmtK(r.chi) : ''}</span>
              </>
            );
            return go ? (
              <button type="button" class="ledger-row" key={r.id} style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, font: 'inherit', color: 'inherit', cursor: 'pointer' }} aria-label={`${r.label}. Sửa`} onClick={go}>
                {cells}
              </button>
            ) : (
              <div class="ledger-row" key={r.id}>{cells}</div>
            );
          })}
          {journal.length > 0 && (
            <>
              <div class="ledger-row ledger-total">
                <span />
                <span>Cộng</span>
                <span class="r green">{fmtK(jTotals.thu)}</span>
                <span class="r red">{fmtK(jTotals.chi)}</span>
              </div>
              <div class="ledger-row ledger-total">
                <span />
                <span>{jTotals.net < 0 ? 'Hụt' : 'Dư'}</span>
                <span class="r green">{jTotals.net > 0 ? fmtK(jTotals.net) : ''}</span>
                <span class="r red">{jTotals.net < 0 ? fmtK(-jTotals.net) : ''}</span>
              </div>
            </>
          )}
        </div>}
      </section>
      <section class="group" aria-label="Tổng kết tháng">
        <div class="card">
          <button class="row" onClick={() => onHealth(month)}>
            <span class="grow">
              <span class="t">Tổng kết tháng {monthNum(month)}</span>
              <span class="s">Điểm dòng tiền, tiết kiệm, ngân sách, cách bạn dùng app</span>
            </span>
            <IconChevron />
          </button>
        </div>
      </section>
      <section class="group" aria-label="Phân tích các tháng">
        <h2 class="group-h">
          <button type="button" class="section-toggle" aria-expanded={!closed.analysis} onClick={() => toggleSec('analysis')}>
            <span class={'folder-chev' + (closed.analysis ? '' : ' open')} aria-hidden="true">
              <IconChevron size={18} />
            </span>
            <span>Phân tích các tháng</span>
          </button>
        </h2>
        {!closed.analysis && <div class="card">
          {[...s.analyses].sort((a, b) => b.monthId.localeCompare(a.monthId)).map((a) => (
            <button class="row" key={a.id} onClick={() => onAnalysis(a.monthId)}>
              <span class="grow">
                <span class="t">Tháng {monthNum(a.monthId)}/{a.monthId.slice(0, 4)}</span>
                <span class="s">{a.text.replace(/\s+/g, ' ').slice(0, 70)}…</span>
              </span>
              <span class="chev">
                <IconChevron size={16} />
              </span>
            </button>
          ))}
          <button class="row" style={{ color: 'var(--tint)' }} onClick={() => onAnalysis(month)}>
            <IconPlus />
            <span class="grow">Phân tích tháng {monthNum(month)}</span>
          </button>
        </div>}
      </section>
        </div>
      </div>
      {editRow && <LedgerEditSheet s={s} row={editRow} onClose={() => setEditRow(null)} />}
    </main>
  );
}
