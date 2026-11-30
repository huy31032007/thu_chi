import { useState } from 'preact/hooks';
import { WEEKDAY_LONG, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import { parseLine } from '../core/parser/line';
import type { CutKey, DateRule, PlanItem, Priority, Section, WalletTag } from '../core/types';
import { updateItem, type AppState } from '../app/state';
import { Segmented, Sheet, SheetTop } from './common';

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
  const [wallet, setWallet] = useState<WalletTag | ''>(item.wallet ?? '');
  const [account, setAccount] = useState(item.account ?? '');
  const [usd, setUsd] = useState(item.currency === 'USD');
  const [fx, setFx] = useState(item.fxBufferPct || (item.currency === 'USD' ? 3 : 0));
  const [isRem, setIsRem] = useState(item.isRemainder);
  const [cut, setCut] = useState<CutKey | ''>(item.cutKey ?? '');
  const [confirmDel, setConfirmDel] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const p = parseLine(text, { bareUnit: s.settings.bareUnit, aliases: s.settings.aliases });

  const save = (e: Event) => {
    e.preventDefault();
    const dateRule: DateRule =
      kind === 'day' ? { kind, day: Math.min(31, Math.max(1, Math.trunc(day) || 1)) } : kind === 'weekly' ? { kind, weekday: wd } : { kind };
    const exp = section === 'expense';
    const patch: Partial<PlanItem> = {
      sourceText: text.trim(),
      section,
      dateRule: section === 'allocation' ? { kind: 'none' } : dateRule,
      graceDays: section === 'income' ? Math.max(0, Math.trunc(grace) || 0) : 0,
      priority: section === 'allocation' ? (isRem ? 3 : 2) : section === 'income' ? 0 : priority,
      autopay: exp && autopay,
      wallet: wallet || undefined,
      account: account.trim() || undefined,
      currency: exp && usd ? 'USD' : 'VND',
      fxBufferPct: exp && usd ? Math.max(0, fx || 0) : 0,
      isRemainder: section === 'allocation' && isRem,
      cutKey: section === 'allocation' ? (isRem ? 'stocks' : cut || undefined) : undefined,
      // Người dùng đã xem và lưu → coi như ngày thật.
      dateIsGuess: false,
    };
    const e2 = updateItem(month, item.id, patch);
    if (e2) return setErr(e2);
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
          <p class={'preview' + (!p.ok || err ? ' err' : ' gold')} aria-live="polite">
            {err ?? (p.ok ? `${p.label} · ${p.isProduct ? `${fmtK(p.unitAmount)} × ${p.quantity} = ` : ''}${fmtK(p.amount)}` : p.message)}
          </p>
        </div>

        <Segmented
          label="Nhóm"
          value={section}
          onChange={setSection}
          options={[
            ['income', 'Thu'],
            ['expense', 'Chi'],
            ['allocation', 'Linh hoạt'],
          ]}
        />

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

        {section === 'allocation' && (
          <div class="card">
            <label class="form-row">
              <span>Nhận phần còn lại</span>
              <input type="checkbox" class="switch" checked={isRem} onChange={(e) => setIsRem(e.currentTarget.checked)} />
            </label>
            {isRem ? (
              <p class="hint">Phần còn lại chia với quỹ dự phòng tới khi quỹ đủ mục tiêu, sau đó về hết khoản này.</p>
            ) : (
              <label class="form-row">
                <span>Khi hụt tiền, cắt như</span>
                <select value={cut} onChange={(e) => setCut(e.currentTarget.value as CutKey | '')}>
                  <option value="partner">Người yêu</option>
                  <option value="fun">Đi chơi</option>
                  <option value="stocks">Chứng khoán</option>
                  <option value="">Cắt sau cùng</option>
                </select>
              </label>
            )}
          </div>
        )}

        <button class="btn" type="submit" disabled={!p.ok}>
          Lưu
        </button>
        <button type="button" class="btn danger" onClick={() => setConfirmDel(true)}>
          Xoá dòng
        </button>
      </form>
    </Sheet>
  );
}
