import { useState } from 'preact/hooks';
import type { Mode, Occurrence } from '../core/cashflow';
import { addMonths, dateInMonth, daysInMonth, dayNum, diffDays, lastDayOf, monthNum, monthTitle, weekday, type ISODate, type MonthId } from '../core/dates';
import { fmtK, speakVnd } from '../core/money';
import { forecastDays, HORIZON_DAYS, monthOccurrences, todayView } from '../app/derive';
import type { AppState } from '../app/state';
import { buildJournal, dailyNet, journalTotals } from '../core/journal';
import { Check, IconChevron, IconPlus, Money, Segmented } from './common';
import { Sparkline, type SparkPoint } from './Sparkline';

interface Props {
  s: AppState;
  t: ISODate;
  selected: ISODate;
  onSelect: (d: ISODate) => void;
  onToggle: (o: Occurrence) => void;
  onEditItem: (monthId: MonthId, itemId: string) => void;
  onAddOnDay: (d: ISODate) => void;
  onAnalysis: (m: MonthId) => void;
}

interface DayRow {
  occ: Occurrence;
  signed: number;
  done: boolean;
  late: boolean;
}

export function CalendarTab({ s, t, selected, onSelect, onToggle, onEditItem, onAddOnDay, onAnalysis }: Props) {
  const [mode, setMode] = useState<Mode>('safe');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const toggleSec = (k: string) => setClosed((c) => ({ ...c, [k]: !c[k] }));
  const month: MonthId = selected.slice(0, 7);
  const n = daysInMonth(month);
  const floor = s.settings.floor;
  const held = todayView(s, t).held;
  const horizon = Math.min(130, Math.max(HORIZON_DAYS, diffDays(lastDayOf(month), t) + 1));
  const days = forecastDays(s, t, mode, horizon);
  const byDate = new Map(days.map((d) => [d.date, d]));
  const monthOcc = monthOccurrences(s, month);
  const journal = buildJournal({ month, ledger: s.ledger, status: s.status, months: s.months });
  const jTotals = journalTotals(journal);
  const netByDay = dailyNet(journal);

  const rowsFor = (date: ISODate): DayRow[] => {
    const rows: DayRow[] = [];
    for (const o of monthOcc) {
      const st = s.status[o.id];
      if (st && o.expected === date) {
        const amt = st.amount ?? o.amount;
        rows.push({ occ: o, signed: o.section === 'income' ? amt : -amt, done: true, late: false });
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

  const monthDays = cells.filter((c): c is ISODate => !!c);
  const lowDays = monthDays.filter((c) => byDate.get(c)?.low);
  const points: SparkPoint[] = monthDays.map((c) => {
    const f = byDate.get(c);
    return { date: c, v: f ? f.min - held : null };
  });
  const sel = rowsFor(selected);
  const selDay = byDate.get(selected);
  const thisMonth = t.slice(0, 7);
  const lowest = points.reduce((m, p) => (p.v !== null && p.v < m ? p.v : m), Infinity);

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

      <div style={{ padding: '6px 16px 12px' }}>
        <Segmented
          label="Cách tính"
          value={mode}
          onChange={setMode}
          options={[
            ['normal', 'Bình thường'],
            ['safe', 'Thận trọng'],
          ]}
        />
        <p class="group-f" style={{ padding: '0 4px' }}>
          {mode === 'safe' ? 'Tiền vào tính theo ngày về muộn nhất; trong ngày trừ tiền ra trước.' : 'Tiền vào tính theo ngày thường về.'}
        </p>
      </div>

      <section class="group" aria-label="Lịch dòng tiền">
        <div class="card">
          <div class="spark-wrap">
            <Sparkline
              points={points}
              floor={floor}
              selected={selected}
              onScrub={onSelect}
              label={`Số dư dự kiến ${monthTitle(month)}. ${lowDays.length ? `Có ${lowDays.length} ngày dưới mức giữ lại.` : 'Không ngày nào dưới mức giữ lại.'}${Number.isFinite(lowest) ? ` Thấp nhất ${speakVnd(lowest)}.` : ''}`}
            />
            <div class="spark-legend" aria-hidden="true">
              <span>1/{monthNum(month)}</span>
              <span>– – giữ lại {fmtK(floor)}</span>
              <span>
                {n}/{monthNum(month)}
              </span>
            </div>
          </div>
          {lowDays.length > 0 && (
            <div style={{ padding: '0 12px 4px' }}>
              <button class="pill red" onClick={() => onSelect(lowDays[0])}>
                Có {lowDays.length} ngày dưới mức giữ lại {fmtK(floor)} →
              </button>
            </div>
          )}
          <div class="cal-month-sum">
            <span>
              Thu <b class="green">{fmtK(jTotals.thu)}</b>
            </span>
            <span>
              Chi <b>{fmtK(jTotals.chi)}</b>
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
              const low = !!byDate.get(c)?.low;
              const cls = ['cell', low ? 'low' : '', c < t ? 'past' : '', c === t ? 'today' : ''].join(' ');
              const aria =
                `${dayNum(c)} tháng ${monthNum(month)}` +
                (c === t ? ', hôm nay' : '') +
                (low ? ', dưới mức giữ lại' : '') +
                (ins ? ', có tiền vào' : '') +
                (outs ? ', có tiền ra' : '');
              return (
                <button key={c} class={cls} aria-pressed={c === selected} aria-label={aria} onClick={() => onSelect(c)}>
                  <span class="cell-n">{dayNum(c)}</span>
                  {netByDay.has(c) && netByDay.get(c) !== 0 && (
                    <span class={'cell-amt ' + ((netByDay.get(c) ?? 0) < 0 ? 'neg' : 'pos')} aria-hidden="true">
                      {(netByDay.get(c) ?? 0) < 0 ? '−' : '+'}
                      {fmtK(Math.abs(netByDay.get(c) ?? 0))}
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
          {selDay?.low && <span class="red">Dưới mức giữ lại</span>}
        </h2>
        <div class="card" style={{ ['--inset' as string]: '54px' }}>
          {sel.length === 0 && <div class="row l2">Không có khoản nào</div>}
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
          <button class="row" style={{ color: 'var(--tint)' }} onClick={() => onAddOnDay(selected)}>
            <IconPlus />
            <span class="grow">Thêm khoản ngày này</span>
          </button>
        </div>
        {selDay && (
          <div class="card" style={{ marginTop: '10px' }}>
            <div class="day-total" style={{ borderTop: 0 }}>
              <span>Số dư cuối ngày</span>
              <span class={'v ' + (selDay.end - held < floor ? 'red' : '')}>
                <Money v={selDay.end} />
              </span>
            </div>
          </div>
        )}
        {!selDay && selected < t && <p class="group-f">Ngày đã qua: chỉ hiện các khoản, không có số dư dự phóng.</p>}
      </section>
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
          {journal.map((r) => (
            <div class="ledger-row" key={r.id}>
              <span class="l2">{String(dayNum(r.date)).padStart(2, '0')}/{String(monthNum(month)).padStart(2, '0')}</span>
              <span>
                {r.label}
                {r.note && <span class="l2"> · {r.note}</span>}
              </span>
              <span class="r green">{r.thu > 0 ? fmtK(r.thu) : ''}</span>
              <span class="r">{r.chi > 0 ? fmtK(r.chi) : ''}</span>
            </div>
          ))}
          {journal.length > 0 && (
            <>
              <div class="ledger-row ledger-total">
                <span />
                <span>Cộng</span>
                <span class="r green">{fmtK(jTotals.thu)}</span>
                <span class="r">{fmtK(jTotals.chi)}</span>
              </div>
              <div class="ledger-row ledger-total">
                <span />
                <span>{jTotals.net < 0 ? 'Hụt (chi hơn thu)' : 'Dư (thu hơn chi)'}</span>
                <span class="r green">{jTotals.net > 0 ? fmtK(jTotals.net) : ''}</span>
                <span class="r red">{jTotals.net < 0 ? fmtK(-jTotals.net) : ''}</span>
              </div>
            </>
          )}
        </div>}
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
    </main>
  );
}
