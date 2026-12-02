import { useRef, useState } from 'preact/hooks';
import { addMonths, ddmm, monthNum, monthTitle, type ISODate, type MonthId } from '../core/dates';
import { fmtK, fold } from '../core/money';
import { groupIdOf } from '../core/plan';
import { DEFAULT_VIEW, isFiltered, SORT_LABELS, tagCounts, viewItems, type PlanViewOptions, type SortMode, type TagFilter } from '../core/planView';
import type { PlanGroup, PlanItem } from '../core/types';
import { addTag, deleteEntry, deleteTag, setItemTags, setQuickTags } from '../app/state';
import { ItemTagsSheet } from './ItemTagsSheet';
import { GROUP_EXPENSE_EXTRA } from '../core/plan';
import type { QuickExpense } from '../core/types';
import { effectiveItems, paidOf, paidOfItem, summaryOf } from '../app/derive';
import { ExpenseRow } from './ExpenseRow';
import { addGroup, addItem, addLine, copyFromMonth, deleteGroup, deleteItem, monthGroups, parseAmount, renameGroup, type AppState } from '../app/state';
import { IconChevron, IconFolder, IconPencil, IconPlus, IconTrash, NoteNum, Sheet, SheetTop } from './common';
import { IncomeRow, EntrySheet, type EntrySheetState } from './IncomeRow';
import { SessionControls, sessionSummary } from './SessionControls';

interface Props {
  s: AppState;
  t: ISODate;
  month: MonthId;
  onMonth: (m: MonthId) => void;
  onEdit: (id: string) => void;
  onPaste: () => void;
  onClose: () => void;
}

/**
 * Trạng thái xem của tab (thư mục thu gọn, khu buổi đang mở, lọc/sắp xếp) giữ trong phiên:
 * đổi sang Hôm nay/Lịch rồi quay lại không mất chỗ đang "chấm công". Không lưu vào dữ liệu.
 */
const mem: { collapsed: Record<string, boolean>; open: Record<string, boolean>; view: PlanViewOptions; tools: boolean } = { collapsed: {}, open: {}, view: DEFAULT_VIEW, tools: false };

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
  if (it.bySession) return sessionSummary(it, verb === 'nhận');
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

/** Ô thêm khoản ở cuối mỗi thư mục: tên và số tiền tách riêng, nút + để thêm. */
function GroupAdder({ month, group }: { month: MonthId; group: PlanGroup }) {
  const [name, setName] = useState('');
  const [amt, setAmt] = useState('');
  const [err, setErr] = useState<{ field: 'name' | 'amount'; message: string } | null>(null);
  const amtRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const p = amt.trim() ? parseAmount(amt) : null;
  const ready = !!name.trim() && !!p?.ok;
  const submit = (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return nameRef.current?.focus();
    if (!amt.trim()) return amtRef.current?.focus();
    const r = addItem(month, group.section, name, amt, group.id);
    if (!r.ok) return setErr({ field: r.field, message: r.message });
    setName('');
    setAmt('');
    setErr(null);
    nameRef.current?.focus();
  };
  const hint = err?.message ?? (p ? (p.ok ? (p.isProduct ? `${fmtK(p.unitAmount)} × ${p.quantity} = ${fmtK(p.amount)}` : fmtK(p.amount)) : p.message) : '');
  const income = group.section === 'income';
  return (
    <form class="group-add" onSubmit={submit} aria-label={`Thêm khoản vào ${group.name}`}>
      <div class="add-fields">
        <input
          ref={nameRef}
          type="text"
          class="add-input add-name"
          aria-label="Tên khoản"
          placeholder={income ? 'Tên, vd Lương' : 'Tên, vd Xăng'}
          autocomplete="off"
          enterkeyhint="next"
          value={name}
          aria-invalid={err?.field === 'name'}
          onInput={(e) => {
            setName(e.currentTarget.value);
            setErr(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              amtRef.current?.focus();
            }
          }}
        />
        <input
          ref={amtRef}
          type="text"
          inputMode="text"
          class="add-input add-amt num"
          aria-label="Số tiền (nghìn đồng), vd 45, 35k, 130x4"
          placeholder={income ? '160x4' : '130x4'}
          autocomplete="off"
          autocapitalize="off"
          enterkeyhint="done"
          value={amt}
          aria-invalid={err?.field === 'amount' || (p ? !p.ok : false)}
          onInput={(e) => {
            setAmt(e.currentTarget.value);
            setErr(null);
          }}
        />
        <button type="submit" class={'add-btn' + (ready ? ' ready' : '')} aria-label="Thêm khoản">
          <IconPlus />
        </button>
      </div>
      {hint && (
        <span class={'add-hint ' + (err || (p && !p.ok) ? 'red' : 'gold')} aria-live="polite">
          {hint}
        </span>
      )}
    </form>
  );
}

export function PlanTab({ s, t, month, onMonth, onEdit, onPaste, onClose }: Props) {
  const raw = s.months[month]?.items ?? [];
  // Có số buổi thực tế (khoản theo buổi: tiền tự nhảy theo buổi đã ghi).
  const items = raw.length ? effectiveItems(s, month) : [];
  const groups = monthGroups(s, month);
  const prev = addMonths(month, -1);
  const prevItems = s.months[prev]?.items ?? [];
  const sum = summaryOf(s, month);
  const [groupEdit, setGroupEdit] = useState<GroupEdit | null>(null);
  const [collapsed, setCollapsedRaw] = useState(mem.collapsed);
  const [openEntries, setOpenRaw] = useState(mem.open);
  const [entrySheet, setEntrySheet] = useState<EntrySheetState | null>(null);
  const [view, setViewRaw] = useState(mem.view);
  const setCollapsed = (f: (c: Record<string, boolean>) => Record<string, boolean>) => setCollapsedRaw((c) => (mem.collapsed = f(c)));
  const setOpenEntries = (f: (c: Record<string, boolean>) => Record<string, boolean>) => setOpenRaw((c) => (mem.open = f(c)));
  const setView = (f: PlanViewOptions | ((v: PlanViewOptions) => PlanViewOptions)) => setViewRaw((v) => (mem.view = typeof f === 'function' ? f(v) : f));
  const filtered = isFiltered(view);
  // Chỉ đếm khoản nằm trong thư mục Thu/Chi (khoản hứng dư ở mục Đầu tư không bị lọc).
  const counts = tagCounts(items.filter((i) => i.section !== 'allocation'), groups, s.tags.map((x) => x.id));
  for (const tg of s.tags) counts[tg.id] = (counts[tg.id] ?? 0) + s.ledger.filter((e) => e.kind === 'expense' && e.monthId === month && e.tags?.includes(tg.id)).length;
  counts.all += s.ledger.filter((e) => e.kind === 'expense' && e.monthId === month).length;
  const [manageTags, setManageTags] = useState(false);
  const [toolsOpen, setToolsOpenRaw] = useState(mem.tools);
  const setToolsOpen = (v: boolean) => setToolsOpenRaw((mem.tools = v));
  const [tagQuery, setTagQuery] = useState('');
  const [tagSheet, setTagSheet] = useState<{ kind: 'item' | 'quick'; id: string } | null>(null);
  const [newTag, setNewTag] = useState('');
  let shownTotal = 0;

  const rem = items.find((i) => i.isRemainder);
  const cutTotal = sum.cuts.reduce((a, c) => a + c.amount, 0);
  const closed = s.closedMonths[month];
  const itemsOf = (g: PlanGroup) => viewItems(items.filter((i) => groupIdOf(i, groups) === g.id), groups, view);
  const allOf = (g: PlanGroup) => items.filter((i) => groupIdOf(i, groups) === g.id).length;
  const paidSum = (xs: PlanItem[]) => xs.reduce((a, i) => a + paidOfItem(s, month, i.id), 0);

  const line = (it: PlanItem, right?: preact.ComponentChildren, sub?: string, deletable = false) => {
    const row = (
      <button key={deletable ? undefined : it.id} class="row" onClick={() => onEdit(it.id)} aria-label={`${it.label}, ${fmtK(it.amount)}. Sửa`}>
        <span class="grow">
          <span class="t">
            {it.label}
            <Tags it={it} />
          </span>
          {sub && <span class="s">{sub}</span>}
        </span>
        {right ?? (
          <span class="amt-cell">
            <NoteNum v={it.amount} class="amt math" />
            <span class="unit">k</span>
          </span>
        )}
      </button>
    );
    if (!deletable) return row;
    return (
      <div class="row-wrap item-row" key={it.id}>
        {row}
        {it.bySession && <SessionControls item={it} month={month} t={t} />}
        <button class="row-del" aria-label={`Xoá ${it.label}`} onClick={() => deleteItem(month, it)}>
          <IconTrash />
        </button>
      </div>
    );
  };

  /** Các khoản chi nhanh của tháng; chưa chọn mục (hoặc mục đã xoá) thì xếp vào "Các khoản chi tiêu thêm" / mục chi đầu tiên. */
  const expGroups = groups.filter((g) => g.section === 'expense');
  const fallbackGroup = (expGroups.find((g) => g.id === GROUP_EXPENSE_EXTRA) ?? expGroups[0])?.id;
  const monthQuick = s.ledger.filter((e): e is QuickExpense => e.kind === 'expense' && e.monthId === month);
  const allQuickOf = (g: PlanGroup): QuickExpense[] => monthQuick.filter((e) => (expGroups.some((x) => x.id === e.groupId) ? e.groupId === g.id : g.id === fallbackGroup));
  const quickOf = (g: PlanGroup): QuickExpense[] =>
    allQuickOf(g)
      .filter((e) => view.tag === 'all' || (view.tag.startsWith('tag:') && !!e.tags?.includes(view.tag)));
  const quickSum = (qs: QuickExpense[]) => qs.reduce((a, e) => a + e.amount, 0);
  const nameOf = (id: string) => s.tags.find((x) => x.id === id)?.name ?? id.replace(/^tag:/, '');
  const nhanRow = (label: string, tags: readonly string[], remove: (names: string[]) => void, open: () => void) => (
    <div class="item-nhan">
      {tags.map((id) => (
        <span class="nhan-chip" key={id}>
          {nameOf(id)}
          <button type="button" aria-label={`Gỡ nhãn ${nameOf(id)} khỏi ${label}`} onClick={() => remove(tags.filter((x) => x !== id).map(nameOf))}>
            ×
          </button>
        </span>
      ))}
      <button type="button" class="nhan-plus" onClick={open}>
        + Nhãn
      </button>
    </div>
  );
  const nhanLine = (it: PlanItem) => nhanRow(it.label, it.tags ?? [], (names) => setItemTags(month, it.id, names), () => setTagSheet({ kind: 'item', id: it.id }));
  const quickNhan = (e: QuickExpense) => nhanRow(e.label, e.tags ?? [], (names) => setQuickTags(e.id, names), () => setTagSheet({ kind: 'quick', id: e.id }));

  const sectionBlock = (section: 'income' | 'expense') => {
    const gs = groups.filter((g) => g.section === section);
    const verb = section === 'income' ? 'nhận' : 'chi';
    const secKey = 'sec:' + section;
    const secClosed = !filtered && !!collapsed[secKey];
    return (
      <>
        <h2 class="section-h">
          <button
            type="button"
            class="section-toggle"
            aria-expanded={!secClosed}
            aria-disabled={filtered || undefined}
            onClick={() => !filtered && setCollapsed((c) => ({ ...c, [secKey]: !secClosed }))}
          >
            <span class={'folder-chev' + (secClosed ? '' : ' open')} aria-hidden="true">
              <IconChevron size={18} />
            </span>
            <span>{section === 'income' ? 'Khoản thu' : 'Khoản chi'}</span>
          </button>
          <span class={'section-total ' + section}>
            <NoteNum v={section === 'income' ? paidOf(s, month, 'income') : paidOf(s, month, 'expense')} class="num" />k
          </span>
        </h2>
        {!secClosed && gs.map((g) => {
          const xs = itemsOf(g);
          const qs = section === 'expense' ? quickOf(g) : [];
          shownTotal += xs.length + qs.length;
          if (filtered && xs.length + qs.length === 0) return null;
          const open = filtered || collapsed[g.id] === false;
          const bodyId = `folder-${g.id}`;
          return (
            <section class={'folder' + (open ? ' open' : '')} key={g.id} aria-label={g.name}>
              <div class="folder-head">
                <button class="folder-toggle" aria-expanded={open} aria-controls={bodyId} aria-disabled={filtered || undefined} onClick={() => !filtered && setCollapsed((c) => ({ ...c, [g.id]: open }))}>
                  <span class={'folder-icon ' + section} aria-hidden="true">
                    <IconFolder />
                  </span>
                  <span class="folder-body">
                    <span class="folder-name">{g.name}</span>
                    <span class="folder-meta">
                      {filtered ? `${xs.length + qs.length}/${allOf(g) + allQuickOf(g).length}` : xs.length + qs.length} khoản · <NoteNum v={paidSum(xs) + quickSum(qs)} class="math" />k
                    </span>
                  </span>
                  <span class={'folder-chev' + (open ? ' open' : '')} aria-hidden="true">
                    <IconChevron size={18} />
                  </span>
                </button>
                <button class="folder-act" aria-label={`Sửa thư mục ${g.name}`} onClick={() => setGroupEdit({ mode: 'edit', group: g, count: allOf(g), last: gs.length <= 1 })}>
                  <IconPencil />
                </button>
              </div>
              {open && (
                <div class="folder-list" id={bodyId}>
                  {xs.map((it) =>
                    section === 'income' ? (
                      <IncomeRow
                        key={it.id}
                        s={s}
                        it={it}
                        month={month}
                        t={t}
                        sub={timesText(it, verb)}
                        open={!!openEntries[`${month}:${it.id}`]}
                        onOpen={(v) => setOpenEntries((o) => ({ ...o, [`${month}:${it.id}`]: v }))}
                        onEdit={() => onEdit(it.id)}
                        onDelete={() => deleteItem(month, it)}
                        onSheet={setEntrySheet}
                        tags={<Tags it={it} />}
                        below={nhanLine(it)}
                      />
                    ) : (
                      <ExpenseRow
                        key={it.id}
                        s={s}
                        it={it}
                        month={month}
                        t={t}
                        sub={timesText(it, verb)}
                        tags={<Tags it={it} />}
                        below={nhanLine(it)}
                        extra={it.bySession ? <SessionControls item={it} month={month} t={t} /> : undefined}
                        onEdit={() => onEdit(it.id)}
                        onDelete={() => deleteItem(month, it)}
                      />
                    ),
                  )}
                  {qs.map((e) => (
                    <div key={e.id}>
                    <div class="row-wrap item-row quick-row">
                      <div class="row">
                        <span class="grow">
                          <span class="t">
                            {e.label}
                            <span class="tag">chi nhanh</span>
                          </span>
                          <span class="s">{ddmm(e.date)}</span>
                        </span>
                        <span class="amt-cell">
                          <NoteNum v={e.amount} class="amt math" />
                          <span class="unit">k</span>
                        </span>
                      </div>
                      <button class="row-del" aria-label={`Xoá ${e.label} ${fmtK(e.amount)}`} onClick={() => deleteEntry(e.id)}>
                        <IconTrash />
                      </button>
                    </div>
                    {quickNhan(e)}
                    </div>
                  ))}
                  {!filtered && <GroupAdder month={month} group={g} />}
                </div>
              )}
            </section>
          );
        })}
        {!filtered && !secClosed && (
          <button class="text-btn add-folder" onClick={() => setGroupEdit({ mode: 'new', section })}>
            <IconPlus /> Thêm thư mục {section === 'income' ? 'thu' : 'chi'}
          </button>
        )}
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
              <div class="k">Thu đã nhận</div>
              <div class="v green">{fmtK(paidOf(s, month, 'income'))}</div>
              <div class="k">kế hoạch {fmtK(sum.income)}</div>
            </div>
            <div>
              <div class="k">Chi đã trả</div>
              <div class="v">{fmtK(paidOf(s, month, 'expense'))}</div>
              <div class="k">kế hoạch {fmtK(sum.expense)}</div>
            </div>
            <div>
              <div class="k">Tài sản</div>
              <div class={'v ' + (s.balance < 0 ? 'red' : 'gold')}>{fmtK(s.balance)}</div>
            </div>
            <div class="flow">
              {rem ? (
                <>
                  <span>Hứng dư</span>
                  <b>{fmtK(Math.max(0, sum.remainder))}</b>
                  <span aria-hidden="true">→</span>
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

      {items.length > 0 && (
        <div class="plan-tools">
          <div class="plan-tools-row">
            <button type="button" class={'filter-toggle' + (filtered ? ' on' : '')} aria-expanded={toolsOpen} aria-controls="plan-filter-panel" onClick={() => setToolsOpen(!toolsOpen)}>
              <span class={'folder-chev' + (toolsOpen ? ' open' : '')} aria-hidden="true">
                <IconChevron size={16} />
              </span>
              Lọc
              {filtered && <span class="filter-now">{view.tag.startsWith('tag:') ? (s.tags.find((x) => x.id === view.tag)?.name ?? '') : ''}</span>}
            </button>
            <label class="plan-sort">
              <span class="sr-only">Sắp xếp</span>
              <select aria-label="Sắp xếp" value={view.sort} onChange={(e) => setView((v) => ({ ...v, sort: e.currentTarget.value as SortMode }))}>
                {(Object.keys(SORT_LABELS) as SortMode[]).map((k) => (
                  <option key={k} value={k}>
                    {SORT_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {toolsOpen && (
            <div id="plan-filter-panel" class="filter-panel">
              <input class="field filter-search" type="search" placeholder="Tìm nhãn" aria-label="Tìm nhãn" autocomplete="off" value={tagQuery} onInput={(e) => setTagQuery(e.currentTarget.value)} />
              <div class="chips chips-scroll" role="group" aria-label="Lọc khoản">
                <button type="button" class="chip" aria-pressed={view.tag === 'all'} onClick={() => setView((v) => ({ ...v, tag: 'all' }))}>
                  Tất cả
                  <span class="chip-n num">{counts.all}</span>
                </button>
                {s.tags
                  .filter((tg) => !tagQuery.trim() || fold(tg.name).includes(fold(tagQuery.trim())))
                  .map((tg) => (
                    <span class="chip-group" key={tg.id}>
                      <button type="button" class="chip" aria-pressed={view.tag === tg.id} onClick={() => setView((v) => ({ ...v, tag: tg.id as TagFilter }))}>
                        {tg.name}
                        <span class="chip-n num">{counts[tg.id] ?? 0}</span>
                      </button>
                      <button
                        type="button"
                        class="chip-x"
                        aria-label={`Xoá nhãn ${tg.name}`}
                        onClick={() => {
                          if (view.tag === tg.id) setView((v) => ({ ...v, tag: 'all' }));
                          deleteTag(tg.id);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                <button type="button" class="chip" onClick={() => setManageTags(true)}>
                  + Nhãn
                </button>
              </div>
              {filtered && (
                <button type="button" class="text-btn" style={{ minHeight: '44px' }} onClick={() => setView({ ...DEFAULT_VIEW, sort: view.sort })}>
                  Xoá bộ lọc
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {manageTags && (
        <Sheet onClose={() => setManageTags(false)} labelledBy="tags-h">
          <SheetTop id="tags-h" title="Nhãn" onClose={() => setManageTags(false)} />
          <form
            class="nhan-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (addTag(newTag)) setNewTag('');
            }}
          >
            <input class="field" placeholder="Nhãn mới, vd ăn-uống" value={newTag} autocomplete="off" data-autofocus onInput={(e) => setNewTag(e.currentTarget.value)} />
            <button class="btn" type="submit" style={{ width: 'auto', padding: '0 18px' }} disabled={!newTag.trim()}>
              Tạo
            </button>
          </form>
          <p class="group-f">Gắn nhãn cho khoản: chạm vào khoản → mục Nhãn. Chi nhanh: gõ thêm #nhãn.</p>
          <div class="card">
            {s.tags.length === 0 && <p class="hint" style={{ padding: '12px' }}>Chưa có nhãn nào.</p>}
            {s.tags.map((tg) => (
              <div class="row" key={tg.id}>
                <span class="grow">
                  <span class="t">{tg.name}</span>
                  <span class="s">{counts[tg.id] ?? 0} khoản trong tháng này</span>
                </span>
                <button class="row-del" aria-label={`Xoá nhãn ${tg.name}`} onClick={() => {
                    if (view.tag === tg.id) setView((v) => ({ ...v, tag: 'all' }));
                    deleteTag(tg.id);
                  }}>
                  <IconTrash />
                </button>
              </div>
            ))}
          </div>
        </Sheet>
      )}

      {tagSheet && (() => {
        const close = () => setTagSheet(null);
        if (tagSheet.kind === 'item') {
          const it = items.find((i) => i.id === tagSheet.id);
          return it ? <ItemTagsSheet s={s} title={`Nhãn: ${it.label}`} current={it.tags ?? []} onChange={(names) => setItemTags(month, it.id, names)} onClose={close} /> : null;
        }
        const q = monthQuick.find((e) => e.id === tagSheet.id);
        return q ? <ItemTagsSheet s={s} title={`Nhãn: ${q.label}`} current={q.tags ?? []} onChange={(names) => setQuickTags(q.id, names)} onClose={close} /> : null;
      })()}

      {sectionBlock('income')}
      {sectionBlock('expense')}
      {filtered && items.length > 0 && shownTotal === 0 && <p class="group-f" style={{ textAlign: 'center' }}>Không có khoản nào khớp bộ lọc.</p>}

      {items.length > 0 && (
        <section class="group">
          <h2 class="group-h">
            <span>Đầu tư</span>
          </h2>
          <div class="card">
            {rem ? (
              <>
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

      {entrySheet && <EntrySheet state={entrySheet} t={t} onClose={() => setEntrySheet(null)} />}
      {groupEdit && <GroupSheet month={month} edit={groupEdit} onClose={() => setGroupEdit(null)} />}
    </main>
  );
}
