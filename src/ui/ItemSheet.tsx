import { useState } from 'preact/hooks';
import { WEEKDAY_LONG, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { composeSource, groupIdOf } from '../core/plan';
import type { DateRule, PlanItem, Priority, Section, WalletTag } from '../core/types';
import { entriesOfItem, entryStats } from '../core/entries';
import { MAX_SESSIONS_PER_ITEM, sessionsDoneMap } from '../core/sessions';
import { cleanTagName, tagIdOf } from '../core/tags';
import { addSession, monthGroups, removeSession, setItemTags, today, updateItem, type AppState } from '../app/state';
import { parseMoneyInput, Segmented, Sheet, SheetTop, toInput } from './common';

interface Props {
  s: AppState;
  month: MonthId;
  item: PlanItem;
  onClose: () => void;
  onDelete: (it: PlanItem) => void;
}

type DateKind = DateRule['kind'];

export function ItemSheet({ s, month, item, onClose, onDelete }: Props) {
  const groups = monthGroups(s, month);
  const intQty = (item.quantity >= 1 || (item.bySession && item.quantity === 0)) && Number.isInteger(item.quantity);
  const [label, setLabel] = useState(item.label);
  const [unitText, setUnitText] = useState(toInput(intQty ? item.unitAmount : item.amount));
  const [qty, setQty] = useState(intQty ? item.quantity : 1);
  const [bySession, setBySession] = useState(!!item.bySession);
  const [section, setSection] = useState<Section>(item.section);
  const [groupId, setGroupId] = useState(groupIdOf(item, groups) ?? '');
  const [kind, setKind] = useState<DateKind>(item.dateRule.kind);
  const [day, setDay] = useState(item.dateRule.kind === 'day' ? item.dateRule.day : 1);
  const [wd, setWd] = useState(item.dateRule.kind === 'weekly' ? item.dateRule.weekday : 1);
  const [grace, setGrace] = useState(item.graceDays);
  const [priority, setPriority] = useState<Priority>(item.priority);
  const [autopay, setAutopay] = useState(item.autopay);
  const [wallet, setWallet] = useState<WalletTag | ''>(item.wallet ?? '');
  const [account, setAccount] = useState(item.account ?? '');
  const [usd, setUsd] = useState(item.currency === 'USD');
  const [fx, setFx] = useState(item.fxBufferPct || (item.currency === 'USD' ? 3 : 0));
  const [names, setNames] = useState<string[]>(() => (item.tags ?? []).map((id) => s.tags.find((t) => t.id === id)?.name ?? id.replace(/^tag:/, '')));
  const [newTag, setNewTag] = useState('');
  const known = [...s.tags.map((t) => t.name), ...names.filter((n) => !s.tags.some((t) => t.name === n))];
  const hasName = (n: string) => names.some((x) => tagIdOf(x) === tagIdOf(n));
  const toggleName = (n: string) => setNames((xs) => (hasName(n) ? xs.filter((x) => tagIdOf(x) !== tagIdOf(n)) : [...xs, n]));
  const addNew = () => {
    const n = cleanTagName(newTag);
    if (n && !hasName(n)) setNames((xs) => [...xs, n]);
    setNewTag('');
  };
  const [confirmDel, setConfirmDel] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const unit = parseMoneyInput(unitText);
  // Theo buổi cho phép 0 buổi dự kiến: tiền chỉ xuất hiện khi bạn ghi buổi đã diễn ra.
  const sessionMode = section === 'expense' && bySession;
  const minQ = sessionMode ? 0 : 1;
  const q = sessionMode ? 0 : Math.max(minQ, Math.min(99, Number.isFinite(qty) ? Math.round(qty) : minQ));
  const done = sessionsDoneMap(s.sessions, month)[item.id] ?? 0;
  // Khoản thu đã ghi buổi: tiền thật = Σ buổi, số tiền ở đây chỉ là dự kiến (dễ nhầm nếu không nói rõ).
  const ent = item.section === 'income' ? entryStats(entriesOfItem(s.entries, item.id, month)) : null;
  const valid = unit !== null && unit >= 0 && label.trim().length > 0;
  const sectionGroups = groups.filter((g) => g.section === section);
  const gid = sectionGroups.some((g) => g.id === groupId) ? groupId : sectionGroups[0]?.id;

  const save = (e: Event) => {
    e.preventDefault();
    if (!valid || unit === null) return;
    const dateRule: DateRule =
      kind === 'day' ? { kind, day: Math.min(31, Math.max(1, Math.trunc(day) || 1)) } : kind === 'weekly' ? { kind, weekday: wd } : { kind };
    const exp = section === 'expense';
    const patch: Partial<PlanItem> = {
      label: label.trim(),
      unitAmount: unit,
      quantity: q,
      amount: unit * q,
      bySession: section === 'expense' && bySession,
      sourceText: composeSource(label.trim(), unit, q),
      groupId: section === 'allocation' ? undefined : gid,
      section,
      dateRule: section === 'allocation' ? { kind: 'none' } : dateRule,
      graceDays: section === 'income' ? Math.max(0, Math.trunc(grace) || 0) : 0,
      priority: section === 'allocation' ? 3 : section === 'income' ? 0 : priority,
      autopay: exp && autopay,
      wallet: wallet || undefined,
      account: account.trim() || undefined,
      currency: exp && usd ? 'USD' : 'VND',
      fxBufferPct: exp && usd ? Math.max(0, fx || 0) : 0,
      isRemainder: section === 'allocation',
      cutKey: section === 'allocation' ? 'stocks' : undefined,
      // Người dùng đã xem và lưu → coi như ngày thật.
      dateIsGuess: false,
    };
    const e2 = updateItem(month, item.id, patch, { parse: false });
    if (e2) return setErr(e2);
    const pending = cleanTagName(newTag);
    const finalNames = pending && !hasName(pending) ? [...names, pending] : names;
    const before = new Set(item.tags ?? []);
    const after = new Set(finalNames.map(tagIdOf));
    if (before.size !== after.size || [...after].some((id) => !before.has(id))) setItemTags(month, item.id, finalNames);
    onClose();
  };

  if (confirmDel) {
    return (
      <Sheet onClose={() => setConfirmDel(false)} labelledBy="del-h">
        <SheetTop id="del-h" title={`Xoá dòng "${item.sourceText}"?`} onClose={() => setConfirmDel(false)} />
        <p>Dòng này sẽ biến mất khỏi kế hoạch tháng. Có thể hoàn tác trong 5 giây.</p>
        <button class="btn danger" onClick={() => onDelete(item)}>
          Xoá dòng
        </button>
        <button class="btn gray" data-autofocus onClick={() => setConfirmDel(false)}>
          Giữ lại
        </button>
      </Sheet>
    );
  }

  return (
    <Sheet onClose={onClose} labelledBy="item-h">
      <SheetTop id="item-h" title="Sửa khoản" onClose={onClose} />
      <form class="stack" onSubmit={save} style={{ gap: '16px' }}>
        <div class="card">
          <label class="form-row">
            <span>Tên khoản</span>
            <input
              id="it-label"
              type="text"
              value={label}
              autocomplete="off"
              onInput={(e) => {
                setLabel(e.currentTarget.value);
                setErr(null);
              }}
            />
          </label>
          <label class="form-row">
            <span>Số tiền mỗi lần</span>
            <input type="text" inputMode="decimal" placeholder="vd 130 hoặc 1tr6" value={unitText} onInput={(e) => setUnitText(e.currentTarget.value)} />
          </label>
          {!sessionMode && (
          <div class="form-row">
            <span>{section === 'income' ? 'Số lần nhận' : 'Số lần chi'}</span>
            <span class="stepper" role="group" aria-label="Số lần">
              <button type="button" aria-label="Bớt 1" disabled={q <= minQ} onClick={() => setQty(q - 1)}>
                −
              </button>
              <input type="number" inputMode="numeric" min={minQ} max={99} value={q} aria-label="Số lượng" onInput={(e) => setQty(Number(e.currentTarget.value))} />
              <button type="button" aria-label="Thêm 1" disabled={q >= 99} onClick={() => setQty(q + 1)}>
                +
              </button>
            </span>
          </div>
          )}
          {section === 'expense' && (
            <label class="form-row">
              <span>Tính theo buổi</span>
              <input type="checkbox" class="switch" checked={bySession} onChange={(e) => setBySession(e.currentTarget.checked)} />
            </label>
          )}
          {section === 'expense' && bySession && item.bySession && (
            <div class="form-row">
              <span>Đã học tháng này</span>
              <span class="stepper" role="group" aria-label="Số buổi đã diễn ra">
                <button type="button" aria-label="Bỏ 1 buổi" disabled={done <= 0} onClick={() => removeSession(item.id, item.label, month)}>
                  −
                </button>
                <output aria-live="polite">{done}</output>
                <button type="button" aria-label="Ghi thêm 1 buổi" disabled={done >= MAX_SESSIONS_PER_ITEM} onClick={() => addSession(item.id, item.label, month, today())}>
                  +
                </button>
              </span>
            </div>
          )}
        </div>
        {section === 'expense' && bySession && (
          <p class="group-f" style={{ marginTop: '-8px' }}>
            {item.bySession
              ? 'Mỗi buổi đã diễn ra làm tiền của khoản tự tăng. Nếu số buổi thực tế nhiều hơn dự kiến, tiền tính theo số thực tế.'
              : 'Lưu lại để bắt đầu ghi từng buổi. Tiền sẽ tự tăng theo số buổi đã diễn ra.'}
          </p>
        )}
        {section === 'income' && ent && ent.count > 0 && (
          <p class="group-f" style={{ marginTop: '-8px' }}>
            Tháng này đã ghi {ent.count} buổi, tổng {fmtK(ent.total)}: tiền của khoản tính theo các buổi. Số ở trên là dự kiến, chỉ dùng khi chưa ghi buổi nào.
          </p>
        )}
        <p class={'preview' + (!valid || err ? ' err' : ' gold')} aria-live="polite" style={{ marginTop: '-8px', display: sessionMode && valid && !err ? 'none' : undefined }}>
          {err ?? (valid && unit !== null ? `${q > 1 ? `${fmtK(unit)} × ${q} = ` : ''}${fmtK(unit * q)}` : !label.trim() ? 'Thiếu tên khoản' : 'Số tiền chưa đúng')}
        </p>

        {section !== 'allocation' ? (
          <>
            <Segmented
              label="Nhóm"
              value={section}
              onChange={setSection}
              options={[
                ['income', 'Thu'],
                ['expense', 'Chi'],
              ]}
            />
            {sectionGroups.length > 0 && (
              <div class="card">
                <label class="form-row">
                  <span>Thư mục</span>
                  <select value={gid} style={{ width: "auto", maxWidth: "65%" }} onChange={(e) => setGroupId(e.currentTarget.value)}>
                    {sectionGroups.map((g) => (
                      <option value={g.id} key={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </>
        ) : null}

        {section !== 'allocation' && (
          <div class="card">
            <label class="form-row">
              <span>{section === 'income' ? 'Ngày tiền về' : 'Ngày đến hạn'}</span>
              <select value={kind} onChange={(e) => setKind(e.currentTarget.value as DateKind)}>
                <option value="day">Ngày trong tháng</option>
                <option value="weekly">Hằng tuần</option>
                <option value="last_day">Cuối tháng</option>
                <option value="none">Không có ngày</option>
              </select>
            </label>
            {kind === 'day' && (
              <label class="form-row">
                <span>Ngày</span>
                <input type="number" inputMode="numeric" min={1} max={31} value={day} onInput={(e) => setDay(Number(e.currentTarget.value))} />
              </label>
            )}
            {kind === 'weekly' && (
              <label class="form-row">
                <span>Vào</span>
                <select value={wd} onChange={(e) => setWd(Number(e.currentTarget.value))}>
                  {WEEKDAY_LONG.map((w, i) => (
                    <option value={i} key={i}>
                      {w}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {section === 'income' && kind !== 'none' && (
              <label class="form-row">
                <span>Có thể về trễ</span>
                <input type="number" inputMode="numeric" min={0} max={30} value={grace} onInput={(e) => setGrace(Number(e.currentTarget.value))} aria-label="Số ngày có thể về trễ" />
              </label>
            )}
            <p class="hint" style={{ paddingTop: '4px' }}>
              {kind === 'day'
                ? 'Ngày 29–31 ở tháng ngắn tính là ngày cuối tháng.'
                : kind === 'weekly'
                  ? 'Mỗi lần = đơn giá; số lần = số sau dấu ×.'
                  : kind === 'none'
                    ? 'Không có ngày thì khoản này không tính vào lịch và tiền tiêu được.'
                    : 'Tính vào ngày cuối cùng của tháng.'}
              {section === 'income' && kind !== 'none' ? ' Thận trọng tính như tiền về muộn nhất.' : ''}
            </p>
          </div>
        )}

        {section === 'expense' && (
          <div class="card">
            <label class="form-row">
              <span>Mức ưu tiên</span>
              <select value={priority} onChange={(e) => setPriority(Number(e.currentTarget.value) as Priority)}>
                <option value={0}>Bắt buộc</option>
                <option value={1}>Thiết yếu</option>
                <option value={2}>Không bắt buộc</option>
              </select>
            </label>
            <label class="form-row">
              <span>Thẻ tự trừ (Auto-pay)</span>
              <input type="checkbox" class="switch" checked={autopay} onChange={(e) => setAutopay(e.currentTarget.checked)} />
            </label>
            <label class="form-row">
              <span>Trả bằng USD</span>
              <input type="checkbox" class="switch" checked={usd} onChange={(e) => setUsd(e.currentTarget.checked)} />
            </label>
            {usd && (
              <label class="form-row">
                <span>Đệm tỷ giá + phí (%)</span>
                <input type="number" inputMode="decimal" min={0} max={20} step={0.5} value={fx} onInput={(e) => setFx(Number(e.currentTarget.value))} />
              </label>
            )}
          </div>
        )}

        {section !== 'allocation' && (
          <div class="card">
            <label class="form-row">
              <span>Ví</span>
              <select value={wallet} onChange={(e) => setWallet(e.currentTarget.value as WalletTag | '')}>
                <option value="">Không chọn</option>
                <option value="card">Thẻ</option>
                <option value="bank">Ngân hàng</option>
                <option value="cash">Tiền mặt</option>
              </select>
            </label>
            <label class="form-row">
              <span>Tên thẻ/ví</span>
              <input type="text" placeholder="vd: Visa" value={account} onInput={(e) => setAccount(e.currentTarget.value)} />
            </label>
          </div>
        )}

        {section !== 'allocation' && (
          <div class="card">
            <div class="form-row" style={{ display: 'block' }}>
              <span>Nhãn</span>
              <div class="chips" role="group" aria-label="Nhãn" style={{ marginTop: '8px' }}>
                {known.map((n) => (
                  <button type="button" class="chip" key={n} aria-pressed={hasName(n)} onClick={() => toggleName(n)}>
                    {n}
                  </button>
                ))}
              </div>
              <div class="nhan-add" style={{ marginTop: '8px' }}>
                <input
                  type="text"
                  class="field"
                  placeholder="Nhãn mới, vd ăn-uống"
                  value={newTag}
                  autocomplete="off"
                  onInput={(e) => setNewTag(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addNew();
                    }
                  }}
                />
                <button type="button" class="btn gray" style={{ width: 'auto', padding: '0 16px' }} onClick={addNew}>
                  Thêm
                </button>
              </div>
            </div>
          </div>
        )}

        {section === 'allocation' && (
          <p class="hint">Khoản này nhận toàn bộ phần còn lại sau Thu − Chi.</p>
        )}

        <button class="btn" type="submit" disabled={!valid}>
          Lưu
        </button>
        <button type="button" class="btn danger" onClick={() => setConfirmDel(true)}>
          Xoá dòng
        </button>
      </form>
    </Sheet>
  );
}
