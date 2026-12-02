import { useState } from 'preact/hooks';
import { classify } from '../core/classify';
import { effectiveDate, type Occurrence } from '../core/cashflow';
import { addDays, dayNum, ddmm, monthNum, type ISODate, type MonthId } from '../core/dates';
import { fmtK, fold } from '../core/money';
import { parseLine } from '../core/parser/line';
import { deficitReport, todayView } from '../app/derive';
import {
  addLine,
  addQuickExpense,
  applyDeficitFix,
  applyMonthClose,
  clearOverride,
  deleteEntry,
  monthGroups,
  monthClose,
  receiveExtra,
  reconcile,
  type AppState,
} from '../app/state';
import { cleanTagName, extractTags, tagIdOf } from '../core/tags';
import { IconChevron, Money, parseMoneyInput, Segmented, Sheet, SheetTop, toInput } from './common';

const opts = (s: AppState) => ({ bareUnit: s.settings.bareUnit, aliases: s.settings.aliases });

// ───────────── Chi nhanh ─────────────

/** Giải thích ảnh hưởng: phần đã giữ sẵn không làm giảm Tiêu được; phần vượt thì có. */
function envelopeNote(label: string, remaining: number, held: number, amount: number): string {
  const head = `Trừ vào hạn mức ${label} (còn ${fmtK(remaining)}).`;
  if (held <= 0) return `${head} Ngân sách này chưa được chia tiền nên Tiêu được hôm nay vẫn giảm${amount ? ' ' + fmtK(amount) : ''}.`;
  if (amount > held) return `${head} Chỉ ${fmtK(held)} đã giữ sẵn, Tiêu được hôm nay giảm ${fmtK(amount - held)}.`;
  return `${head} Tiền đã giữ sẵn (${fmtK(held)}) nên Tiêu được hôm nay không đổi.`;
}

export function QuickSheet({ s, t, date, onClose }: { s: AppState; t: ISODate; date?: ISODate; onClose: () => void }) {
  const d = date ?? t;
  const envs = todayView(s, t).envelopes;
  const [text, setText] = useState('');
  const [budget, setBudget] = useState<string>('');
  const [touched, setTouched] = useState(false);
  const [folder, setFolder] = useState('');
  const [newTag, setNewTag] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const p = text.trim() ? parseLine(extractTags(text).clean, opts(s)) : null;

  // Gợi ý ngân sách theo nhãn (vd "đi chơi bida 60" → Đi chơi), người dùng chọn tay thì thôi gợi ý.
  let suggested = '';
  if (p?.ok) {
    const cut = classify(p.label, 'allocation').cutKey;
    const f = fold(p.label);
    suggested = envs.find((e) => (cut && e.cutKey === cut) || f.includes(fold(e.label).split(' ')[0]))?.itemId ?? '';
  }
  const chosen = touched ? budget : suggested;
  const env = envs.find((e) => e.itemId === chosen);
  const folders = monthGroups(s, d.slice(0, 7)).filter((g) => g.section === 'expense');
  const folderSel = folder || (folders.find((g) => g.id === 'chi-them') ?? folders[0])?.id || '';
  const addUnique = (list: string[], name: string): string[] => (name && !list.some((n) => tagIdOf(n) === tagIdOf(name)) ? [...list, name] : list);
  const addNewTag = () => {
    const n = cleanTagName(newTag);
    if (n) setPicked((l) => addUnique(l, n));
    setNewTag('');
  };
  const recent = s.ledger.filter((e) => e.kind === 'expense' && e.monthId === d.slice(0, 7)).slice(-5).reverse();

  const submit = (e: Event) => {
    e.preventDefault();
    const r = addQuickExpense(text, d, chosen || undefined, undefined, addUnique(picked, cleanTagName(newTag)), folderSel || undefined);
    if (!r.ok) return setErr(r.message);
    onClose();
  };

  return (
    <Sheet onClose={onClose} labelledBy="quick-h">
      <SheetTop id="quick-h" title={d === t ? 'Chi nhanh' : `Chi ngày ${ddmm(d)}`} onClose={onClose} />
      <form class="stack" onSubmit={submit} style={{ gap: '14px' }}>
        <div>
          <label class="sr-only" for="quick-in">
            Khoản chi
          </label>
          <input
            id="quick-in"
            class="field"
            placeholder="cafe 45k"
            autocomplete="off"
            enterkeyhint="done"
            data-autofocus
            value={text}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setErr(null);
            }}
          />
          <p class={'preview' + (err || (p && !p.ok) ? ' err' : ' gold')} aria-live="polite">
            {err ?? (p ? (p.ok ? `${p.label} · ${p.isProduct ? `${fmtK(p.unitAmount)} × ${p.quantity} = ` : ''}${fmtK(p.amount)}` : p.message) : '')}
          </p>
        </div>
        {(s.tags.length > 0 || picked.length > 0) && (
          <div class="chips" role="group" aria-label="Nhãn">
            {[...s.tags.map((tg) => tg.name), ...picked.filter((n) => !s.tags.some((tg) => tagIdOf(tg.name) === tagIdOf(n)))].map((name) => {
              const on = picked.some((n) => tagIdOf(n) === tagIdOf(name));
              return (
                <button
                  type="button"
                  class="chip"
                  key={tagIdOf(name)}
                  aria-pressed={on}
                  onClick={() => setPicked((l) => (on ? l.filter((n) => tagIdOf(n) !== tagIdOf(name)) : addUnique(l, name)))}
                >
                  {name}
                </button>
              );
            })}
          </div>
        )}
        <div>
          <h2 class="group-h" style={{ padding: '0 4px' }}>
            Trừ vào
          </h2>
          <div class="chips" role="group" aria-label="Trừ vào">
            <button
              type="button"
              class="chip"
              aria-pressed={chosen === ''}
              onClick={() => {
                setTouched(true);
                setBudget('');
              }}
            >
              Chi đột xuất
            </button>
            {envs.map((e) => (
              <button
                type="button"
                key={e.itemId}
                class="chip"
                aria-pressed={chosen === e.itemId}
                onClick={() => {
                  setTouched(true);
                  setBudget(e.itemId);
                }}
              >
                {e.label} · <span class="num">{fmtK(e.remaining)}</span>
              </button>
            ))}
          </div>
          <p class="group-f" style={{ padding: '0 4px' }}>
            {env ? envelopeNote(env.label, env.remaining, env.held, p?.ok ? p.amount : 0) : `Ngoài kế hoạch: trừ thẳng số dư, Tiêu được hôm nay giảm ${p?.ok ? fmtK(p.amount) : 'ngay'}.`}
          </p>
        </div>
        {folders.length > 0 && (
          <div>
            <h2 class="group-h" style={{ padding: '0 4px' }}>
              Tính vào mục chi
            </h2>
            <div class="chips" role="group" aria-label="Tính vào mục chi">
              {folders.map((g) => (
                <button type="button" class="chip" key={g.id} aria-pressed={folderSel === g.id} onClick={() => setFolder(g.id)}>
                  {g.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <div class="nhan-add">
          <input
            class="field"
            placeholder="Nhãn mới, vd ăn uống"
            value={newTag}
            autocomplete="off"
            aria-label="Tạo nhãn mới"
            onInput={(e) => setNewTag(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addNewTag();
              }
            }}
          />
          <button type="button" class="btn gray" style={{ width: 'auto', padding: '0 16px' }} onClick={addNewTag} disabled={!newTag.trim()}>
            Gắn nhãn
          </button>
        </div>
        <button class="btn" disabled={!p?.ok}>
          Ghi khoản chi
        </button>
      </form>
      {recent.length > 0 && (
        <section class="group">
          <h2 class="group-h">Đã ghi tháng {monthNum(d.slice(0, 7))} · chạm để xoá</h2>
          <div class="card">
            {recent.map((e) =>
              e.kind === 'expense' ? (
                <button key={e.id} class="row" onClick={() => deleteEntry(e.id)} aria-label={`Xoá ${e.label} ${fmtK(e.amount)}`}>
                  <span class="grow">
                    <span class="t">{e.label}</span>
                    <span class="s">
                      {ddmm(e.date)} · {envs.find((x) => x.itemId === e.budgetItemId)?.label ?? 'Đột xuất'}
                    </span>
                  </span>
                  <Money v={-e.amount} class="amt" />
                </button>
              ) : null,
            )}
          </div>
        </section>
      )}
    </Sheet>
  );
}

// ───────────── Tiền về ─────────────

export function InflowSheet({
  s,
  t,
  onClose,
  onReceive,
  onExtra,
}: {
  s: AppState;
  t: ISODate;
  onClose: () => void;
  onReceive: (o: Occurrence) => void;
  onExtra: (occId: string) => void;
}) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = t.slice(0, 7);
  const pending = todayView(s, t)
    .occ.filter((o) => o.section === 'income' && !s.status[o.id] && (o.monthId === m || effectiveDate(o, t, 'normal').date <= addDays(t, 7)))
    .sort((a, b) => a.expected.localeCompare(b.expected));
  const p = text.trim() ? parseLine(text, opts(s)) : null;

  return (
    <Sheet onClose={onClose} labelledBy="in-h">
      <SheetTop id="in-h" title="Tiền về" onClose={onClose} />
      <section class="group">
        <h2 class="group-h">Theo kế hoạch</h2>
        <div class="card">
          {pending.length === 0 && <div class="row l2">Không còn khoản thu nào chờ.</div>}
          {pending.map((o) => (
            <button key={o.id} class="row" onClick={() => onReceive(o)}>
              <span class="grow">
                <span class="t">{o.label}</span>
                <span class="s">{o.latest < t ? `Trễ · thường về ${ddmm(o.expected)}` : o.latest !== o.expected ? `${ddmm(o.expected)}–${ddmm(o.latest)}` : ddmm(o.expected)}</span>
              </span>
              <Money v={o.amount} sign class="amt green" />
              <span class="chev">
                <IconChevron size={16} />
              </span>
            </button>
          ))}
        </div>
      </section>
      <form
        class="group"
        onSubmit={(e) => {
          e.preventDefault();
          if (!p?.ok) return setErr(p ? p.message : 'Thêm số tiền, vd: thưởng 500');
          if (p.amount <= 0) return setErr('Số tiền phải lớn hơn 0');
          onExtra(receiveExtra(p.label, p.amount, t));
        }}
      >
        <h2 class="group-h">
          <label for="extra-in">Khoản khác (ngoài kế hoạch)</label>
        </h2>
        <input
          id="extra-in"
          class="field"
          placeholder="thưởng 500"
          autocomplete="off"
          value={text}
          onInput={(e) => {
            setText(e.currentTarget.value);
            setErr(null);
          }}
        />
        <p class={'preview' + (err || (p && !p.ok) ? ' err' : ' gold')}>{err ?? (p ? (p.ok ? `${p.label} · +${fmtK(p.amount)}` : p.message) : '')}</p>
        <button class="btn green" disabled={!p?.ok}>
          Nhận và chia tiền
        </button>
      </form>
    </Sheet>
  );
}

// ───────────── Đối soát số dư ─────────────

export function ReconcileSheet({ s, t, onClose }: { s: AppState; t: ISODate; onClose: () => void }) {
  const first = !s.balanceSetAt;
  const [v, setV] = useState(first ? '' : toInput(s.balance));
  const n = parseMoneyInput(v);
  const delta = n === null ? null : n - s.balance;
  const adjusts = s.ledger.filter((e) => e.kind === 'adjust').slice(-3).reverse();
  return (
    <Sheet onClose={onClose} labelledBy="rec-h">
      <SheetTop id="rec-h" title={first ? 'Số dư hiện có' : 'Đối soát số dư'} onClose={onClose} />
      <p>{first ? 'Nhập tổng tiền bạn đang có để chi tiêu (tài khoản + ví). Số trần tính bằng nghìn đồng.' : `App đang tính số dư là ${fmtK(s.balance)}. Nhập số dư thật trong ngân hàng/ví để khớp 100%.`}</p>
      <form
        class="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (n === null) return;
          reconcile(n, t);
          onClose();
        }}
      >
        <label class="sr-only" for="rec-in">
          Số dư thật
        </label>
        <input id="rec-in" class="field num" inputMode="decimal" placeholder="vd: 2900 hoặc 2tr9" value={v} data-autofocus onInput={(e) => setV(e.currentTarget.value)} />
        <p class={'preview' + (v && n === null ? ' err' : '')}>
          {v && n === null
            ? 'Không hiểu số tiền, vd: 2900'
            : n === null
              ? ''
              : first
                ? `Số dư mở đầu ${fmtK(n)}`
                : delta === 0
                  ? 'Đã khớp, không cần điều chỉnh.'
                  : `Chênh ${fmtK(delta!, { sign: true })} → ghi 1 bút toán điều chỉnh`}
        </p>
        <button class="btn" disabled={n === null || (!first && delta === 0)}>
          {first ? 'Lưu số dư' : 'Đối soát'}
        </button>
      </form>
      {adjusts.length > 0 && (
        <section class="group">
          <h2 class="group-h">Điều chỉnh gần đây</h2>
          <div class="card">
            {adjusts.map((e) =>
              e.kind === 'adjust' ? (
                <div class="row" key={e.id}>
                  <span class="grow">
                    <span class="t">{ddmm(e.date)}</span>
                    <span class="s num">
                      {fmtK(e.computed)} → {fmtK(e.actual)}
                    </span>
                  </span>
                  <Money v={e.delta} sign class={'amt ' + (e.delta > 0 ? 'green' : '')} />
                </div>
              ) : null,
            )}
          </div>
        </section>
      )}
    </Sheet>
  );
}

// ───────────── Gỡ hụt ─────────────

export function DeficitSheet({ s, t, onClose }: { s: AppState; t: ISODate; onClose: () => void }) {
  const r = deficitReport(s, t);
  const moved = Object.entries(s.overrides);
  const floor = s.settings.floor;
  return (
    <Sheet onClose={onClose} labelledBy="def-h">
      <SheetTop id="def-h" title="Cách gỡ hụt" onClose={onClose} />
      {r.shortfall ? (
        <p>
          Từ {ddmm(r.shortfall.date)} đến {ddmm(r.shortfall.end)} số dư dự kiến xuống <b class="red num">{fmtK(r.shortfall.lowest)}</b>, thiếu{' '}
          <b class="num">{fmtK(r.shortfall.shortBy)}</b> so với mức giữ lại {fmtK(floor)}.
          {r.shortfall.riskyIncome ? ` Nguyên nhân: tiền ${r.shortfall.riskyIncome.label.toLowerCase()} có thể về muộn tới ${ddmm(r.shortfall.riskyIncome.latest)}.` : ''}
        </p>
      ) : (
        <p>Không có ngày nào dưới mức giữ lại trong 45 ngày tới.</p>
      )}
      {r.fixes.length > 0 && (
        <section class="group">
          <h2 class="group-h">Gợi ý (tối đa 2)</h2>
          <div class="card">
            {r.fixes.map((f, i) => (
              <div class="row" key={i} style={{ alignItems: 'flex-start' }}>
                <span class="grow">
                  <span class="t">{f.kind === 'cut' ? `Bớt ${fmtK(f.amount)} từ ${f.label}` : `Dời ${f.label} sang ${ddmm(f.to)}`}</span>
                  <span class="s">
                    {f.kind === 'postpone' ? `Từ ${ddmm(f.from)}, sau khi có tiền về. ` : 'Theo thứ tự cắt trong Cài đặt. '}
                    Số dư thấp nhất thành <span class={'num ' + (f.resolves ? 'green' : 'red')}>{fmtK(f.newLowest)}</span>
                    {f.resolves ? ' · gỡ được' : ' · chưa đủ'}
                  </span>
                </span>
                <button class="pill" onClick={() => applyDeficitFix(f, t)}>
                  Áp dụng
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {r.shortfall && r.fixes.length === 0 && (
        <p>Không có khoản linh hoạt nào đang giữ tiền và không có khoản không bắt buộc để dời. Cân nhắc giữ lại tiền từ tháng trước hoặc chuyển bớt tiền từ chứng khoán về.</p>
      )}
      {moved.length > 0 && (
        <section class="group">
          <h2 class="group-h">Đã dời</h2>
          <div class="card">
            {moved.map(([id, d]) => (
              <button class="row" key={id} onClick={() => clearOverride(id)}>
                <span class="grow">
                  <span class="t">{todayView(s, t).occ.find((o) => o.id === id)?.label ?? id}</span>
                  <span class="s">Sang {ddmm(d)} · chạm để trả lại ngày cũ</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <button class="btn" onClick={onClose}>
        Xong
      </button>
    </Sheet>
  );
}

// ───────────── Chốt tháng ─────────────

export function CloseMonthSheet({ s, t, month, onClose, onAnalyze }: { s: AppState; t: ISODate; month: MonthId; onClose: () => void; onAnalyze: (m: MonthId) => void }) {
  const c = monthClose(month, t);
  const closed = s.closedMonths[month];
  const row = (k: string, v: number, cls = '') => (
    <div class="row">
      <span class="grow">{k}</span>
      <Money v={v} class={'amt ' + cls} />
    </div>
  );
  return (
    <Sheet onClose={onClose} labelledBy="close-h">
      <SheetTop id="close-h" title={`Chốt tháng ${monthNum(month)}`} onClose={onClose} />
      <section class="group">
        <h2 class="group-h">
          <span>Thực tế</span>
          <span>Kế hoạch</span>
        </h2>
        <div class="card">
          <div class="row">
            <span class="grow">Thu</span>
            <span class="amt green num">{fmtK(c.actualIncome)}</span>
            <span class="l2 num" style={{ width: '5.5rem', textAlign: 'right' }}>
              {fmtK(c.plannedIncome)}
            </span>
          </div>
          <div class="row">
            <span class="grow">Chi cố định</span>
            <span class="amt num">{fmtK(c.actualFixed)}</span>
            <span class="l2 num" style={{ width: '5.5rem', textAlign: 'right' }}>
              {fmtK(c.plannedExpense)}
            </span>
          </div>
          {row('Chi trong ngân sách linh hoạt', c.quickInBudget)}
          {row('Chi đột xuất', c.quickUnplanned)}
          {row('Đã chuyển chứng khoán', c.transferred.stocks)}
          {c.adjustments !== 0 && row('Điều chỉnh đối soát', c.adjustments)}
          <div class="day-total">
            <span>Dư thực tế</span>
            <span class={'v ' + (c.actualNet < 0 ? 'red' : 'gold')}>
              <Money v={c.actualNet} />
            </span>
          </div>
        </div>
        {(c.pending.income > 0 || c.pending.expense > 0) && (
          <p class="group-f">
            Còn {c.pending.income} khoản thu và {c.pending.expense} khoản chi chưa đánh dấu.
          </p>
        )}
      </section>
      <section class="group">
        <h2 class="group-h">Phân tích với Claude</h2>
        <button class="btn gray" onClick={() => onAnalyze(month)}>
          {s.analyses.some((a) => a.monthId === month) ? 'Xem / cập nhật phân tích tháng này' : 'Phân tích chi tiêu tháng này'}
        </button>
      </section>
      {closed ? (
        <p>
          Đã chốt ngày {ddmm(closed.at)}:{' '}
          {closed.choice === 'split' ? `chuyển ${fmtK(closed.stocks)} vào chứng khoán.` : 'giữ phần dư làm số dư đầu tháng mới.'}
        </p>
      ) : c.leftover > 0 ? (
        <>
          <p>
            Có thể phân bổ <b class="num">{fmtK(c.leftover)}</b> mà không làm hụt khoản sắp tới.
          </p>
          <button class="btn" onClick={() => (applyMonthClose(month, t, 'split'), onClose())}>
            Chuyển {fmtK(c.leftover)} sang Chứng khoán
          </button>
          <button class="btn gray" onClick={() => (applyMonthClose(month, t, 'carry'), onClose())}>
            Cộng dồn vào số dư tháng sau
          </button>
        </>
      ) : (
        <>
          <p>Chưa có phần dư để phân bổ (hoặc cần giữ cho các khoản sắp tới).</p>
          <button class="btn gray" onClick={() => (applyMonthClose(month, t, 'carry'), onClose())}>
            Chốt tháng
          </button>
        </>
      )}
    </Sheet>
  );
}

// ───────────── Thêm khoản theo ngày (từ Lịch) ─────────────

type AddKind = 'expense' | 'income' | 'quick';

export function AddDaySheet({ s, t, date, onClose }: { s: AppState; t: ISODate; date: ISODate; onClose: () => void }) {
  const [kind, setKind] = useState<AddKind>(date <= t ? 'quick' : 'expense');
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const p = text.trim() ? parseLine(text, opts(s)) : null;
  const options: [AddKind, string][] = [
    ['expense', 'Chi hằng tháng'],
    ['income', 'Thu hằng tháng'],
  ];
  if (date <= t) options.push(['quick', 'Chi phát sinh']);
  return (
    <Sheet onClose={onClose} labelledBy="addday-h">
      <SheetTop id="addday-h" title={`Thêm khoản ngày ${ddmm(date)}`} onClose={onClose} />
      <Segmented label="Loại khoản" value={kind} onChange={setKind} options={options} />
      <form
        class="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const r = kind === 'quick' ? addQuickExpense(text, date) : addLine(date.slice(0, 7), kind, text, dayNum(date));
          if (!r.ok) return setErr(r.message);
          onClose();
        }}
      >
        <label class="sr-only" for="addday-in">
          Nội dung
        </label>
        <input
          id="addday-in"
          class="field"
          placeholder={kind === 'income' ? 'dạy thêm 3: 150x4' : 'gửi xe 100'}
          autocomplete="off"
          data-autofocus
          value={text}
          onInput={(e) => {
            setText(e.currentTarget.value);
            setErr(null);
          }}
        />
        <p class={'preview' + (err || (p && !p.ok) ? ' err' : ' gold')}>{err ?? (p ? (p.ok ? `${p.label} · ${fmtK(p.amount)}` : p.message) : '')}</p>
        <p class="group-f" style={{ padding: '0 4px' }}>
          {kind === 'quick' ? 'Ghi một khoản chi đã xảy ra, trừ thẳng số dư.' : `Thêm vào kế hoạch, lặp lại ngày ${dayNum(date)} mỗi tháng.`}
        </p>
        <button class="btn" disabled={!p?.ok}>
          Thêm
        </button>
      </form>
    </Sheet>
  );
}

