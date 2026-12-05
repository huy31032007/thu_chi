import { useState } from 'preact/hooks';
import { budgetLines, effectiveBudgets, fmtPct, incomeRatio, outsideBudget, parseLimit, spendByTag, type BudgetLine, type SpendTxn } from '../core/budget';
import { addMonths, ddmm, monthNum, monthTitle, type ISODate, type MonthId } from '../core/dates';
import { fmtK, speakVnd } from '../core/money';
import { cleanTagName, tagIdOf } from '../core/tags';
import { monthExpenseTxns, paidOf } from '../app/derive';
import { addTag, deleteBudget, setBudget, type AppState } from '../app/state';
import { CountUp, IconChevron, IconPencil, IconPlus, Sheet, SheetTop } from './common';

/** Màu riêng cho mỗi nhãn (suy từ id, ổn định giữa các máy). */
const TAG_HUES = [12, 32, 145, 168, 200, 222, 262, 292, 330, 48];
export function tagColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `hsl(${TAG_HUES[h % TAG_HUES.length]} 62% 48%)`;
}

const QUICK = [
  ['200k', 200_000],
  ['500k', 500_000],
  ['1tr', 1_000_000],
  ['2tr', 2_000_000],
] as const;

type SheetState = { mode: 'new'; tagId?: string } | { mode: 'edit'; line: BudgetLine } | null;

/** Đơn vị nghìn để ô nhập dễ sửa: 1.500.000 → "1500". */
const toInputK = (v: number) => (v % 1000 === 0 ? String(v / 1000) : `${v}đ`);

export function BudgetTab({ s, t, month, onMonth }: { s: AppState; t: ISODate; month: MonthId; onMonth: (m: MonthId) => void }) {
  const [sheet, setSheet] = useState<SheetState>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const nameOf = (id: string) => (id ? (s.tags.find((x) => x.id === id)?.name ?? id.replace(/^tag:/, '')) : 'Không nhãn');

  const totalIncome = paidOf(s, month, 'income');
  const totalExpense = paidOf(s, month, 'expense');
  const ratio = incomeRatio(totalIncome, totalExpense);
  const txns = monthExpenseTxns(s, month);
  const budgets = effectiveBudgets(s.budgets, month, s.tags.map((x) => x.id));
  const lines = budgetLines(budgets, txns, nameOf);
  const outside = outsideBudget(
    budgets.map((b) => b.tagId),
    txns,
  );
  const byTag = spendByTag(txns);
  const budgetOf = new Map(budgets.map((b) => [b.tagId, b.limit]));
  const allocated = budgets.reduce((a, b) => a + b.limit, 0);
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const isCurrent = month === t.slice(0, 7);

  return (
    <main class="screen budget-screen" aria-labelledby="bud-h">
      <div class="navbar">
        <div style={{ display: 'flex', alignItems: 'center', marginLeft: '-12px' }}>
          <button class="icon-btn" aria-label={`Tháng ${monthNum(addMonths(month, -1))}`} onClick={() => onMonth(addMonths(month, -1))}>
            <IconChevron left />
          </button>
          <h1 id="bud-h" style={{ margin: 0, fontSize: '1.0625rem', fontWeight: 600, minWidth: '8.5rem', textAlign: 'center' }}>
            Ngân sách · {monthTitle(month)}
          </h1>
          <button class="icon-btn" aria-label={`Tháng ${monthNum(addMonths(month, 1))}`} onClick={() => onMonth(addMonths(month, 1))}>
            <IconChevron />
          </button>
        </div>
        {!isCurrent && (
          <button class="pill" onClick={() => onMonth(t.slice(0, 7))}>
            Tháng này
          </button>
        )}
      </div>

      <div class="budget-layout">
        {/* Khu vực 1: dòng tiền + tỷ lệ Chi/Thu */}
        <section class="hero glass-panel ratio-card" aria-label="Tổng quan dòng tiền">
          <div class="ratio-metrics">
            <div>
              <span class="k">Tổng thu</span>
              <CountUp v={totalIncome} class="v green" />
            </div>
            <div>
              <span class="k">Tổng chi</span>
              <CountUp v={totalExpense} class="v red" />
            </div>
            <div>
              <span class="k">Còn lại</span>
              <CountUp v={totalIncome - totalExpense} class={'v ' + (totalIncome - totalExpense < 0 ? 'red' : '')} />
            </div>
          </div>
          <div class="ratio-row">
            <span class="ratio-label">{ratio.label}</span>
            <span class={'ratio-pct num lv-' + ratio.level}>{ratio.percent === null ? '>100%' : fmtPct(ratio.percent)}</span>
          </div>
          <div
            class={'bar lv-' + ratio.level}
            role="meter"
            aria-label="Chi trên thu"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={ratio.bar}
            aria-valuetext={ratio.label}
          >
            <span style={{ width: `${ratio.bar}%` }} />
          </div>
          {totalIncome > 0 && allocated > totalIncome && (
            <p class="ratio-warn">Tổng ngân sách dự kiến đang vượt tổng thu nhập hiện tại {fmtK(allocated - totalIncome)}.</p>
          )}
        </section>

        {/* Khu vực 2: ngân sách theo nhãn */}
        <section class="group budget-list" aria-labelledby="bud-list-h">
          <div class="budget-list-head">
            <h2 class="group-h" id="bud-list-h">
              Ngân sách theo nhãn
            </h2>
            <button class="pill" onClick={() => setSheet({ mode: 'new' })}>
              <IconPlus /> Tạo ngân sách
            </button>
          </div>

          {lines.length === 0 && (
            <div class="card budget-empty">
              <p>Chưa có ngân sách nào cho tháng {monthNum(month)}. Đặt hạn mức cho một nhãn (vd Ăn uống 2tr) để theo dõi đã chi bao nhiêu.</p>
            </div>
          )}

          <div class="budget-grid">
            {lines.map((l) => {
              const k = l.budget.tagId;
              const over = l.remaining < 0;
              return (
                <article class={'card budget-card lv-' + l.level} key={k}>
                  <div class="budget-top">
                    <button class="budget-open" aria-expanded={!!open[k]} onClick={() => toggle(k)}>
                      <span class="tag-dot" style={{ background: tagColor(k) }} aria-hidden="true" />
                      <span class="budget-name">{nameOf(k)}</span>
                      {l.budget.inherited && <span class="tag">từ tháng {monthNum(l.budget.month)}</span>}
                    </button>
                    <button class="icon-btn" aria-label={`Sửa hạn mức ${nameOf(k)}`} onClick={() => setSheet({ mode: 'edit', line: l })}>
                      <IconPencil />
                    </button>
                  </div>
                  <button class="budget-body" aria-expanded={!!open[k]} onClick={() => toggle(k)} aria-label={`${nameOf(k)}: đã chi ${speakVnd(l.spent)} trên ${speakVnd(l.budget.limit)}, ${l.percent}%`}>
                    <span class="budget-nums num">
                      <b>{fmtK(l.spent)}</b> / {fmtK(l.budget.limit)}
                    </span>
                    <span class={'budget-pct num lv-' + l.level}>{l.percent}%</span>
                  </button>
                  <div class={'bar lv-' + l.level} aria-hidden="true">
                    <span style={{ width: `${Math.min(100, l.percent)}%` }} />
                  </div>
                  <p class={'budget-foot' + (over ? ' red' : '')}>{over ? `Vượt hạn mức ${fmtK(-l.remaining)}` : `Còn lại ${fmtK(l.remaining)}`}</p>
                  {open[k] && <TxnList txns={l.txns} empty={`Chưa có khoản chi nào gắn nhãn ${nameOf(k)} trong tháng.`} />}
                </article>
              );
            })}
          </div>

          {outside.total > 0 && (
            <article class="card budget-card budget-outside">
              <div class="budget-top">
                <span class="budget-name">Chưa đặt hạn mức</span>
                <span class="num" style={{ marginLeft: 'auto', fontWeight: 700 }}>
                  {fmtK(outside.total)}
                </span>
              </div>
              <p class="budget-foot">Khoản chi thuộc các nhãn chưa có ngân sách tháng {monthNum(month)}. Đặt hạn mức để theo dõi riêng.</p>
              <div class="outside-list">
                {outside.byTag.map((o) => (
                  <div class="outside-row" key={o.tagId || '__none'}>
                    <span class="tag-dot" style={{ background: o.tagId ? tagColor(o.tagId) : 'var(--label-3)' }} aria-hidden="true" />
                    <span class="grow">
                      {nameOf(o.tagId)} <span class="l2">· {o.count} khoản</span>
                    </span>
                    <span class="num">{fmtK(o.amount)}</span>
                    {o.tagId && s.tags.some((x) => x.id === o.tagId) && (
                      <button class="text-btn" onClick={() => setSheet({ mode: 'new', tagId: o.tagId })}>
                        Đặt hạn mức
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <button class="text-btn outside-more" aria-expanded={!!open.__out} onClick={() => toggle('__out')}>
                <span class={'folder-chev' + (open.__out ? ' open' : '')} aria-hidden="true">
                  <IconChevron size={14} />
                </span>
                {open.__out ? 'Ẩn các khoản' : `Xem ${outside.txns.length} khoản`}
              </button>
              {open.__out && <TxnList txns={outside.txns} empty="" />}
            </article>
          )}
        </section>
      </div>

      <section class="group" aria-labelledby="bud-tags-h">
        <h2 class="group-h" id="bud-tags-h">
          Đã chi theo nhãn · tháng {monthNum(month)}
        </h2>
        <div class="card">
          {byTag.length === 0 && <div class="row l2">Chưa có khoản chi nào trong tháng.</div>}
          {byTag.map((o) => {
            const key = 'tag:' + o.tagId;
            const limit = o.tagId ? budgetOf.get(o.tagId) : undefined;
            const share = totalExpense > 0 ? Math.round((o.amount / totalExpense) * 100) : 0;
            return (
              <div key={o.tagId || '__none'}>
                <button class="outside-row" style={{ width: '100%', background: 'none', border: 0, font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }} aria-expanded={!!open[key]} onClick={() => toggle(key)}>
                  <span class="tag-dot" style={{ background: o.tagId ? tagColor(o.tagId) : 'var(--label-3)' }} aria-hidden="true" />
                  <span class="grow">
                    {nameOf(o.tagId)} <span class="l2">· {o.count} khoản · {share}% tổng chi</span>
                  </span>
                  <span class="num">
                    <b>{fmtK(o.amount)}</b>
                    {limit ? <span class="l2"> / {fmtK(limit)}</span> : null}
                  </span>
                </button>
                {open[key] && <TxnList txns={o.txns} empty="" />}
              </div>
            );
          })}
        </div>
        <p class="group-f">Khoản có nhiều nhãn được tính ở từng nhãn nên cộng các dòng có thể lớn hơn tổng chi {fmtK(totalExpense)}. Chạm một nhãn để xem từng khoản.</p>
      </section>

      {sheet && <BudgetSheet s={s} month={month} state={sheet} onClose={() => setSheet(null)} />}
    </main>
  );
}

function TxnList({ txns, empty }: { txns: readonly SpendTxn[]; empty: string }) {
  if (!txns.length) return empty ? <p class="hint budget-txn-empty">{empty}</p> : null;
  return (
    <ul class="budget-txns">
      {[...txns]
        .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
        .map((x) => (
          <li key={x.id}>
            <span class="l2 num">{x.date ? ddmm(x.date) : 'kế hoạch'}</span>
            <span class="grow">{x.label}</span>
            <span class="num red">{fmtK(x.amount)}</span>
          </li>
        ))}
    </ul>
  );
}

/** Tạo / sửa ngân sách: chọn nhãn (hoặc tạo nhanh), nhập hạn mức có gợi ý, bật/tắt lặp lại hằng tháng. */
function BudgetSheet({ s, month, state, onClose }: { s: AppState; month: MonthId; state: NonNullable<SheetState>; onClose: () => void }) {
  const editing = state.mode === 'edit' ? state.line : null;
  const taken = new Set(effectiveBudgets(s.budgets, month, s.tags.map((x) => x.id)).map((b) => b.tagId));
  const [tagId, setTagId] = useState<string>(editing?.budget.tagId ?? (state.mode === 'new' ? (state.tagId ?? '') : ''));
  const [newTag, setNewTag] = useState('');
  const [text, setText] = useState(editing ? toInputK(editing.budget.limit) : '');
  const [recurring, setRecurring] = useState(editing?.budget.isRecurring ?? true);
  const [err, setErr] = useState<string | null>(null);
  const limit = parseLimit(text);
  const nameOf = (id: string) => s.tags.find((x) => x.id === id)?.name ?? '';
  const pendingNew = cleanTagName(newTag);
  const chosen = pendingNew ? tagIdOf(pendingNew) : tagId;

  const save = (e: Event) => {
    e.preventDefault();
    if (limit === null) return setErr('Nhập hạn mức lớn hơn 0, vd 500k, 1tr hoặc 500.000');
    let id = chosen;
    if (pendingNew) id = addTag(pendingNew) ?? '';
    if (!id) return setErr('Chọn một nhãn hoặc tạo nhãn mới');
    if (!editing && taken.has(id)) return setErr('Nhãn này đã có ngân sách trong tháng. Sửa ngân sách đó thay vì tạo mới.');
    const r = setBudget(month, id, limit, recurring);
    if (r) return setErr(r);
    onClose();
  };

  return (
    <Sheet onClose={onClose} labelledBy="bsheet-h">
      <SheetTop id="bsheet-h" title={editing ? `Ngân sách: ${nameOf(editing.budget.tagId)}` : 'Tạo ngân sách'} onClose={onClose} />
      <form class="stack" onSubmit={save} style={{ gap: '14px' }}>
        {!editing && (
          <div>
            <h2 class="group-h" style={{ padding: '0 4px' }}>
              Nhãn
            </h2>
            <div class="chips" role="group" aria-label="Chọn nhãn">
              {s.tags.map((tg) => {
                const has = taken.has(tg.id);
                return (
                  <button
                    type="button"
                    key={tg.id}
                    class={'chip' + (has ? ' chip-dim' : '')}
                    aria-pressed={!pendingNew && tagId === tg.id}
                    disabled={has}
                    title={has ? 'Đã có ngân sách' : undefined}
                    onClick={() => {
                      setTagId(tg.id);
                      setNewTag('');
                      setErr(null);
                    }}
                  >
                    <span class="tag-dot" style={{ background: tagColor(tg.id) }} aria-hidden="true" />
                    {tg.name}
                    {has && <span class="chip-n">đã có</span>}
                  </button>
                );
              })}
            </div>
            <input
              class="field"
              style={{ marginTop: '10px' }}
              placeholder="Hoặc tạo nhãn mới, vd Ăn uống"
              aria-label="Tạo nhãn mới"
              autocomplete="off"
              value={newTag}
              onInput={(e) => {
                setNewTag(e.currentTarget.value);
                setErr(null);
              }}
            />
          </div>
        )}

        <div>
          <h2 class="group-h" style={{ padding: '0 4px' }}>
            Hạn mức tháng {monthNum(month)}
          </h2>
          <input
            class="field num"
            inputMode="decimal"
            placeholder="vd 500k, 1tr, 500.000"
            aria-label="Hạn mức"
            value={text}
            data-autofocus={editing ? true : undefined}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setErr(null);
            }}
          />
          <div class="chips" style={{ marginTop: '8px' }}>
            {QUICK.map(([l, v]) => (
              <button type="button" class="chip" key={l} aria-pressed={limit === v} onClick={() => setText(String(v / 1000))}>
                {l}
              </button>
            ))}
          </div>
          <p class={'preview' + (err ? ' err' : ' gold')} aria-live="polite">
            {err ?? (limit !== null ? `= ${fmtK(limit)}` : text.trim() ? 'Hạn mức chưa đúng' : '')}
          </p>
        </div>

        <div class="card">
          <label class="form-row">
            <span>Lặp lại các tháng sau</span>
            <input type="checkbox" class="switch" checked={recurring} onChange={(e) => setRecurring(e.currentTarget.checked)} />
          </label>
        </div>

        <button class="btn" type="submit" disabled={limit === null || (!editing && !chosen)}>
          {editing ? 'Lưu hạn mức' : 'Tạo ngân sách'}
        </button>
        {editing && (
          <button
            type="button"
            class="btn danger"
            onClick={() => {
              deleteBudget(month, editing.budget.tagId);
              onClose();
            }}
          >
            Xoá ngân sách (giữ nhãn và các khoản chi)
          </button>
        )}
      </form>
    </Sheet>
  );
}
