import { useState } from 'preact/hooks';
import { parseLimit } from '../core/budget';
import { ddmm, type ISODate } from '../core/dates';
import { fmtK, speakVnd } from '../core/money';
import { buySplit, itemsTotal, purchaseMoveIds, savingsLines, type SavingsLine, type WishItem } from '../core/savings';
import { newId } from '../core/plan';
import { addSavingsGoal, buyWishItem, unbuyWishItem, deleteSavingMove, deleteSavingsGoal, depositSaving, updateSavingsGoal, withdrawSaving, type AppState } from '../app/state';
import { Check, IconPencil, IconPlus, IconTrash, Segmented, Sheet, SheetTop } from './common';

type SheetState = { mode: 'new' } | { mode: 'goal'; id: string } | { mode: 'edit'; id: string } | null;

const QUICK = [
  ['100k', 100_000],
  ['200k', 200_000],
  ['500k', 500_000],
  ['1tr', 1_000_000],
] as const;

const toInputK = (v: number) => (v % 1000 === 0 ? String(v / 1000) : `${v}đ`);
/** "2027-06-30" → "6/2027". */
const monthYear = (d: ISODate) => `${Number(d.slice(5, 7))}/${d.slice(0, 4)}`;

function footOf(l: SavingsLine): string {
  const have = l.saved + l.spent;
  const bought = l.spent > 0 ? ` · đã mua ${fmtK(l.spent)}, còn trong khoản ${fmtK(l.saved)}` : '';
  if (l.done) return (have > l.goal.target ? `Đã đủ mục tiêu, dư ${fmtK(have - l.goal.target)}` : 'Đã đủ mục tiêu') + bought;
  const base = `Còn thiếu ${fmtK(l.remaining)}${bought}`;
  if (l.monthsLeft === null || !l.goal.deadline) return base;
  if (l.monthsLeft <= 0) return `${base} · đã quá hạn ${monthYear(l.goal.deadline)}`;
  return `${base} · cần ~${fmtK(l.perMonth ?? 0)}/tháng tới ${monthYear(l.goal.deadline)}`;
}

/** Mục "Khoản tiết kiệm" ở tab Ngân sách: không theo tháng, luôn hiện mọi khoản. */
export function SavingsSection({ s, t }: { s: AppState; t: ISODate }) {
  const [sheet, setSheet] = useState<SheetState>(null);
  const lines = savingsLines(s.savings, s.ledger, t);
  const total = lines.reduce((a, l) => a + l.saved, 0);
  const current = sheet && sheet.mode !== 'new' ? lines.find((l) => l.goal.id === sheet.id) : undefined;

  return (
    <section class="group savings" aria-labelledby="sav-h">
      <div class="budget-list-head">
        <h2 class="group-h" id="sav-h">
          Khoản tiết kiệm{lines.length > 0 && <span class="savings-total num">{' · '}{fmtK(total)}</span>}
        </h2>
        <button class="pill" onClick={() => setSheet({ mode: 'new' })}>
          <IconPlus /> Tạo khoản tiết kiệm
        </button>
      </div>

      {lines.length === 0 ? (
        <div class="card budget-empty">
          <p>Chưa có khoản tiết kiệm nào. Tạo một khoản (vd Mua xe 20tr) rồi gửi dần vào. Tiền gửi vẫn nằm trong số dư, chỉ được đánh dấu để dành; khi tích đã mua một món thì số dư mới bị trừ.</p>
        </div>
      ) : (
        <div class="budget-grid">
          {lines.map((l) => (
            <button
              class={'card budget-card savings-card' + (l.done ? ' is-done' : '')}
              key={l.goal.id}
              onClick={() => setSheet({ mode: 'goal', id: l.goal.id })}
              aria-label={`${l.goal.name}: đã để dành ${speakVnd(l.saved)} trên ${speakVnd(l.goal.target)}, ${l.percent}%`}
            >
              <span class="budget-top savings-top">
                <span class="budget-name">{l.goal.name}</span>
                {l.goal.items && l.goal.items.length > 0 && <span class="tag">{l.goal.items.length} món</span>}
                {l.goal.deadline && <span class="tag">hạn {monthYear(l.goal.deadline)}</span>}
              </span>
              <span class="budget-body">
                <span class="budget-nums num">
                  <b>{fmtK(l.saved + l.spent)}</b> / {fmtK(l.goal.target)}
                </span>
                <span class="budget-pct num savings-pct">{l.percent}%</span>
              </span>
              <span class="bar lv-save" aria-hidden="true">
                <span style={{ width: `${Math.min(100, l.percent)}%` }} />
              </span>
              <span class={'budget-foot' + (l.done ? ' savings-done' : '')}>{footOf(l)}</span>
            </button>
          ))}
        </div>
      )}

      {sheet?.mode === 'new' && <GoalForm s={s} t={t} onClose={() => setSheet(null)} />}
      {sheet?.mode === 'edit' && current && <GoalForm s={s} t={t} line={current} onClose={() => setSheet({ mode: 'goal', id: current.goal.id })} onDeleted={() => setSheet(null)} />}
      {sheet?.mode === 'goal' && current && <GoalSheet s={s} t={t} line={current} onEdit={() => setSheet({ mode: 'edit', id: current.goal.id })} onClose={() => setSheet(null)} />}
    </section>
  );
}

/** Chi tiết một khoản: gửi thêm / rút, lịch sử. */
function GoalSheet({ s, t, line, onEdit, onClose }: { s: AppState; t: ISODate; line: SavingsLine; onEdit: () => void; onClose: () => void }) {
  const [dir, setDir] = useState<'in' | 'out'>('in');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const amount = parseLimit(text);
  // Số dư không đổi khi gửi/rút; chỉ phần "chưa để dành" (số dư − tổng mọi khoản tiết kiệm) thay đổi.
  const totalSaved = s.ledger.reduce((a, e) => a + (e.kind === 'saving' ? e.amount : 0), 0);
  const after = amount === null ? null : s.balance - totalSaved + (dir === 'in' ? -amount : amount);
  const { goal } = line;
  const [confirm, setConfirm] = useState<{ item: WishItem; buy: boolean } | null>(null);
  const lockedMoves = purchaseMoveIds(s.savings);

  if (confirm) {
    const { item, buy } = confirm;
    const split = buySplit(item.price, line.saved);
    const close = () => setConfirm(null);
    return (
      <Sheet onClose={close} labelledBy="buy-h">
        <SheetTop id="buy-h" title={buy ? `Đã mua ${item.name}?` : `Bỏ đánh dấu đã mua ${item.name}?`} onClose={close} />
        <div class="card wish-total">
          <span>{item.name}</span>
          <b class="num">{fmtK(item.price)}</b>
        </div>
        {buy ? (
          <p>
            {`Ghi một khoản chi ${fmtK(item.price)}: số dư ${fmtK(s.balance)} → ${fmtK(s.balance - item.price)}. `}
            {split.fromWallet === 0
              ? `Khoản ${goal.name} giảm ${fmtK(item.price)} (còn ${fmtK(line.saved - item.price)}).`
              : split.fromGoal > 0
                ? `Khoản ${goal.name} chỉ có ${fmtK(split.fromGoal)} nên dùng hết; phần thiếu ${fmtK(split.fromWallet)} là tiền chưa để dành.`
                : `Khoản ${goal.name} chưa có tiền để dành; cả ${fmtK(item.price)} là tiền chưa để dành.`}
          </p>
        ) : (
          <p>Hoàn lại như trước khi mua: xoá khoản chi {fmtK(item.price)} (số dư cộng lại) và trả tiền về khoản.</p>
        )}
        <button
          class={'btn' + (buy ? '' : ' danger')}
          data-autofocus
          onClick={() => {
            const r = buy ? buyWishItem(goal.id, item.id, t) : unbuyWishItem(goal.id, item.id);
            setErr(r);
            close();
          }}
        >
          {buy ? 'Xác nhận đã mua' : 'Bỏ đánh dấu, hoàn tiền'}
        </button>
        <button class="btn gray" onClick={close}>
          Huỷ
        </button>
      </Sheet>
    );
  }

  const submit = (e: Event) => {
    e.preventDefault();
    if (amount === null) return setErr('Nhập số tiền lớn hơn 0, vd 500k, 1tr hoặc 500.000');
    const r = dir === 'in' ? depositSaving(goal.id, amount, t, note) : withdrawSaving(goal.id, amount, t, note);
    if (r) return setErr(r);
    setText('');
    setNote('');
    setErr(null);
  };

  return (
    <Sheet onClose={onClose} labelledBy="gsheet-h">
      <SheetTop id="gsheet-h" title={goal.name} onClose={onClose} />
      <div class="stack" style={{ gap: '14px' }}>
        <div class="card savings-summary">
          <div class="budget-body">
            <span class="budget-nums num">
              <b>{fmtK(line.saved + line.spent)}</b> / {fmtK(goal.target)}
            </span>
            <span class="budget-pct num savings-pct">{line.percent}%</span>
          </div>
          <div class="bar lv-save" aria-hidden="true">
            <span style={{ width: `${Math.min(100, line.percent)}%` }} />
          </div>
          <p class={'budget-foot' + (line.done ? ' savings-done' : '')}>{footOf(line)}</p>
          {goal.items && goal.items.length > 0 && (
            <ul class="wish-list wish-view" aria-label="Món muốn mua, tích khi đã mua">
              {goal.items.map((x) => (
                <li key={x.id} class={x.bought ? 'is-bought' : undefined}>
                  <button
                    type="button"
                    class="wish-check"
                    aria-pressed={!!x.bought}
                    aria-label={`${x.name} ${fmtK(x.price)}: ${x.bought ? 'đã mua, chạm để bỏ đánh dấu' : 'chưa mua, chạm khi đã mua'}`}
                    onClick={() => setConfirm({ item: x, buy: !x.bought })}
                  >
                    <Check on={!!x.bought} />
                    <span class="grow">{x.name}</span>
                    {x.bought && <span class="l2 num">mua {ddmm(x.bought.date)}</span>}
                    <span class="num">{fmtK(x.price)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" class="pill savings-edit" onClick={onEdit}>
            <IconPencil /> Sửa khoản
          </button>
        </div>

        <form class="stack" onSubmit={submit} style={{ gap: '10px' }}>
          <Segmented
            label="Gửi hay rút"
            value={dir}
            options={[
              ['in', 'Gửi thêm'],
              ['out', 'Rút ra'],
            ]}
            onChange={(v) => {
              setDir(v);
              setErr(null);
            }}
          />
          <input
            class="field num"
            inputMode="decimal"
            placeholder="Số tiền, vd 500k, 1tr"
            aria-label={dir === 'in' ? 'Số tiền gửi thêm' : 'Số tiền rút ra'}
            value={text}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setErr(null);
            }}
          />
          <div class="chips">
            {QUICK.map(([l, v]) => (
              <button type="button" class="chip" key={l} aria-pressed={amount === v} onClick={() => setText(String(v / 1000))}>
                {l}
              </button>
            ))}
            {dir === 'in' && line.remaining > 0 && (
              <button type="button" class="chip" aria-pressed={amount === line.remaining} onClick={() => setText(toInputK(line.remaining))}>
                Đủ mục tiêu ({fmtK(line.remaining)})
              </button>
            )}
            {dir === 'out' && line.saved > 0 && (
              <button type="button" class="chip" aria-pressed={amount === line.saved} onClick={() => setText(toInputK(line.saved))}>
                Rút hết ({fmtK(line.saved)})
              </button>
            )}
          </div>
          <input class="field" placeholder="Ghi chú (tuỳ chọn)" aria-label="Ghi chú" autocomplete="off" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
          <p class={'preview' + (err ? ' err' : after !== null && after < 0 ? ' err' : ' gold')} aria-live="polite">
            {err ?? (after === null ? (text.trim() ? 'Số tiền chưa đúng' : '') : `Số dư không đổi (${fmtK(s.balance)}); phần chưa để dành còn ${fmtK(after)}${after < 0 ? ' (để dành nhiều hơn số dư)' : ''}`)}
          </p>
          <button class="btn" type="submit" disabled={amount === null || (dir === 'out' && line.saved <= 0)}>
            {dir === 'in' ? 'Gửi vào khoản' : 'Rút ra khỏi khoản'}
          </button>
        </form>

        <div>
          <h3 class="group-h" style={{ padding: '0 4px' }}>
            Lịch sử gửi / rút
          </h3>
          {line.moves.length === 0 ? (
            <p class="hint">Chưa gửi lần nào.</p>
          ) : (
            <ul class="budget-txns savings-moves">
              {[...line.moves]
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((m) => (
                  <li key={m.id}>
                    <span class="l2 num">{ddmm(m.date)}</span>
                    <span class="grow">{m.amount > 0 ? 'Gửi vào' : 'Rút ra'}{m.note ? ` · ${m.note}` : ''}</span>
                    <span class={'num ' + (m.amount > 0 ? 'green' : 'red')}>{m.amount > 0 ? '+' : '−'}{fmtK(Math.abs(m.amount))}</span>
                    {lockedMoves.has(m.id) ? (
                      <span class="icon-btn" aria-hidden="true" />
                    ) : (
                      <button class="icon-btn" aria-label={`Xoá lần ${m.amount > 0 ? 'gửi' : 'rút'} ${fmtK(Math.abs(m.amount))} ngày ${ddmm(m.date)}`} onClick={() => deleteSavingMove(m.id)}>
                        <IconTrash />
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** Tạo / sửa khoản: tên, mục tiêu, hạn (tuỳ chọn), gửi trước (khi tạo). */
function GoalForm({ s, t, line, onClose, onDeleted }: { s: AppState; t: ISODate; line?: SavingsLine; onClose: () => void; onDeleted?: () => void }) {
  const g = line?.goal;
  const [name, setName] = useState(g?.name ?? '');
  const [text, setText] = useState(g ? toInputK(g.target) : '');
  const [deadline, setDeadline] = useState<string>(g?.deadline ?? '');
  const [first, setFirst] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [items, setItems] = useState<WishItem[]>(() => [...(g?.items ?? [])]);
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const price = parseLimit(itemPrice);
  const pendingItem = itemName.trim() && price !== null ? { id: newId(), name: itemName.trim(), price } : null;
  const allItems = pendingItem ? [...items, pendingItem] : items;
  const typed = parseLimit(text);
  // Có món thì mục tiêu = tổng giá các món (kể cả món đang gõ dở chưa bấm +).
  const target = allItems.length ? itemsTotal(allItems) : typed;
  const firstAmt = first.trim() ? parseLimit(first) : 0;

  const addItem = () => {
    if (!itemName.trim()) return setErr('Nhập tên món, vd Tai nghe');
    if (price === null) return setErr('Nhập giá món lớn hơn 0, vd 1tr5 hoặc 1500');
    setItems([...items, { id: newId(), name: itemName.trim(), price }]);
    setItemName('');
    setItemPrice('');
    setErr(null);
  };

  const save = (e: Event) => {
    e.preventDefault();
    if ((itemName.trim() || itemPrice.trim()) && !pendingItem) return setErr('Món đang nhập chưa đủ tên và giá. Điền đủ hoặc xoá trống.');
    if (target === null) return setErr('Nhập số tiền mục tiêu lớn hơn 0, vd 20tr, hoặc thêm món muốn mua');
    if (firstAmt === null) return setErr('Số tiền gửi trước chưa đúng');
    const input = { name, target, deadline: deadline || undefined, items: allItems };
    const r = g ? updateSavingsGoal(g.id, input, t) : addSavingsGoal(input, t, firstAmt);
    if (r) return setErr(r);
    onClose();
  };

  if (g && confirmDel) {
    return (
      <Sheet onClose={() => setConfirmDel(false)} labelledBy="gdel-h">
        <SheetTop id="gdel-h" title={`Xoá khoản "${g.name}"?`} onClose={() => setConfirmDel(false)} />
        <p>{line && line.saved > 0 ? `${fmtK(line.saved)} đang để dành sẽ thôi được đánh dấu (số dư không đổi). ` : ''}Lịch sử gửi/rút vẫn nằm trong sổ. Có thể hoàn tác trong 5 giây.</p>
        <button
          class="btn danger"
          onClick={() => {
            deleteSavingsGoal(g.id, t);
            onDeleted?.();
          }}
        >
          Xoá khoản tiết kiệm
        </button>
        <button class="btn gray" data-autofocus onClick={() => setConfirmDel(false)}>
          Giữ lại
        </button>
      </Sheet>
    );
  }

  return (
    <Sheet onClose={onClose} labelledBy="gform-h">
      <SheetTop id="gform-h" title={g ? 'Sửa khoản tiết kiệm' : 'Tạo khoản tiết kiệm'} onClose={onClose} />
      <form class="stack" onSubmit={save} style={{ gap: '14px' }}>
        <div>
          <h2 class="group-h" style={{ padding: '0 4px' }}>
            Tên khoản
          </h2>
          <input
            class="field"
            placeholder="vd Mua xe, Quỹ dự phòng"
            aria-label="Tên khoản tiết kiệm"
            autocomplete="off"
            value={name}
            data-autofocus={g ? undefined : true}
            onInput={(e) => {
              setName(e.currentTarget.value);
              setErr(null);
            }}
          />
        </div>
        <div>
          <h2 class="group-h" style={{ padding: '0 4px' }}>
            Muốn mua (tuỳ chọn)
          </h2>
          {items.length > 0 && (
            <ul class="card wish-list">
              {items.map((x) => (
                <li key={x.id}>
                  <span class="grow">{x.name}</span>
                  <span class="num">{fmtK(x.price)}</span>
                  {x.bought ? (
                    <span class="tag" title="Bỏ tích ở bảng khoản để xoá">đã mua</span>
                  ) : (
                    <button type="button" class="icon-btn" aria-label={`Xoá món ${x.name}`} onClick={() => setItems(items.filter((y) => y.id !== x.id))}>
                      <IconTrash />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div class="wish-add">
            <input
              class="field"
              placeholder="Món, vd Tai nghe"
              aria-label="Tên món muốn mua"
              autocomplete="off"
              value={itemName}
              onInput={(e) => {
                setItemName(e.currentTarget.value);
                setErr(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addItem();
                }
              }}
            />
            <input
              class="field num"
              inputMode="decimal"
              placeholder="Giá, vd 1tr5"
              aria-label="Giá món"
              value={itemPrice}
              onInput={(e) => {
                setItemPrice(e.currentTarget.value);
                setErr(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addItem();
                }
              }}
            />
            <button type="button" class="pill wish-add-btn" aria-label="Thêm món" onClick={addItem}>
              <IconPlus />
            </button>
          </div>
        </div>
        {allItems.length > 0 ? (
          <div class="card wish-total" aria-live="polite">
            <span>Tổng cộng cần tiết kiệm</span>
            <b class="num">{fmtK(target ?? 0)}</b>
          </div>
        ) : (
        <div>
          <h2 class="group-h" style={{ padding: '0 4px' }}>
            Số tiền mục tiêu
          </h2>
          <input
            class="field num"
            inputMode="decimal"
            placeholder="vd 20tr, 5000k, 20.000.000"
            aria-label="Số tiền mục tiêu"
            value={text}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setErr(null);
            }}
          />
          <p class="preview gold">{typed !== null ? `= ${fmtK(typed)}` : text.trim() ? 'Số tiền chưa đúng' : ''}</p>
        </div>
        )}
        <div class="card">
          <label class="form-row">
            <span>Hạn (tuỳ chọn)</span>
            <input class="field" type="date" min={t} value={deadline} aria-label="Hạn muốn đủ tiền" onInput={(e) => { setDeadline(e.currentTarget.value); setErr(null); }} />
          </label>
        </div>
        {!g && (
          <div>
            <h2 class="group-h" style={{ padding: '0 4px' }}>
              Gửi trước (tuỳ chọn)
            </h2>
            <input class="field num" inputMode="decimal" placeholder="vd 500k" aria-label="Số tiền gửi trước" value={first} onInput={(e) => { setFirst(e.currentTarget.value); setErr(null); }} />
            <p class="hint">Tiền gửi vẫn nằm trong số dư ({fmtK(s.balance)}), chỉ được đánh dấu để dành cho khoản này.</p>
          </div>
        )}
        <p class="preview err" aria-live="polite">{err ?? ''}</p>
        <button class="btn" type="submit" disabled={target === null || !name.trim()}>
          {g ? 'Lưu' : 'Tạo khoản tiết kiệm'}
        </button>
        {g && (
          <button type="button" class="btn danger" onClick={() => setConfirmDel(true)}>
            Xoá khoản tiết kiệm
          </button>
        )}
      </form>
    </Sheet>
  );
}
