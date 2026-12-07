import { useRef, useState } from 'preact/hooks';
import { ddmm, isValidISO, longDate, monthOf, WEEKDAY_SHORT, weekday, type ISODate, type MonthId } from '../core/dates';
import { entriesOfItem, entryAmount, entryStats, MAX_ENTRY_AMOUNT, MAX_ENTRY_COUNT, pendingEntryStats } from '../core/entries';
import { fmtK } from '../core/money';
import type { ItemEntry, PlanItem } from '../core/types';
import { addItemEntry, deleteItemEntry, parseAmount, receiveAllEntries, toggleEntryReceived, toggleItemReceived, updateItemEntry, type AppState } from '../app/state';
import { Check, haptic, IconChevron, IconPencil, IconPlus, IconTrash, Money, NoteNum, Sheet, SheetTop, toInput } from './common';

/**
 * Chữ phụ của khoản thu có buổi con: buổi CHƯA nhận (nhận cuối tháng, cộng dồn tới khi tích "đã nhận") + tiền đã nhận lũy kế
 * trong tháng, vd "2 buổi chưa nhận 320k · đã nhận 200k". Đã nhận hết → "Đã nhận 520k".
 */
export function entrySummary(s: AppState, it: PlanItem, month: MonthId): string {
  const p = pendingEntryStats(s.entries, it.id, month);
  const got = entryStats(entriesOfItem(s.entries, it.id, month)).received;
  if (p.count === 0) return got > 0 ? `Đã nhận ${fmtK(got)}` : 'Chưa có buổi nào';
  return `${p.count} buổi chưa nhận ${fmtK(p.pending)}` + (got > 0 ? ` · đã nhận ${fmtK(got)}` : '');
}

/** Ô số tiền của buổi mới để trống: người dùng tự gõ số tiền nhận được. */
export function defaultEntryAmount(): string {
  return '';
}

/** Bước chỉnh số buổi (−/+, vùng chạm 44px). */
function CountStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <span class="stepper" role="group" aria-label="Số buổi">
      <button type="button" aria-label="Bớt 1 buổi" disabled={value <= 1} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label="Thêm 1 buổi" disabled={value >= MAX_ENTRY_COUNT} onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}

/** Chữ phụ của một dòng buổi: "3 buổi × 160k" khi nhiều buổi và có đơn giá chốt. */
export const entryRateText = (e: ItemEntry): string => ((e.count ?? 1) > 1 && e.rate !== undefined ? `${e.count} buổi × ${fmtK(e.rate)}` : (e.count ?? 1) > 1 ? `${e.count} buổi` : '');

export const defaultEntryDate = (m: MonthId, t: ISODate): ISODate => (monthOf(t) === m ? t : `${m}-01`);

/**
 * Lựa chọn "Nhận tiền luôn" lần thêm buổi gần nhất (chỉ trong phiên, không lưu dữ liệu):
 * ai hay nhận tiền ngay sau buổi dạy thì lần sau chỉ cần 1 chạm (Kế hoạch) / 2 chạm (Hôm nay).
 */
let lastReceived = false;
export const lastReceivedChoice = () => lastReceived;

/** Gợi ý dưới ô số tiền: số đã hiểu, lỗi cú pháp, hoặc vượt trần một buổi. */
function amountHint(amount: string): { text: string; bad: boolean } {
  const p = amount.trim() ? parseAmount(amount) : null;
  if (!p) return { text: '', bad: false };
  if (!p.ok) return { text: p.message, bad: true };
  if (p.amount > MAX_ENTRY_AMOUNT) return { text: 'Số tiền quá lớn', bad: true };
  return { text: fmtK(p.amount), bad: false };
}

export type EntrySheetState =
  | { mode: 'add'; item: PlanItem; month: MonthId; amount: string; received: boolean }
  | { mode: 'edit'; entry: ItemEntry; label: string };

/** Công tắc "Nhận tiền luôn". */
function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" class="ent-switch" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span class="ent-switch-track" aria-hidden="true">
        <span class="ent-switch-knob" />
      </span>
      {label}
    </button>
  );
}

/** Sheet nhỏ thêm / sửa một buổi: số tiền, ngày, ghi chú (+ "Nhận tiền luôn" khi thêm). */
export function EntrySheet({ state, t, onClose }: { state: EntrySheetState; t: ISODate; onClose: () => void }) {
  const adding = state.mode === 'add';
  const [amount, setAmount] = useState(adding ? state.amount : toInput(state.entry.amount));
  const [date, setDate] = useState<ISODate>(adding ? defaultEntryDate(state.month, t) : state.entry.date);
  const [note, setNote] = useState(adding ? '' : (state.entry.note ?? ''));
  const [count, setCount] = useState(adding ? 1 : (state.entry.count ?? 1));
  // Thêm: đơn giá hiện tại của khoản; sửa: đơn giá đã chốt của chính buổi (không có → giữ tiền đã gõ).
  const unit = adding ? state.item.unitAmount : (state.entry.rate ?? 0);
  const [touched, setTouched] = useState(adding ? !(unit > 0 && state.amount === toInput(unit)) : false);
  const changeCount = (n: number) => {
    setCount(n);
    if (!touched && unit > 0) setAmount(toInput(entryAmount(unit, n)));
    setErr(null);
  };
  const [received, setReceived] = useState(adding ? state.received : false);
  const [err, setErr] = useState<{ field: 'date' | 'amount'; message: string } | null>(null);
  const label = adding ? state.item.label : state.label;
  const ah = amountHint(amount);
  const hint = err?.field === 'amount' ? err.message : ah.text;
  const hintBad = err?.field === 'amount' || ah.bad;

  const submit = (e: Event) => {
    e.preventDefault();
    const r = adding
      ? addItemEntry(state.item.id, state.month, t, amount, { date, note, received, count })
      : updateItemEntry(state.entry.id, { date, note, count, ...(touched || count === (state.entry.count ?? 1) || unit === 0 ? { amountText: amount } : {}) });
    if (!r.ok) return setErr({ field: r.field, message: r.message });
    if (adding) lastReceived = received;
    onClose();
  };

  return (
    <Sheet onClose={onClose} labelledBy="entry-h">
      <SheetTop id="entry-h" title={adding ? `Thêm buổi · ${label}` : `Sửa buổi · ${label}`} onClose={onClose} />
      <form class="stack" onSubmit={submit} style={{ gap: '14px' }}>
        <div class="ent-field">
          <span class="ent-count-row">
            <span id="ent-cnt-l">Số buổi</span>
            <CountStepper value={count} onChange={changeCount} />
          </span>
        </div>
        <div class="ent-field">
          <label for="ent-amt">Số tiền nhận được</label>
          <input
            id="ent-amt"
            class="field num"
            type="text"
            inputMode="text"
            autocomplete="off"
            autocapitalize="off"
            placeholder="vd 160 hoặc 150k"
            data-autofocus={adding ? true : undefined}
            value={amount}
            aria-invalid={hintBad}
            aria-describedby="ent-amt-hint"
            onInput={(e) => {
              setAmount(e.currentTarget.value);
              setTouched(true);
              setErr(null);
            }}
          />
          <span id="ent-amt-hint" class={'add-hint ' + (hintBad ? 'red' : 'gold')} aria-live="polite">
            {hint}
          </span>
        </div>
        <div class="ent-field">
          <label for="ent-date">Ngày</label>
          <input
            id="ent-date"
            class="field"
            type="date"
            value={date}
            aria-invalid={err?.field === 'date'}
            aria-describedby="ent-date-hint"
            onInput={(e) => {
              setDate(e.currentTarget.value);
              setErr(null);
            }}
          />
          <span id="ent-date-hint" class={'add-hint ' + (err?.field === 'date' || !isValidISO(date) ? 'red' : 'gold')} aria-live="polite">
            {err?.field === 'date' ? err.message : isValidISO(date) ? longDate(date) : 'Chọn ngày'}
          </span>
        </div>
        <div class="ent-field">
          <label for="ent-note">Ghi chú (không bắt buộc)</label>
          <input id="ent-note" class="field" type="text" autocomplete="off" maxLength={200} placeholder="vd dạy bù" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
        </div>
        {adding && <Switch on={received} onChange={setReceived} label="Nhận tiền luôn (cộng vào số dư)" />}
        <button class="btn" type="submit" disabled={!amount.trim() || hintBad}>
          {adding ? 'Thêm buổi' : 'Lưu'}
        </button>
      </form>
    </Sheet>
  );
}

/**
 * Chữ phụ ở Hôm nay: số buổi CHƯA nhận (danh sách buổi đã nhận chỉ còn ở Kế hoạch), kèm tiền đã nhận trong tháng
 * để buổi "nhận tiền luôn" không trông như chưa được ghi: "1 buổi chưa nhận · đã nhận 449k", "Đã nhận 200k tháng này".
 */
export function pendingSummary(s: AppState, it: PlanItem, month: MonthId): string {
  const p = pendingEntryStats(s.entries, it.id, month);
  const got = entryStats(entriesOfItem(s.entries, it.id, month)).received;
  if (p.count === 0) return got > 0 ? `Đã nhận ${fmtK(got)} tháng này` : 'Chưa có buổi chờ nhận';
  return `${p.count} buổi chưa nhận` + (got > 0 ? ` · đã nhận ${fmtK(got)}` : '');
}

/** Số bên phải ở Hôm nay: phần chưa nhận; không còn buổi chờ mà đã nhận trong tháng thì hiện số đã nhận (màu xanh). */
export function todayEntryAmount(s: AppState, it: PlanItem, month: MonthId): { v: number; received: boolean } {
  const p = pendingEntryStats(s.entries, it.id, month);
  if (p.count > 0) return { v: p.pending, received: false };
  const got = entryStats(entriesOfItem(s.entries, it.id, month)).received;
  return got > 0 ? { v: got, received: true } : { v: 0, received: false };
}

/**
 * Danh sách buổi CHƯA nhận ở Hôm nay: sửa / xoá từng buổi, và MỘT nút "Đã nhận" nhận hết (tiền vào số dư).
 * Nhận xong các buổi biến khỏi đây; lịch sử nằm ở Kế hoạch.
 */
export function PendingPanel({ s, it, month, t, id, onSheet }: { s: AppState; it: PlanItem; month: MonthId; t: ISODate; id: string; onSheet: (x: EntrySheetState) => void }) {
  const list = entriesOfItem(s.entries, it.id, month).filter((e) => !e.received);
  const total = list.reduce((a, e) => a + e.amount, 0);
  return (
    <div class="ent-panel" id={id} role="group" aria-label={`Các buổi chưa nhận của ${it.label}`}>
      {list.length === 0 && <p class="ent-empty">Không còn buổi nào chờ nhận. Các buổi đã nhận xem ở Kế hoạch.</p>}
      {list.map((e) => (
        <div class="ent-row" key={e.id}>
          <div class="ent-main">
            <span class="ent-date">
              {ddmm(e.date)} · {WEEKDAY_SHORT[weekday(e.date)]}
            </span>
            {entryRateText(e) && <span class="ent-note num">{entryRateText(e)}</span>}
            {e.note && <span class="ent-note">{e.note}</span>}
          </div>
          <Money v={e.amount} class="ent-amt" />
          <button type="button" class="row-del row-edit" aria-label={`Sửa buổi ${longDate(e.date)}${e.note ? ', ' + e.note : ''}`} onClick={() => onSheet({ mode: 'edit', entry: e, label: it.label })}>
            <IconPencil />
          </button>
          <button type="button" class="row-del" aria-label={`Xoá buổi ${ddmm(e.date)}`} onClick={() => deleteItemEntry(e.id)}>
            <IconTrash />
          </button>
        </div>
      ))}
      {list.length > 0 && (
        <div class="ent-recv">
          <button
            type="button"
            class="btn"
            onClick={() => {
              haptic();
              receiveAllEntries(it.id, month, t);
            }}
          >
            <Check on /> Đã nhận {fmtK(total)}
          </button>
        </div>
      )}
    </div>
  );
}

/** Khu danh sách buổi con + ô thêm nhanh (nằm dưới dòng khoản thu). */
export function EntriesPanel({
  s,
  it,
  month,
  t,
  id,
  onSheet,
}: {
  s: AppState;
  it: PlanItem;
  month: MonthId;
  t: ISODate;
  id: string;
  onSheet: (x: EntrySheetState) => void;
}) {
  const list = entriesOfItem(s.entries, it.id, month);
  const def = defaultEntryAmount();
  const [typed, setTyped] = useState<string | null>(null);
  const [received, setReceived] = useState(lastReceived);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const amount = typed ?? def;
  const ah = amountHint(amount);
  const add = (e: Event) => {
    e.preventDefault();
    if (!amount.trim()) return ref.current?.focus();
    haptic();
    const r = addItemEntry(it.id, month, t, amount, { received });
    if (!r.ok) return setErr(r.message);
    lastReceived = received;
    setTyped(null);
    setErr(null);
    ref.current?.focus();
  };
  const hint = err ?? ah.text;
  const bad = !!err || ah.bad;
  return (
    <div class="ent-panel" id={id} role="group" aria-label={`Các buổi của ${it.label}`}>
      {list.length === 0 && <p class="ent-empty">Chưa có buổi nào. Nhập số tiền nhận được rồi bấm Thêm buổi.</p>}
      {list.map((e) => (
        <div class="ent-row" key={e.id}>
          <button
            type="button"
            class="chk-btn"
            aria-pressed={e.received}
            aria-label={`Đã nhận buổi ${ddmm(e.date)}, ${fmtK(e.amount)}`}
            onClick={() => {
              haptic();
              toggleEntryReceived(e.id, t);
            }}
          >
            <Check on={e.received} />
          </button>
          <div class="ent-main">
            <span class="ent-date">
              {ddmm(e.date)} · {WEEKDAY_SHORT[weekday(e.date)]}
            </span>
            {entryRateText(e) && <span class="ent-note num">{entryRateText(e)}</span>}
            {e.note && <span class="ent-note">{e.note}</span>}
          </div>
          <Money v={e.amount} class={'ent-amt' + (e.received ? ' got' : '')} />
          <button type="button" class="row-del row-edit" aria-label={`Sửa buổi ${longDate(e.date)}${e.note ? ", " + e.note : ""}`} onClick={() => onSheet({ mode: 'edit', entry: e, label: it.label })}>
            <IconPencil />
          </button>
          <button type="button" class="row-del" aria-label={`Xoá buổi ${ddmm(e.date)}`} onClick={() => deleteItemEntry(e.id)}>
            <IconTrash />
          </button>
        </div>
      ))}
      <form class="ent-add" onSubmit={add} aria-label={`Thêm buổi cho ${it.label}`}>
        <div class="add-fields">
          <input
            ref={ref}
            type="text"
            class="add-input ent-amt-in num"
            aria-label="Số tiền nhận được của buổi mới (nghìn đồng)"
            placeholder="Số tiền nhận, vd 160"
            inputMode="text"
            autocomplete="off"
            autocapitalize="off"
            enterkeyhint="done"
            value={amount}
            aria-invalid={bad}
            onInput={(e) => {
              setTyped(e.currentTarget.value);
              setErr(null);
            }}
          />
          <button type="submit" class={'ent-add-btn' + (amount.trim() && !bad ? ' ready' : '')}>
            <IconPlus /> Thêm buổi
          </button>
        </div>
        {hint && (
          <span class={'add-hint ' + (bad ? 'red' : 'gold')} aria-live="polite">
            {hint}
          </span>
        )}
        <div class="ent-opts">
          <Switch on={received} onChange={setReceived} label="Nhận tiền luôn" />
          <button type="button" class="text-btn ent-more" onClick={() => onSheet({ mode: 'add', item: it, month, amount, received })}>
            Ngày & ghi chú
          </button>
        </div>
      </form>
    </div>
  );
}

/** Một dòng khoản thu trong Kế hoạch: tích đã nhận (khoản không có buổi) hoặc mở danh sách buổi. */
export function IncomeRow({
  s,
  it,
  month,
  t,
  sub,
  open,
  onOpen,
  onEdit,
  onDelete,
  onSheet,
  tags,
  below,
}: {
  s: AppState;
  it: PlanItem;
  month: MonthId;
  t: ISODate;
  sub?: string;
  open: boolean;
  onOpen: (v: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  onSheet: (x: EntrySheetState) => void;
  tags: preact.ComponentChildren;
  below?: preact.ComponentChildren;
}) {
  const hasEntries = !!it.tracksEntries || (it.entryCount ?? 0) > 0;
  const done = !hasEntries && s.status[`${month}:${it.id}:0`]?.state === 'done';
  const panelId = `ent-${it.id}`;
  const pending = hasEntries ? pendingEntryStats(s.entries, it.id, month) : null;
  const allGot = hasEntries && (it.entryReceived ?? 0) >= (it.entryTotal ?? 0) && (it.entryTotal ?? 0) > 0;
  const subText = hasEntries ? entrySummary(s, it, month) : sub;
  return (
    <div class="income-item">
      <div class="row-wrap item-row">
        {hasEntries ? (
          <button
            type="button"
            class="chk-btn"
            aria-pressed={allGot}
            aria-label={pending && pending.count > 0 ? `Đã nhận ${it.label}: ${pending.count} buổi, ${fmtK(pending.pending)}` : `Mở các buổi của ${it.label}`}
            onClick={() => {
              haptic();
              // Nhận tiền cuối tháng: mọi buổi chưa nhận → đã nhận, phần chưa nhận về 0. Không còn buổi chờ thì mở danh sách.
              if (!receiveAllEntries(it.id, month, t)) onOpen(!open);
            }}
          >
            <Check on={allGot} />
          </button>
        ) : (
          <button
            type="button"
            class="chk-btn"
            aria-pressed={done}
            aria-label={`Đánh dấu đã nhận ${it.label}`}
            onClick={() => {
              haptic();
              toggleItemReceived(it.id, month, t);
            }}
          >
            <Check on={done} />
          </button>
        )}
        <button type="button" class="row" onClick={onEdit} aria-label={`${it.label}, ${fmtK(it.amount)}${hasEntries ? `, ${entrySummary(s, it, month)}` : done ? ', đã nhận' : ''}. Sửa`}>
          <span class="grow">
            <span class="t">
              {it.label}
              {tags}
            </span>
            {subText && <span class="s">{subText}</span>}
            {it.note && <span class="s note">{it.note}</span>}
          </span>
          <span class={'amt-cell' + (done || (hasEntries && (it.entryReceived ?? 0) >= (it.entryTotal ?? 0)) ? ' got' : '')}>
            <NoteNum v={it.amount} class="amt math" />
            <span class="unit">k</span>
          </span>
        </button>
        <button type="button" class="ent-toggle" aria-expanded={open} aria-controls={panelId} aria-label={`${open ? 'Đóng' : 'Ghi từng buổi cho'} ${it.label}`} onClick={() => onOpen(!open)}>
          <span class={'folder-chev' + (open ? ' open' : '')} aria-hidden="true">
            <IconChevron size={18} />
          </span>
        </button>
        <button type="button" class="row-del" aria-label={`Xoá ${it.label}`} onClick={onDelete}>
          <IconTrash />
        </button>
      </div>
      {below}
      {open && (
        <>
          <EntriesPanel s={s} it={it} month={month} t={t} id={panelId} onSheet={onSheet} />
        </>
      )}
    </div>
  );
}
