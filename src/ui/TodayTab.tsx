import { useState } from 'preact/hooks';
import { effectiveDate, findShortfalls, lateIncomes, safeToSpend, type Occurrence } from '../core/cashflow';
import { addDays, dayNum, ddmm, diffDays, longDate, type ISODate } from '../core/dates';
import { fmtK } from '../core/money';
import { effectiveItems, forecastFor, setBalance, type AppState } from '../app/state';
import { IconGear, IconWarn, Money, parseMoneyInput } from './common';

interface Props {
  s: AppState;
  t: ISODate;
  onSettings: () => void;
  onToggle: (o: Occurrence) => void;
  onOpenSplit: (occId: string) => void;
  onOpenDay: (d: ISODate) => void;
  onGoPlan: () => void;
}

const PRIORITY_SUB: Record<number, string> = { 0: 'bắt buộc', 1: 'thiết yếu', 2: 'linh hoạt', 3: 'đầu tư' };

function subText(o: Occurrence, done: boolean, t: ISODate, s: AppState): string {
  const item = effectiveItems(s, o.monthId).find((i) => i.id === o.itemId);
  if (done) return o.section === 'income' ? 'Đã nhận' : 'Đã trả';
  const parts: string[] = [];
  if (o.section === 'expense' && o.expected < t) parts.push(`Quá hạn ${ddmm(o.expected)}`);
  else if (o.section === 'income' && o.latest < t) parts.push(`Trễ, thường về ${ddmm(o.expected)}`);
  else if (o.section === 'income' && o.latest !== o.expected) parts.push(`Thường về ${ddmm(o.expected)}–${ddmm(o.latest).slice(0, 2)}`);
  else parts.push(ddmm(o.expected));
  if (o.section === 'expense') {
    if (o.account) parts.push(o.account);
    parts.push(o.autopay ? 'tự trừ' : PRIORITY_SUB[o.priority]);
  }
  if (o.count > 1) parts.push(`lần ${o.index + 1}/${o.count}`);
  if (item?.dateIsGuess) parts.push('ngày ví dụ');
  return parts.join(', ');
}

export function TodayTab({ s, t, onSettings, onToggle, onOpenSplit, onOpenDay, onGoPlan }: Props) {
  const floor = s.settings.floor;
  const { occ, days } = forecastFor(s, t, 'safe', 45);
  const hasPlan = effectiveItems(s, t.slice(0, 7)).length > 0;
  const { safe, reserved } = safeToSpend(days, s.balance, floor);
  const runway = days.slice(0, 14);
  const lowCount = runway.filter((d) => d.low).length;
  const top = Math.max(1, ...runway.map((d) => d.end));

  // Cảnh báo: tối đa 1 dòng.
  let alert: string | null = null;
  const late = lateIncomes(occ, s.status, t)[0];
  const short = findShortfalls(days, floor, occ, s.status)[0];
  if (late) {
    alert = `Chưa thấy tiền ${late.label.toLowerCase()} (thường về ngày ${dayNum(late.expected)}–${dayNum(late.latest)}).`;
    if (short) alert += ` Ngày ${dayNum(short.date)} đang thiếu ${fmtK(short.shortBy)}.`;
  } else if (short) {
    alert = short.riskyIncome
      ? `Ngày ${dayNum(short.date)} thiếu ${fmtK(short.shortBy)} nếu tiền ${short.riskyIncome.label.toLowerCase()} về muộn.`
      : `Ngày ${dayNum(short.date)} (${ddmm(short.date)}) thiếu ${fmtK(short.shortBy)} so với mức giữ lại.`;
  }

  const until = addDays(t, 7);
  const upcoming = occ
    .filter((o) => {
      const st = s.status[o.id];
      if (st) return st.at === t;
      return effectiveDate(o, t, 'normal').date <= until;
    })
    .sort((a, b) => a.expected.localeCompare(b.expected));

  const backupAge = s.settings.lastBackupAt ? diffDays(t, s.settings.lastBackupAt) : null;
  const guessCount = effectiveItems(s, t.slice(0, 7)).filter((i) => i.dateIsGuess).length;

  return (
    <main class="screen" aria-labelledby="today-h">
      <div class="head" style={{ paddingTop: 0 }}>
        <span class="muted" style={{ fontSize: '0.9375rem' }}>
          {longDate(t)}
        </span>
        <button class="icon-btn" aria-label="Cài đặt" onClick={onSettings} style={{ marginRight: '-10px' }}>
          <IconGear />
        </button>
      </div>

      {!hasPlan ? (
        <div class="empty">
          <h2 id="today-h">Lập kế hoạch tháng {Number(t.slice(5, 7))}</h2>
          <p>Dán ghi chú thu chi của bạn hoặc gõ từng dòng. Sau đó app sẽ tính số tiền tiêu được mỗi ngày.</p>
          <button class="btn" onClick={onGoPlan}>
            Mở Kế hoạch
          </button>
        </div>
      ) : (
        <>
          <div class="hero">
            <h1 id="today-h">Tiêu được hôm nay</h1>
            <p class={'big' + (safe < 0 ? ' neg' : '')}>
              <Money v={safe} />
            </p>
            <p class="sub">
              {safe < 0 ? (
                <>Thiếu {fmtK(-safe)} cho khoản sắp trả. </>
              ) : (
                <>Đã giữ {fmtK(reserved)} cho khoản sắp trả. </>
              )}
              Số dư {fmtK(s.balance)}.
            </p>
          </div>

          {!s.balanceSetAt && <BalancePrompt t={t} />}

          <section class="card card-pad" aria-labelledby="runway-h" style={{ paddingBottom: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <h2 id="runway-h">14 ngày tới</h2>
              <button class="link-btn" style={{ margin: '-12px 0', fontSize: '0.9375rem' }} onClick={() => onOpenDay(t)}>
                Xem lịch
              </button>
            </div>
            <button
              class="runway"
              aria-label={`Số dư dự kiến 14 ngày tới. ${lowCount ? `Có ${lowCount} ngày dưới mức giữ lại.` : 'Không ngày nào dưới mức giữ lại.'} Mở lịch.`}
              onClick={() => onOpenDay((runway.find((d) => d.low) ?? runway[0]).date)}
            >
              {runway.map((d) => (
                <span
                  key={d.date}
                  class={d.low ? 'low' : ''}
                  style={{ height: `${Math.max(6, Math.round((Math.max(d.end, 0) / top) * 80))}px` }}
                />
              ))}
            </button>
            <div class="axis" aria-hidden="true">
              <span>{ddmm(runway[0].date)}</span>
              <span>{ddmm(runway[6].date)}</span>
              <span>{ddmm(runway[13].date)}</span>
            </div>
            {alert && (
              <p class="alert" role="status">
                <IconWarn />
                <span>{alert}</span>
              </p>
            )}
          </section>

          <section class="card" aria-labelledby="due-h">
            <h2 id="due-h" style={{ padding: '14px 14px 4px' }}>
              Sắp đến hạn
            </h2>
            {upcoming.length === 0 && (
              <p class="row" style={{ margin: 0, color: 'var(--ink-3)' }}>
                Không có khoản nào trong 7 ngày tới.
              </p>
            )}
            {upcoming.map((o) => {
              const done = !!s.status[o.id];
              const inflow = o.section === 'income';
              const amount = s.status[o.id]?.amount ?? o.amount;
              return (
                <button
                  key={o.id}
                  class={'row' + (done ? ' done' : '')}
                  aria-pressed={done}
                  onClick={() => (done && inflow && s.splits[o.id] ? onOpenSplit(o.id) : onToggle(o))}
                >
                  <span class={'tick' + (done ? ' on' : '')} aria-hidden="true">
                    {done ? '✓' : ''}
                  </span>
                  <span class="grow">
                    <span class="t">{o.label}</span>
                    <span class="s">{subText(o, done, t, s)}</span>
                  </span>
                  <Money v={inflow ? amount : amount} sign={inflow} class={'amt' + (inflow ? ' in' : '')} />
                </button>
              );
            })}
          </section>

          {guessCount > 0 && (
            <p class="note">
              {guessCount} khoản đang dùng ngày ví dụ.{' '}
              <button class="link-btn" style={{ minHeight: 0, padding: 0, fontSize: 'inherit' }} onClick={onGoPlan}>
                Sửa ngày thật
              </button>
            </p>
          )}
          {(backupAge === null || backupAge >= 7) && (
            <p class="note">
              {backupAge === null ? 'Chưa sao lưu lần nào. ' : `Sao lưu lần cuối ${backupAge} ngày trước. `}
              <button class="link-btn" style={{ minHeight: 0, padding: 0, fontSize: 'inherit' }} onClick={onSettings}>
                Sao lưu ngay
              </button>
            </p>
          )}
        </>
      )}
    </main>
  );
}

function BalancePrompt({ t }: { t: ISODate }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState(false);
  return (
    <form
      class="card card-pad"
      onSubmit={(e) => {
        e.preventDefault();
        const n = parseMoneyInput(v);
        if (n === null) return setErr(true);
        setBalance(n, t);
      }}
    >
      <label for="bal-in" style={{ display: 'block', fontSize: '0.9375rem', fontWeight: 600, marginBottom: '8px' }}>
        Bạn đang có bao nhiêu tiền?
      </label>
      <div style={{ display: 'flex', gap: '8px' }}>
        <input
          id="bal-in"
          class="field"
          inputMode="decimal"
          placeholder="vd: 2900 hoặc 2tr9"
          value={v}
          onInput={(e) => {
            setV(e.currentTarget.value);
            setErr(false);
          }}
        />
        <button class="btn" style={{ width: 'auto', minHeight: '48px' }}>
          Lưu
        </button>
      </div>
      <p class={'preview' + (err ? ' err' : '')}>{err ? 'Không hiểu số tiền, vd: 2900' : 'Số trần tính bằng nghìn đồng.'}</p>
    </form>
  );
}
