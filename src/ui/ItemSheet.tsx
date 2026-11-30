import { useState } from 'preact/hooks';
import type { MonthId } from '../core/dates';
import { WEEKDAY_LONG } from '../core/dates';
import { fmtK } from '../core/money';
import { parseLine } from '../core/parser/line';
import type { CutKey, DateRule, PlanItem, Priority, Section } from '../core/types';
import { updateItem, type AppState } from '../app/state';
import { CloseButton, Sheet } from './common';

interface Props {
  s: AppState;
  month: MonthId;
  item: PlanItem;
  onClose: () => void;
  onDelete: (it: PlanItem) => void;
}

type DateKind = DateRule['kind'];

export function ItemSheet({ s, month, item, onClose, onDelete }: Props) {
  const [text, setText] = useState(item.sourceText);
  const [section, setSection] = useState<Section>(item.section);
  const [kind, setKind] = useState<DateKind>(item.dateRule.kind);
  const [day, setDay] = useState(item.dateRule.kind === 'day' ? item.dateRule.day : 1);
  const [wd, setWd] = useState(item.dateRule.kind === 'weekly' ? item.dateRule.weekday : 1);
  const [grace, setGrace] = useState(item.graceDays);
  const [priority, setPriority] = useState<Priority>(item.priority);
  const [autopay, setAutopay] = useState(item.autopay);
  const [account, setAccount] = useState(item.account ?? '');
  const [fx, setFx] = useState(item.fxBufferPct);
  const [isRem, setIsRem] = useState(item.isRemainder);
  const [cut, setCut] = useState<CutKey | ''>(item.cutKey ?? '');
  const [confirmDel, setConfirmDel] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const p = parseLine(text, { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases });

  const save = (e: Event) => {
    e.preventDefault();
    const dateRule: DateRule =
      kind === 'day' ? { kind, day: Math.min(31, Math.max(1, day || 1)) } : kind === 'weekly' ? { kind, weekday: wd } : { kind };
    const patch: Partial<PlanItem> = {
      sourceText: text.trim(),
      section,
      dateRule: section === 'allocation' ? { kind: 'none' } : dateRule,
      graceDays: section === 'income' ? Math.max(0, grace || 0) : 0,
      priority: section === 'allocation' ? (isRem ? 3 : 2) : section === 'income' ? 0 : priority,
      autopay: section === 'expense' && autopay,
      account: account.trim() || undefined,
      fxBufferPct: section === 'expense' ? Math.max(0, fx || 0) : 0,
      isRemainder: section === 'allocation' && isRem,
      cutKey: section === 'allocation' ? (isRem ? 'stocks' : cut || undefined) : undefined,
      dateIsGuess: false,
    };
    const e2 = updateItem(month, item.id, patch);
    if (e2) return setErr(e2);
    onClose();
  };

  if (confirmDel) {
    return (
      <Sheet onClose={() => setConfirmDel(false)} labelledBy="del-h">
        <h1 id="del-h" style={{ margin: '4px 0 0', fontSize: '1.25rem' }}>
          Xoá dòng "{item.sourceText}"?
        </h1>
        <p>Dòng này sẽ biến mất khỏi kế hoạch tháng. Bạn có thể hoàn tác ngay sau khi xoá.</p>
        <button class="btn danger" onClick={() => onDelete(item)}>
          Xoá dòng
        </button>
        <button class="btn secondary" data-autofocus onClick={() => setConfirmDel(false)}>
          Giữ lại
        </button>
      </Sheet>
    );
  }

  return (
    <Sheet onClose={onClose} labelledBy="item-h">
      <div class="sheet-top">
        <h1 id="item-h">Sửa dòng</h1>
        <CloseButton onClick={onClose} />
      </div>
      <form class="stack" onSubmit={save} style={{ gap: '14px' }}>
        <div>
          <label class="sr-only" for="it-text">
            Nội dung dòng
          </label>
          <input
            id="it-text"
            class="field"
            value={text}
            autocomplete="off"
            onInput={(e) => {
              setText(e.currentTarget.value);
              setErr(null);
            }}
          />
          <p class={'preview' + (!p.ok || err ? ' err' : '')} aria-live="polite">
            {err ?? (p.ok ? `${p.label} · ${p.isProduct ? `${fmtK(p.unitAmount)} × ${p.quantity} = ` : ''}${fmtK(p.amount)}` : p.message)}
          </p>
        </div>

        <div class="seg" role="group" aria-label="Nhóm">
          {(
            [
              ['income', 'Thu'],
              ['expense', 'Chi'],
              ['allocation', 'Chia'],
            ] as [Section, string][]
          ).map(([k, l]) => (
            <button type="button" key={k} aria-pressed={section === k} onClick={() => setSection(k)}>
              {l}
            </button>
          ))}
        </div>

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
            {kind === 'weekly' && <p class="hint">Mỗi lần = đơn giá; số lần = số sau dấu ×.</p>}
            {kind === 'day' && <p class="hint">Ngày 29–31 ở tháng ngắn tính là ngày cuối tháng.</p>}
            {section === 'income' && kind !== 'none' && (
              <>
                <label class="form-row">
                  <span>Có thể về trễ (ngày)</span>
                  <input type="number" inputMode="numeric" min={0} max={30} value={grace} onInput={(e) => setGrace(Number(e.currentTarget.value))} />
                </label>
                <p class="hint">Chế độ Thận trọng tính như tiền về muộn nhất.</p>
              </>
            )}
            {kind === 'none' && <p class="hint">Không có ngày thì khoản này không được tính vào lịch và tiền tiêu được.</p>}
          </div>
        )}

        {section === 'expense' && (
          <div class="card">
            <label class="form-row">
              <span>Mức ưu tiên</span>
              <select value={priority} onChange={(e) => setPriority(Number(e.currentTarget.value) as Priority)}>
                <option value={0}>Bắt buộc, có hạn</option>
                <option value={1}>Thiết yếu</option>
              </select>
            </label>
            <label class="form-row">
              <span>Tự trừ thẻ</span>
              <input type="checkbox" checked={autopay} onChange={(e) => setAutopay(e.currentTarget.checked)} />
            </label>
            <label class="form-row">
              <span>Ví hoặc thẻ trừ</span>
              <input type="text" placeholder="vd: Thẻ Visa" value={account} onInput={(e) => setAccount(e.currentTarget.value)} />
            </label>
            <label class="form-row">
              <span>Đệm tỷ giá (%)</span>
              <input type="number" inputMode="decimal" min={0} max={20} step={0.5} value={fx} onInput={(e) => setFx(Number(e.currentTarget.value))} />
            </label>
            <p class="hint">Dùng cho khoản trả bằng USD, vd Claude: giữ thêm 3% phòng tỷ giá và phí thẻ.</p>
          </div>
        )}

        {section === 'allocation' && (
          <div class="card">
            <label class="form-row">
              <span>Nhận phần còn lại</span>
              <input type="checkbox" checked={isRem} onChange={(e) => setIsRem(e.currentTarget.checked)} />
            </label>
            {isRem ? (
              <p class="hint">Phần còn lại chia đôi với quỹ dự phòng cho tới khi quỹ đủ mục tiêu, sau đó về hết khoản này.</p>
            ) : (
              <label class="form-row">
                <span>Khi hụt tiền</span>
                <select value={cut} onChange={(e) => setCut(e.currentTarget.value as CutKey | '')}>
                  <option value="partner">Cắt như người yêu</option>
                  <option value="fun">Cắt như đi chơi</option>
                  <option value="stocks">Cắt như chứng khoán</option>
                  <option value="">Cắt sau cùng</option>
                </select>
              </label>
            )}
          </div>
        )}

        <button class="btn" type="submit" disabled={!p.ok}>
          Lưu
        </button>
        <button type="button" class="link-btn" style={{ color: 'var(--warn-ink)', alignSelf: 'center' }} onClick={() => setConfirmDel(true)}>
          Xoá dòng
        </button>
      </form>
    </Sheet>
  );
}
