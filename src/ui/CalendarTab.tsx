import { useState } from 'preact/hooks';
import { generateOccurrences, type ForecastEvent, type Mode, type Occurrence } from '../core/cashflow';
import { addMonths, dateInMonth, daysInMonth, dayNum, diffDays, monthNum, weekday, type ISODate, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { effectiveItems, forecastFor, type AppState } from '../app/state';
import { IconChevron, Money } from './common';

interface Props {
  s: AppState;
  t: ISODate;
  selected: ISODate;
  onSelect: (d: ISODate) => void;
}

interface DayInfo {
  ins: number;
  outs: number;
  low: boolean;
  end: number | null;
  rows: { label: string; signed: number; note?: string }[];
}

export function CalendarTab({ s, t, selected, onSelect }: Props) {
  const [mode, setMode] = useState<Mode>('safe');
  const month: MonthId = selected.slice(0, 7);
  const n = daysInMonth(month);
  const lastDay = dateInMonth(month, n);
  const horizon = Math.max(1, diffDays(lastDay, t) + 1);
  const { days } = forecastFor(s, t, mode, Math.min(horizon, 120));
  const byDate = new Map(days.map((d) => [d.date, d]));
  const monthOcc: Occurrence[] = generateOccurrences(effectiveItems(s, month), month);

  const info = (date: ISODate): DayInfo => {
    const f = byDate.get(date);
    const rows: DayInfo['rows'] = [];
    let ins = 0;
    let outs = 0;
    // Khoản đã trả/đã nhận (theo ngày dự kiến)
    for (const o of monthOcc) {
      if (o.expected !== date || !s.status[o.id]) continue;
      const amt = s.status[o.id].amount ?? o.amount;
      const signed = o.section === 'income' ? amt : -amt;
      rows.push({ label: o.label, signed, note: o.section === 'income' ? 'đã nhận' : 'đã trả' });
      signed > 0 ? ins++ : outs++;
    }
    if (f) {
      for (const e of f.events as ForecastEvent[]) {
        rows.push({ label: e.occ.label, signed: e.signed, note: e.late ? 'trễ' : undefined });
        e.signed > 0 ? ins++ : outs++;
      }
    } else if (date < t) {
      for (const o of monthOcc) {
        if (o.expected !== date || s.status[o.id]) continue;
        rows.push({ label: o.label, signed: o.section === 'income' ? o.amount : -o.amount, note: 'chưa đánh dấu' });
        o.section === 'income' ? ins++ : outs++;
      }
    }
    return { ins, outs, low: !!f?.low, end: f ? f.end : null, rows };
  };

  const lead = (weekday(dateInMonth(month, 1)) + 6) % 7; // thứ Hai đầu tuần
  const cells: (ISODate | null)[] = [...Array(lead).fill(null)];
  for (let d = 1; d <= n; d++) cells.push(dateInMonth(month, d));
  while (cells.length % 7) cells.push(null);

  const sel = info(selected);
  const thisMonth = t.slice(0, 7);
  const lowDays = cells.filter((c) => c && byDate.get(c)?.low).length;

  return (
    <main class="screen" aria-labelledby="cal-h">
      <div class="head">
        <div style={{ display: 'flex', alignItems: 'center', gap: '2px', marginLeft: '-12px' }}>
          <button
            class="icon-btn"
            aria-label={`Tháng ${monthNum(addMonths(month, -1))}`}
            onClick={() => onSelect(dateInMonth(addMonths(month, -1), 1))}
          >
            <IconChevron left />
          </button>
          <h1 id="cal-h">Tháng {monthNum(month)}</h1>
          <button
            class="icon-btn"
            aria-label={`Tháng ${monthNum(addMonths(month, 1))}`}
            onClick={() => onSelect(dateInMonth(addMonths(month, 1), 1))}
          >
            <IconChevron />
          </button>
        </div>
        {month !== thisMonth && (
          <button class="link-btn" onClick={() => onSelect(t)}>
            Hôm nay
          </button>
        )}
      </div>
      <div style={{ padding: '12px 20px 0' }}>
        <div class="seg" role="group" aria-label="Cách tính">
          <button aria-pressed={mode === 'normal'} onClick={() => setMode('normal')}>
            Bình thường
          </button>
          <button aria-pressed={mode === 'safe'} onClick={() => setMode('safe')}>
            Thận trọng
          </button>
        </div>
        <p class="muted" style={{ margin: '8px 0 0', fontSize: '0.8125rem', lineHeight: 1.4 }}>
          {mode === 'safe'
            ? 'Tính như tiền về muộn nhất và tiền ra trước tiền vào trong ngày.'
            : 'Tính theo ngày tiền thường về.'}
          {lowDays > 0 ? ` Có ${lowDays} ngày dưới mức giữ lại ${fmtK(s.settings.floor)}.` : ''}
        </p>
      </div>

      <section class="card" style={{ padding: '10px 8px', marginTop: '12px' }} aria-label="Lịch tháng">
        <div class="cal-head" aria-hidden="true">
          {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div class="cal">
          {cells.map((c, i) => {
            if (!c) return <span key={'b' + i} class="cell blank" aria-hidden="true" />;
            const d = info(c);
            const cls = ['cell', d.low ? 'low' : '', c < t ? 'past' : '', c === t ? 'today' : ''].join(' ');
            const label =
              `Ngày ${dayNum(c)}` +
              (c === t ? ', hôm nay' : '') +
              (d.low ? ', dưới mức giữ lại' : '') +
              (d.ins ? `, ${d.ins} khoản tiền vào` : '') +
              (d.outs ? `, ${d.outs} khoản tiền ra` : '');
            return (
              <button key={c} class={cls} aria-pressed={c === selected} aria-label={label} onClick={() => onSelect(c)}>
                <span class="n">{dayNum(c)}</span>
                <span class="m" aria-hidden="true">
                  {d.ins ? <span class="plus">+</span> : null}
                  {d.outs ? '−' : ''}
                </span>
              </button>
            );
          })}
        </div>
        <div class="legend">
          <span>
            <span class="in">+</span> tiền vào
          </span>
          <span>
            <b>−</b> tiền ra
          </span>
          <span>
            <span class="sw" /> dưới mức giữ lại
          </span>
        </div>
      </section>

      <section class="card card-pad" aria-labelledby="day-h">
        <h2 id="day-h">
          Ngày {dayNum(selected)} tháng {monthNum(month)}
        </h2>
        {sel.rows.length === 0 && <div class="kv muted">Không có khoản nào</div>}
        {sel.rows.map((r, i) => (
          <div class="kv" key={i}>
            <span>
              {r.label}
              {r.note && <span class="muted" style={{ fontSize: '0.8125rem' }}> · {r.note}</span>}
            </span>
            <Money v={r.signed} sign class={r.signed > 0 ? 'in num' : 'num'} />
          </div>
        ))}
        <div class="kv foot">
          <span>Số dư cuối ngày</span>
          {sel.end === null ? (
            <span>{selected < t ? 'đã qua' : '—'}</span>
          ) : (
            <span class={sel.low ? '' : 'gold'} style={{ fontWeight: 600, color: sel.low ? 'var(--warn-ink)' : undefined }}>
              <Money v={sel.end} />
            </span>
          )}
        </div>
      </section>
    </main>
  );
}
