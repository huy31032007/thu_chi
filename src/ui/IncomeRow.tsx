import { useEffect, useRef, useState } from 'preact/hooks';
import { ddmm, isValidISO, longDate, monthOf, WEEKDAY_SHORT, weekday, type ISODate, type MonthId } from '../core/dates';
import { entriesOfItem, MAX_ENTRY_AMOUNT } from '../core/entries';
import { fmtK } from '../core/money';
import type { ItemEntry, PlanItem } from '../core/types';
import { addItemEntry, deleteItemEntry, parseAmount, toggleEntryReceived, toggleItemReceived, updateItemEntry, type AppState } from '../app/state';
import { Check, haptic, IconChevron, IconPencil, IconPlus, IconTrash, Money, NoteNum, Sheet, SheetTop, toInput } from './common';

/** Chữ phụ của khoản thu có buổi con: "3 buổi · đã nhận 480k · chưa nhận 160k". */
export function entrySummary(it: PlanItem): string {
  const n = it.entryCount ?? 0;
  const got = it.entryReceived ?? 0;
  const left = (it.entryTotal ?? it.amount) - got;
  // Bỏ vế bằng 0 cho gọn ("chưa nhận 0k" thừa trên màn hẹp).
  if (left === 0 && got > 0) return `${n} buổi · đã nhận đủ ${fmtK(got)}`;
  if (got === 0) return `${n} buổi · chưa nhận ${fmtK(left)}`;
  return `${n} buổi · đã nhận ${fmtK(got)} · chưa nhận ${fmtK(left)}`;
}

/** Số tiền điền sẵn cho buổi mới: buổi gần nhất, không có thì đơn giá của khoản (khi có nhiều lần). */
export function defaultEntryAmount(s: AppState, it: PlanItem, month: MonthId): string {
  const last = entriesOfItem(s.entries, it.id, month)[0];
  if (last) return toInput(last.amount);
  if (it.quantity > 1) return toInput(it.unitAmount);
  return '';
}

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
  const [received, setReceived] = useState(adding ? state.received : false);
  const [err, setErr] = useState<{ field: 'date' | 'amount'; message: string } | null>(null);
  const label = adding ? state.item.label : state.label;
  const ah = amountHint(amount);
  const hint = err?.field === 'amount' ? err.message : ah.text;
  const hintBad = err?.field === 'amount' || ah.bad;

  const submit = (e: Event) => {
    e.preventDefault();
    const r = adding
      ? addItemEntry(state.item.id, state.month, t, amount, { date, note, received })
      : updateItemEntry(state.entry.id, { date, amountText: amount, note });
    if (!r.ok) return setErr({ field: r.field, message: r.message });
    if (adding) lastReceived = received;
    onClose();
  };

  return (
    <Sheet onClose={onClose} labelledBy="entry-h">
      <SheetTop id="entry-h" title={adding ? `Thêm buổi · ${label}` : `Sửa buổi · ${label}`} onClose={onClose} />
      <form class="stack" onSubmit={submit} style={{ gap: '14px' }}>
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

/** Khu danh sách buổi con + ô thêm nhanh (nằm dưới dòng khoản thu). */
function EntriesPanel({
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
  const def = defaultEntryAmount(s, it, month);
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
}) {
  const hasEntries = (it.entryCount ?? 0) > 0;
  const done = !hasEntries && s.status[`${month}:${it.id}:0`]?.state === 'done';
  const panelId = `ent-${it.id}`;
  // Nút "Ghi từng buổi"/"Thu gọn" biến mất sau khi bấm: chuyển focus sang ô số tiền / nút mở lại
  // để VoiceOver và bàn phím không rơi về đầu trang.
  const box = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<string | null>(null);
  useEffect(() => {
    const sel = focusAfter.current;
    focusAfter.current = null;
    if (sel) box.current?.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
  }, [open]);
  const toggle = (v: boolean, sel: string) => {
    focusAfter.current = sel;
    onOpen(v);
  };
  const subText = hasEntries ? entrySummary(it) : done ? `Đã nhận${sub ? ' · ' + sub : ''}` : sub;
  return (
    <div class="income-item" ref={box}>
      <div class="row-wrap item-row">
        {hasEntries ? (
          <button type="button" class="chk-btn" aria-expanded={open} aria-controls={panelId} aria-label={`${open ? 'Đóng' : 'Mở'} các buổi của ${it.label}`} onClick={() => onOpen(!open)}>
            <span class={'folder-chev' + (open ? ' open' : '')} aria-hidden="true">
              <IconChevron size={20} />
            </span>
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
        <button type="button" class="row" onClick={onEdit} aria-label={`${it.label}, ${fmtK(it.amount)}${hasEntries ? `, ${entrySummary(it)}` : done ? ', đã nhận' : ''}. Sửa`}>
          <span class="grow">
            <span class="t">
              {it.label}
              {tags}
            </span>
            {subText && <span class="s">{subText}</span>}
          </span>
          <span class={'amt-cell' + (done ? ' got' : '')}>
            <NoteNum v={it.amount} class="amt math" />
            <span class="unit">k</span>
          </span>
        </button>
        <button type="button" class="row-del" aria-label={`Xoá ${it.label}`} onClick={onDelete}>
          <IconTrash />
        </button>
      </div>
      {!hasEntries && !open && (
        <div class="ent-more-row">
          <button type="button" class="ent-open" aria-expanded={false} aria-controls={panelId} onClick={() => toggle(true, '.ent-amt-in')}>
            Ghi từng buổi
          </button>
        </div>
      )}
      {open && (
        <>
          <EntriesPanel s={s} it={it} month={month} t={t} id={panelId} onSheet={onSheet} />
          {!hasEntries && (
            <div class="ent-more-row">
              <button type="button" class="ent-open" aria-expanded aria-controls={panelId} onClick={() => toggle(false, '.ent-open')}>
                Thu gọn
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
