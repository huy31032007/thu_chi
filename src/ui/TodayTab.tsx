import { useState } from 'preact/hooks';
import { planLookup } from '../core/entries';
import { effectiveDate, type Occurrence } from '../core/cashflow';
import { addDays, ddmm, diffDays, longDate, type ISODate } from '../core/dates';
import { fmtK, speakVnd } from '../core/money';
import { effectiveItems, paidOf, todayView } from '../app/derive';
import type { AppState } from '../app/state';
import { earnedOf } from '../core/sessions';
import { SessionControls, sessionSummary } from './SessionControls';
import { defaultEntryAmount, EntrySheet, lastReceivedChoice, PendingPanel, pendingSummary, todayEntryAmount, type EntrySheetState } from './IncomeRow';
import { Check, CountUp, IconCard, IconCalendarDot, IconClock, IconGear, IconPlus, Money } from './common';

interface Props {
  s: AppState;
  t: ISODate;
  onSettings: () => void;
  onToggle: (o: Occurrence) => void;
  onOpenSplit: (occId: string) => void;
  onGoPlan: () => void;
  onQuick: () => void;
  onInflow: () => void;
  onReconcile: () => void;
  onDeficit: () => void;
  onBackup: () => void;
}

const PRIORITY_SUB: Record<number, string> = { 0: 'Bắt buộc', 1: 'Thiết yếu', 2: 'Không bắt buộc', 3: 'Đầu tư' };

function subText(o: Occurrence, done: boolean, t: ISODate, guess: boolean): string {
  if (done) return o.section === 'income' ? 'Đã nhận' : 'Đã trả';
  const parts: string[] = [];
  if (o.section === 'expense' && o.expected < t) parts.push(`Quá hạn ${ddmm(o.expected)}`);
  else if (o.section === 'income' && o.latest < t) parts.push(`Trễ, thường về ${ddmm(o.expected)}`);
  else if (o.expected === t) parts.push('Hôm nay');
  else if (o.section === 'income' && o.latest !== o.expected) parts.push(`${ddmm(o.expected)}–${ddmm(o.latest)}`);
  else parts.push(ddmm(o.expected));
  if (o.section === 'expense') parts.push(o.autopay ? `Tự trừ${o.account ? ' ' + o.account : ''}` : PRIORITY_SUB[o.priority]);
  if (o.count > 1) parts.push(`lần ${o.index + 1}/${o.count}`);
  if (o.moved) parts.push('đã dời');
  if (guess) parts.push('ngày ví dụ');
  return parts.join(' · ');
}

export function TodayTab(p: Props) {
  const { s, t } = p;
  const m = t.slice(0, 7);
  const items = effectiveItems(s, m);
  const [entrySheet, setEntrySheet] = useState<EntrySheetState | null>(null);
  const [openEnt, setOpenEnt] = useState<string | null>(null);

  const header = (
    <div class="navbar">
      <span class="eyebrow">{longDate(t)}</span>
      <button class="icon-btn plain" aria-label="Cài đặt" onClick={p.onSettings} style={{ marginRight: '-10px' }}>
        <IconGear />
      </button>
    </div>
  );

  if (!items.length) {
    return (
      <main class="screen" aria-labelledby="today-h">
        {header}
        <div class="empty">
          <h2 id="today-h">Lập kế hoạch tháng {Number(m.slice(5))}</h2>
          <p>Dán ghi chú thu chi của bạn hoặc gõ từng dòng để bắt đầu theo dõi chi tiêu.</p>
          <button class="btn" onClick={p.onGoPlan}>
            Mở Kế hoạch
          </button>
        </div>
      </main>
    );
  }

  const v = todayView(s, t);
  // Đã tiêu hôm nay = chi nhanh ghi hôm nay + khoản chi cố định đánh dấu đã trả hôm nay.
  const itemIn = planLookup(s.months);
  const spentOn = (day: ISODate) =>
    s.ledger.reduce((a, e) => (e.kind === 'expense' && e.date === day ? a + e.amount : a), 0) +
    Object.entries(s.status).reduce((a, [occId, st]) => {
      if (st?.state !== 'done' || st.at !== day || typeof st.amount !== 'number' || !Number.isFinite(st.amount)) return a;
      const parts = occId.split(':'); // `${tháng}:${khoản}:${chỉ số}`
      const sec = parts.length >= 3 ? itemIn(parts[0], parts.slice(1, -1).join(':'))?.section : undefined;
      return sec === 'expense' ? a + st.amount : a;
    }, 0);
  const spentToday = spentOn(t);
  const spentYesterday = spentOn(addDays(t, -1));
  const monthOut = paidOf(s, m, 'expense');
  const monthIn = paidOf(s, m, 'income');
  // Chênh lệch so với hôm qua: tăng chi = cần để ý (màu đất nung), giảm = tốt (xanh).
  const delta = spentToday - spentYesterday;
  const deltaText =
    delta === 0 ? 'Bằng hôm qua' : `${delta > 0 ? '+' : '−'}${Math.round((Math.abs(delta) / spentYesterday) * 100)}%`;
  const guessCount = items.filter((i) => i.dateIsGuess).length;

  const until = addDays(t, 7);
  const upcoming = v.occ
    .filter((o) => {
      const st = s.status[o.id];
      if (st?.state === 'done') return st.at === t;
      return effectiveDate(o, t, 'normal').date <= until;
    })
    .sort((a, b) => a.expected.localeCompare(b.expected));

  const backupAge = s.settings.lastBackupAt ? diffDays(t, s.settings.lastBackupAt.slice(0, 10)) : null;
  const tracked = items.filter((i) => i.section === 'income' && (i.tracksEntries || (i.entryCount ?? 0) > 0));
  const sessionItems = items.filter((i) => i.bySession && i.section === 'expense');
  const eduOut = sessionItems.filter((i) => i.section === 'expense').reduce((a, i) => a + earnedOf(i), 0);

  return (
    <main class="screen" aria-labelledby="today-h">
      {header}

      <div class="dk-cols today-cols">
        <div class="dk-col dk-side">
      <section class="hero glass-panel" aria-labelledby="today-h">
        <div class="glass-head">
          <h1 id="today-h" class="glass-title">
            Đã tiêu hôm nay
          </h1>
          <span class="glass-unit">VND</span>
        </div>
        <p class="hero-num glass-number">
          <CountUp v={spentToday} />
          <span class="unit">k</span>
        </p>
        {spentYesterday > 0 && (
          <div class="glass-change">
            <span class={'glass-delta' + (delta > 0 ? ' up' : '')}>{deltaText}</span>
            <span>so với hôm qua ({fmtK(spentYesterday)})</span>
          </div>
        )}
        <div class="glass-streams" aria-label="Tháng này">
          <button type="button" onClick={p.onReconcile} aria-label={`Số dư hiện tại ${speakVnd(s.balance)}. Đối soát`}>
            <span>Số dư</span>
            <strong class={s.balance < 0 ? 'red' : ''}>{fmtK(s.balance)}</strong>
          </button>
          <div>
            <span>Chi tháng này</span>
            <strong class="red">{fmtK(monthOut)}</strong>
          </div>
          <div>
            <span>Thu tháng này</span>
            <strong class="green">{fmtK(monthIn)}</strong>
          </div>
        </div>
        <div class="hero-actions">
          <button class="btn gray" onClick={p.onQuick}>
            <IconPlus /> Chi nhanh
          </button>
          <button class="btn gray" onClick={p.onInflow} style={{ color: 'var(--green-ink)' }}>
            <IconPlus /> Tiền về
          </button>
        </div>
      </section>

      <div class="strips">
        {!s.balanceSetAt && (
          <div class="strip blue" role="status">
            <span class="ic">
              <IconCard />
            </span>
            <div class="body">
              Nhập số dư thật trong ví để số dư trong app luôn khớp.
              <br />
              <button class="act" onClick={p.onReconcile}>
                Nhập số dư →
              </button>
            </div>
          </div>
        )}
        {guessCount > 0 && (
          <div class="strip orange">
            <span class="ic">
              <IconCalendarDot />
            </span>
            <div class="body">
              Đang dùng ngày ví dụ.
              <br />
              <button class="act" onClick={p.onGoPlan}>
                Cập nhật ngày thật ({guessCount} khoản) →
              </button>
            </div>
          </div>
        )}
        {(backupAge === null || backupAge >= 7) && (
          <div class="strip">
            <span class="ic l2">
              <IconClock />
            </span>
            <div class="body">
              {backupAge === null ? 'Chưa sao lưu lần nào.' : `Sao lưu lần cuối ${backupAge} ngày trước.`}
              <br />
              <button class="act" onClick={p.onBackup}>
                Sao lưu ngay →
              </button>
            </div>
          </div>
        )}
      </div>

        </div>
        <div class="dk-col">
      <section class="group" aria-labelledby="due-h">
        <h2 class="group-h" id="due-h">
          <span>Sắp tới (7 ngày)</span>
        </h2>
        <div class="card" style={{ ['--inset' as string]: '54px' }}>
          {upcoming.length === 0 && <div class="row l2">Không có khoản nào trong 7 ngày tới.</div>}
          {upcoming.map((o) => {
            const done = s.status[o.id]?.state === 'done';
            const inflow = o.section === 'income';
            const amount = done ? (s.status[o.id]?.amount ?? o.amount) : o.amount;
            const guess = items.find((i) => i.id === o.itemId)?.dateIsGuess ?? false;
            return (
              <button
                key={o.id}
                class={'row' + (done ? ' done' : '')}
                aria-pressed={done}
                aria-label={`${o.label}, ${inflow ? 'tiền vào' : 'tiền ra'} ${speakVnd(amount)}, ${subText(o, done, t, guess)}`}
                onClick={() => (done && inflow && s.splits[o.id] ? p.onOpenSplit(o.id) : p.onToggle(o))}
              >
                <Check on={done} />
                <span class="grow">
                  <span class="t">{o.label}</span>
                  <span class="s">{subText(o, done, t, guess)}</span>
                </span>
                <Money v={amount} sign={inflow} class={'amt' + (inflow ? ' green' : '')} />
              </button>
            );
          })}
        </div>
      </section>


      {tracked.length > 0 && (
        <section class="group" aria-labelledby="ent-h">
          <h2 class="group-h" id="ent-h">
            <span>Buổi trong tháng</span>
          </h2>
          <div class="card">
            {tracked.map((it) => {
              // Buổi nhận cuối tháng cộng dồn ở đây; tích "đã nhận" ở mục Thu thì về 0. Buổi nhận luôn đã vào số dư.
              const shown = todayEntryAmount(s, it, m);
              const isOpen = openEnt === it.id;
              return (
                <div key={it.id}>
                  <div class="row-wrap">
                    <button
                      type="button"
                      class="row"
                      aria-expanded={isOpen}
                      aria-controls={`today-ent-${it.id}`}
                      aria-label={`${it.label}, ${pendingSummary(s, it, m)}. ${isOpen ? 'Đóng' : 'Sửa, xoá, nhận'} các buổi chưa nhận`}
                      onClick={() => setOpenEnt(isOpen ? null : it.id)}
                    >
                      <span class="grow">
                        <span class="t">{it.label}</span>
                        <span class="s num">{pendingSummary(s, it, m)}</span>
                      </span>
                      <Money v={shown.v} sign={shown.received} class={'amt' + (shown.received ? ' green' : '')} />
                    </button>
                    <button
                      type="button"
                      class="ent-plus"
                      aria-label={`Thêm buổi ${it.label}`}
                      onClick={() => setEntrySheet({ mode: 'add', item: it, month: m, amount: defaultEntryAmount(), received: lastReceivedChoice() })}
                    >
                      <IconPlus /> buổi
                    </button>
                  </div>
                  {isOpen && <PendingPanel s={s} it={it} month={m} t={t} id={`today-ent-${it.id}`} onSheet={setEntrySheet} />}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {sessionItems.length > 0 && (
        <section class="group" aria-labelledby="edu-h">
          <h2 class="group-h" id="edu-h">
            <span>Đi học tháng này</span>
            <span class="num">{eduOut > 0 && <span>−{fmtK(eduOut)}</span>}</span>
          </h2>
          <div class="card">
            {sessionItems.map((it) => (
              <div class="row-wrap" key={it.id}>
                <div class="row">
                  <span class="grow">
                    <span class="t">{it.label}</span>
                    <span class="s">{sessionSummary(it, false)}</span>
                  </span>
                  <Money v={earnedOf(it)} class="amt" />
                </div>
                <SessionControls item={it} month={m} t={t} />
              </div>
            ))}
          </div>
        </section>
      )}

        </div>
      </div>
      {entrySheet && <EntrySheet state={entrySheet} t={t} onClose={() => setEntrySheet(null)} />}
    </main>
  );
}
