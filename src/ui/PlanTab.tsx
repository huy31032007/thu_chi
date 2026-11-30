import { useState } from 'preact/hooks';
import { addMonths, monthNum, monthTitle, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { parseLine } from '../core/parser/line';
import { groupIdOf } from '../core/plan';
import type { PlanGroup, PlanItem } from '../core/types';
import { summaryOf } from '../app/derive';
import { addGroup, addLine, copyFromMonth, deleteGroup, monthGroups, renameGroup, type AppState } from '../app/state';
import { IconChevron, IconFolder, IconPencil, IconPlus, NoteNum, Sheet, SheetTop } from './common';

interface Props {
  s: AppState;
  month: MonthId;
  onMonth: (m: MonthId) => void;
  onEdit: (id: string) => void;
  onPaste: () => void;
  onClose: () => void;
}

type GroupEdit = { mode: 'new'; section: 'income' | 'expense' } | { mode: 'edit'; group: PlanGroup; count: number; last: boolean };

function Tags({ it }: { it: PlanItem }) {
  return (
    <>
      {it.autopay && <span class="tag blue">Auto-pay</span>}
      {it.currency === 'USD' && <span class="tag">USD</span>}
      {it.dateIsGuess && <span class="tag orange">ngày ví dụ</span>}
    </>
  );
}

/** "130k × 4 lần" khi có nhiều lần. */
function timesText(it: PlanItem, verb: string): string | undefined {
  if (it.quantity > 1 && Number.isInteger(it.quantity)) return `${fmtK(it.unitAmount)} × ${it.quantity} lần ${verb}`;
  return undefined;
}

function GroupSheet({ month, edit, onClose }: { month: MonthId; edit: GroupEdit; onClose: () => void }) {
  const [name, setName] = useState(edit.mode === 'edit' ? edit.group.name : '');
  const [confirmDel, setConfirmDel] = useState(false);
  const sectionName = (edit.mode === 'new' ? edit.section : edit.group.section) === 'income' ? 'Thu' : 'Chi';
  const save = (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (edit.mode === 'new') addGroup(month, edit.section, name);
    else renameGroup(month, edit.group.id, name);
    onClose();
  };
  if (edit.mode === 'edit' && confirmDel) {
    return (
      <Sheet onClose={() => setConfirmDel(false)} labelledBy="gdel-h">
        <SheetTop id="gdel-h" title={`Xoá thư mục "${edit.group.name}"?`} onClose={() => setConfirmDel(false)} />
        <p>{edit.count > 0 ? `${edit.count} khoản bên trong cũng bị xoá. ` : ''}Có thể hoàn tác trong 5 giây.</p>
        <button
          class="btn danger"
          onClick={() => {
            deleteGroup(month, edit.group.id);
            onClose();
          }}
        >
          Xoá thư mục
        </button>
        <button class="btn gray" data-autofocus onClick={() => setConfirmDel(false)}>
          Giữ lại
        </button>
      </Sheet>
    );
  }
  return (
    <Sheet onClose={onClose} labelledBy="group-h">
      <SheetTop id="group-h" title={edit.mode === 'new' ? `Thư mục ${sectionName} mới` : 'Sửa thư mục'} onClose={onClose} />
      <form class="stack" onSubmit={save} style={{ gap: '16px' }}>
        <label class="sr-only" for="group-name">
          Tên thư mục
        </label>
        <input
          id="group-name"
          class="field"
          type="text"
          data-autofocus
          autocomplete="off"
          placeholder={sectionName === 'Thu' ? 'vd: Các khoản thu cố định' : 'vd: Các khoản chi cố định'}
          value={name}
          onInput={(e) => setName(e.currentTarget.value)}
        />
        <button class="btn" type="submit" disabled={!name.trim()}>
          {edit.mode === 'new' ? 'Tạo thư mục' : 'Lưu'}
        </button>
        {edit.mode === 'edit' && !edit.last && (
          <button type="button" class="btn danger" onClick={() => setConfirmDel(true)}>
            Xoá thư mục
          </button>
        )}
      </form>
    </Sheet>
  );
}

/** Ô thêm khoản nhanh ở cuối mỗi thư mục. */
function GroupAdder({ s, month, group }: { s: AppState; month: MonthId; group: PlanGroup }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const p = text.trim() ? parseLine(text, { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases }) : null;
  const submit = (e: Event) => {
    e.preventDefault();
    if (!text.trim()) return;
    const r = addLine(month, group.section, text, undefined, group.id);
    if (!r.ok) return setErr(r.message);
    setText('');
    setErr(null);
  };
  const hint = err ?? (p ? (p.ok ? `${p.label} · ${p.isProduct ? `${fmtK(p.unitAmount)} × ${p.quantity} = ` : ''}${fmtK(p.amount)}` : p.message) : '');
  return (
    <form class="row group-add" onSubmit={submit}>
      <span class="plus" aria-hidden="true">
        <IconPlus />
      </span>
      <span class="grow">
        <input
          type="text"
          class="inline-field"
          aria-label={`Thêm khoản vào ${group.name}`}
          placeholder={group.section === 'income' ? 'Thêm khoản, vd dạy thêm 160x4' : 'Thêm khoản, vd xăng 130x4'}
          autocomplete="off"
          enterkeyhint="done"
          value={text}
          onInput={(e) => {
            setText(e.currentTarget.value);
            setErr(null);
          }}
        />
        {hint && (
          <span class={'s ' + (err || (p && !p.ok) ? 'red' : 'gold')} aria-live="polite">
            {hint}
          </span>
        )}
      </span>
    </form>
  );
}

export function PlanTab({ s, month, onMonth, onEdit, onPaste, onClose }: Props) {
  const items = s.months[month]?.items ?? [];
  const groups = monthGroups(s, month);
  const prev = addMonths(month, -1);
  const prevItems = s.months[prev]?.items ?? [];
  const sum = summaryOf(s, month);
  const [groupEdit, setGroupEdit] = useState<GroupEdit | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const rem = items.find((i) => i.isRemainder);
  const cutTotal = sum.cuts.reduce((a, c) => a + c.amount, 0);
  const closed = s.closedMonths[month];
  const itemsOf = (g: PlanGroup) => items.filter((i) => groupIdOf(i, groups) === g.id);
  const total = (xs: PlanItem[]) => xs.reduce((a, i) => a + i.amount, 0);

  const line = (it: PlanItem, right?: preact.ComponentChildren, sub?: string) => (
    <button key={it.id} class="row" onClick={() => onEdit(it.id)} aria-label={`${it.label}, ${fmtK(it.amount)}. Sửa`}>
      <span class="grow">
        <span class="t">
          {it.label}
          <Tags it={it} />
        </span>
        {sub && <span class="s">{sub}</span>}
      </span>
      {right ?? <NoteNum v={it.amount} class="amt math" />}
    </button>
  );

  const sectionBlock = (section: 'income' | 'expense') => {
    const gs = groups.filter((g) => g.section === section);
    const verb = section === 'income' ? 'nhận' : 'chi';
    return (
      <>
        <h2 class="section-h">
          <span>{section === 'income' ? 'Khoản thu' : 'Khoản chi'}</span>
          <span class={'section-total ' + section}>
            <NoteNum v={section === 'income' ? sum.income : sum.expense} class="num" />k
          </span>
        </h2>
        {gs.map((g) => {
          const xs = itemsOf(g);
          const open = !collapsed[g.id];
          const bodyId = `folder-${g.id}`;
          return (
            <section class={'folder' + (open ? ' open' : '')} key={g.id} aria-label={g.name}>
              <div class="folder-head">
                <button class="folder-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setCollapsed((c) => ({ ...c, [g.id]: open }))}>
                  <span class={'folder-icon ' + section} aria-hidden="true">
                    <IconFolder />
                  </span>
                  <span class="folder-body">
                    <span class="folder-name">{g.name}</span>
                    <span class="folder-meta">
                      {xs.length} khoản · <NoteNum v={total(xs)} class="math" />k
                    </span>
                  </span>
                  <span class={'folder-chev' + (open ? ' open' : '')} aria-hidden="true">
                    <IconChevron size={18} />
                  </span>
                </button>
                <button class="folder-act" aria-label={`Sửa thư mục ${g.name}`} onClick={() => setGroupEdit({ mode: 'edit', group: g, count: xs.length, last: gs.length <= 1 })}>
                  <IconPencil />
                </button>
              </div>
              {open && (
                <div class="folder-list" id={bodyId}>
                  {xs.map((it) => line(it, undefined, timesText(it, verb)))}
                  <GroupAdder s={s} month={month} group={g} />
                </div>
              )}
            </section>
          );
        })}
        <button class="text-btn add-folder" onClick={() => setGroupEdit({ mode: 'new', section })}>
          <IconPlus /> Thêm thư mục {section === 'income' ? 'thu' : 'chi'}
        </button>
      </>
    );
  };

  return (
    <main class="screen" style={{ paddingTop: 0 }} aria-labelledby="plan-h">
      <div class="summary">
        <div class="navbar" style={{ padding: '0 4px 6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', marginLeft: '-8px' }}>
            <button class="icon-btn" aria-label={`Tháng ${monthNum(prev)}`} onClick={() => onMonth(prev)}>
              <IconChevron left />
            </button>
            <h1 id="plan-h" style={{ margin: 0, fontSize: '1.0625rem', fontWeight: 600 }} aria-label={monthTitle(month)}>
              Tháng {monthNum(month)} <span class="l2" style={{ fontWeight: 400 }}>{month.slice(0, 4)}</span>
            </h1>
            <button class="icon-btn" aria-label={`Tháng ${monthNum(addMonths(month, 1))}`} onClick={() => onMonth(addMonths(month, 1))}>
              <IconChevron />
            </button>
          </div>
          <div style={{ display: 'flex', gap: '4px' }}>
            <button class="text-btn" onClick={onPaste}>
              Dán
            </button>
            {items.length > 0 && (
              <button class="text-btn" style={{ fontWeight: 600 }} onClick={onClose}>
                {closed ? 'Đã chốt' : 'Chốt tháng'}
              </button>
            )}
          </div>
        </div>
        {items.length > 0 && (
          <div class="summary-card" aria-label="Tóm tắt tháng">
            <div>
              <div class="k">Thu</div>
              <div class="v green">{fmtK(sum.income)}</div>
            </div>
            <div>
              <div class="k">Chi</div>
              <div class="v">{fmtK(sum.expense)}</div>
            </div>
            <div>
              <div class="k">Còn lại</div>
              <div class={'v ' + (sum.surplus < 0 ? 'red' : 'gold')}>{fmtK(sum.surplus)}</div>
            </div>
            <div class="flow">
              {rem ? (
                <>
                  <span>Hứng dư</span>
                  <b>{fmtK(Math.max(0, sum.remainder))}</b>
                  <span aria-hidden="true">→</span>
                  <span>Quỹ</span>
                  <b>{fmtK(sum.split.buffer)}</b>
                  <span aria-hidden="true">/</span>
                  <span>{rem.label}</span>
                  <b>{fmtK(sum.split.stocks)}</b>
                </>
              ) : (
                <span>Chưa có khoản hứng phần còn lại</span>
              )}
              {cutTotal > 0 && <span class="red" style={{ width: '100%' }}>Đã tự cắt giảm {fmtK(cutTotal)} vì chi vượt thu</span>}
            </div>
          </div>
        )}
      </div>

      {items.length === 0 && prevItems.length > 0 && (
        <div class="stack" style={{ padding: '0 16px 8px' }}>
          <button class="btn" onClick={() => copyFromMonth(prev, month)}>
            Chép từ tháng {monthNum(prev)}
          </button>
        </div>
      )}

      {sectionBlock('income')}
      {sectionBlock('expense')}

      {items.length > 0 && (
        <section class="group">
          <h2 class="group-h">
            <span>Quỹ & Đầu tư</span>
          </h2>
          <div class="card">
            {rem ? (
              <>
                <button class="row" onClick={() => onEdit(rem.id)}>
                  <span class="grow">
                    <span class="t">Quỹ dự phòng</span>
                    <span class="s">{sum.split.buffer > 0 ? `${s.settings.bufferPct}% phần dư tới khi đủ mục tiêu` : 'Đã đủ mục tiêu'}</span>
                  </span>
                  <NoteNum v={sum.split.buffer} class="amt math" />
                </button>
                {line(rem, <NoteNum v={sum.split.stocks} class="amt math" />, 'Nhận phần còn lại, chuyển cuối cùng')}
              </>
            ) : (
              <button class="row" onClick={() => addLine(month, 'allocation', 'Chứng khoán 0')}>
                <span class="grow">
                  <span class="t">Chưa chia phần còn lại</span>
                  <span class="s blue">Chạm để thêm khoản hứng dư (Chứng khoán)</span>
                </span>
                <NoteNum v={sum.remainder} class="amt math" />
              </button>
            )}
          </div>
          {sum.remainder < 0 && <p class="group-f red">Chi vượt thu {fmtK(-sum.remainder)}.</p>}
        </section>
      )}

      {groupEdit && <GroupSheet month={month} edit={groupEdit} onClose={() => setGroupEdit(null)} />}
    </main>
  );
}
