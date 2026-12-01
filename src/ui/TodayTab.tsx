import { useState } from 'preact/hooks';
import { effectiveDate, type Occurrence } from '../core/cashflow';
import { addDays, dayNum, ddmm, diffDays, longDate, type ISODate } from '../core/dates';
import { fmtK, speakVnd, toK } from '../core/money';
import { effectiveItems, todayView } from '../app/derive';
import type { AppState } from '../app/state';
import { SessionControls, sessionSummary } from './SessionControls';
import { defaultEntryAmount, EntrySheet, entrySummary, lastReceivedChoice, type EntrySheetState } from './IncomeRow';
import { Check, IconCard, IconCalendarDot, IconClock, IconGear, IconPlus, IconWarn, Money } from './common';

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
  const floor = s.settings.floor;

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
          <p>Dán ghi chú thu chi của bạn hoặc gõ từng dòng. Sau đó app tính số tiền tiêu được mỗi ngày.</p>
          <button class="btn" onClick={p.onGoPlan}>
            Mở Kế hoạch
          </button>
        </div>
      </main>
    );
  }

  const v = todayView(s, t);
  const { safe, reserved } = v.sts;
  const short = v.shortfalls[0];
  const late = v.late[0];
  const guessCount = items.filter((i) => i.dateIsGuess).length;
  const state: 'ok' | 'warn' | 'bad' = safe < 0 ? 'bad' : short ? 'warn' : 'ok';
  const statusText = safe < 0 ? 'Đang thiếu' : short ? 'Cần tiết chế' : 'An toàn';

  const until = addDays(t, 7);
  const upcoming = v.occ
    .filter((o) => {
      const st = s.status[o.id];
      if (st) return st.at === t;
      return effectiveDate(o, t, 'normal').date <= until;
    })
    .sort((a, b) => a.expected.localeCompare(b.expected));

  const backupAge = s.settings.lastBackupAt ? diffDays(t, s.settings.lastBackupAt.slice(0, 10)) : null;
  const tracked = items.filter((i) => i.section === 'income' && (i.tracksEntries || (i.entryCount ?? 0) > 0));
  const sessionItems = items.filter((i) => i.bySession && i.section === 'expense');
  const eduOut = sessionItems.filter((i) => i.section === 'expense').reduce((a, i) => a + i.unitAmount * (i.sessionsDone ?? 0), 0);

  return (
    <main class="screen" aria-labelledby="today-h">
      {header}

      <section class="hero" aria-labelledby="today-h">
        <div class="hero-label">
          <span class={'dot' + (state === 'bad' ? ' bad' : state === 'warn' ? ' warn' : '')} aria-hidden="true" />
          <h1 id="today-h" style={{ margin: 0, font: 'inherit' }}>
            Tiêu được hôm nay
          </h1>
          <span class="sr-only">, {statusText}</span>
        </div>
        <p class={'hero-num' + (safe < 0 ? ' neg' : '')} aria-label={speakVnd(safe)}>
          {(safe < 0 ? '−' : '') + toK(safe)}
          <span class="unit">k</span>
        </p>
        <div class="hero-meta">
          {safe < 0 ? <span class="red">Thiếu {fmtK(-safe)} cho khoản đến hạn.</span> : <span>Đã trừ {fmtK(reserved)} cho khoản đến hạn.</span>}
        </div>
        <div class="hero-meta">
          <button onClick={p.onReconcile} aria-label={`Số dư hiện tại ${speakVnd(s.balance)}. Đối soát`}>
            Số dư: <span class="num">{fmtK(s.balance)}</span>
          </button>
          <span aria-hidden="true">·</span>
          <span>
            Mức giữ lại: <span class="num">{fmtK(floor)}</span>
          </span>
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
              Nhập số dư thật để tính tiền tiêu được.
              <br />
              <button class="act" onClick={p.onReconcile}>
                Nhập số dư →
              </button>
            </div>
          </div>
        )}
        {(late || short) && (
          <div class="strip red" role="status">
            <span class="ic">
              <IconWarn />
            </span>
            <div class="body">
              {late && (
                <>
                  Chưa thấy tiền {late.label.toLowerCase()} (thường về {dayNum(late.expected)}–{dayNum(late.latest)}).{' '}
                </>
              )}
              {short && (
                <>
                  Ngày {ddmm(short.date)} dự kiến còn <span class="num">{fmtK(short.lowest)}</span> (dưới mức {fmtK(floor)}).
                </>
              )}
              {short && (
                <>
                  <br />
                  <button class="act" onClick={p.onDeficit}>
                    Xem cách gỡ →
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        {v.autopay && (
          <div class="strip" role="status">
            <span class="ic" style={{ color: 'var(--tint)' }}>
              <IconCard />
            </span>
            <div class="body">
              Thẻ sẽ tự trừ <span class="num">{fmtK(v.autopay.total)}</span> trước {ddmm(addDays(t, 3))}
              {v.autopay.fxBuffer > 0 && <span class="l2"> (gồm {fmtK(v.autopay.fxBuffer)} đệm tỷ giá)</span>}:{' '}
              {v.autopay.lines.map((l) => l.occ.label).join(', ')}.
              {v.autopay.shortBy > 0 && <span class="red"> Còn thiếu {fmtK(v.autopay.shortBy)}.</span>}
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

      <section class="group" aria-labelledby="due-h">
        <h2 class="group-h" id="due-h">
          <span>Sắp tới (7 ngày)</span>
        </h2>
        <div class="card" style={{ ['--inset' as string]: '54px' }}>
          {upcoming.length === 0 && <div class="row l2">Không có khoản nào trong 7 ngày tới.</div>}
          {upcoming.map((o) => {
            const done = !!s.status[o.id];
            const inflow = o.section === 'income';
            const amount = s.status[o.id]?.amount ?? o.amount;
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
            {tracked.map((it) => (
              <div class="row-wrap" key={it.id}>
                <div class="row">
                  <span class="grow">
                    <span class="t">{it.label}</span>
                    <span class="s num">{it.entryCount ? entrySummary(it) : 'Chưa có buổi nào'}</span>
                  </span>
                  <Money v={it.amount} class="amt" />
                </div>
                <button
                  type="button"
                  class="ent-plus"
                  aria-label={`Thêm buổi ${it.label}`}
                  onClick={() => setEntrySheet({ mode: 'add', item: it, month: m, amount: defaultEntryAmount(s, it, m), received: lastReceivedChoice() })}
                >
                  <IconPlus /> buổi
                </button>
              </div>
            ))}
          </div>
          <p class="group-f">Mỗi buổi tích "đã nhận" thì tiền cộng vào số dư. Tổng khoản thu tự theo các buổi.</p>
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
                  <Money v={it.unitAmount * (it.sessionsDone ?? 0)} class="amt" />
                </div>
                <SessionControls item={it} month={m} t={t} />
              </div>
            ))}
          </div>
          <p class="group-f">Mỗi buổi bạn bấm +1, tiền chi của khoản tự tăng. Thận trọng chỉ tính các buổi đã học.</p>
        </section>
      )}

      {entrySheet && <EntrySheet state={entrySheet} t={t} onClose={() => setEntrySheet(null)} />}
    </main>
  );
}
