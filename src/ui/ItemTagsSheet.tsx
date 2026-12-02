import { useState } from 'preact/hooks';
import type { MonthId } from '../core/dates';
import { cleanTagName, tagIdOf } from '../core/tags';
import type { PlanItem } from '../core/types';
import { setItemTags, type AppState } from '../app/state';
import { Sheet, SheetTop } from './common';

/** Gắn / gỡ nhãn cho một khoản: chạm nhãn để bật tắt, hoặc tạo nhãn mới. Lưu ngay khi chạm. */
export function ItemTagsSheet({ s, month, item, onClose }: { s: AppState; month: MonthId; item?: PlanItem; onClose: () => void }) {
  const [text, setText] = useState('');
  if (!item) return null;
  const nameOf = (id: string) => s.tags.find((x) => x.id === id)?.name ?? id.replace(/^tag:/, '');
  const mine = (item.tags ?? []).map(nameOf);
  const has = (n: string) => (item.tags ?? []).includes(tagIdOf(n));
  const toggle = (n: string) => setItemTags(month, item.id, has(n) ? mine.filter((x) => tagIdOf(x) !== tagIdOf(n)) : [...mine, n]);
  const add = (e: Event) => {
    e.preventDefault();
    const n = cleanTagName(text);
    if (n && !has(n)) setItemTags(month, item.id, [...mine, n]);
    setText('');
  };
  return (
    <Sheet onClose={onClose} labelledBy="itags-h">
      <SheetTop id="itags-h" title={`Nhãn: ${item.label}`} onClose={onClose} />
      <div class="chips" role="group" aria-label="Nhãn">
        {s.tags.map((t) => (
          <button type="button" class="chip" key={t.id} aria-pressed={has(t.name)} onClick={() => toggle(t.name)}>
            #{t.name}
          </button>
        ))}
        {s.tags.length === 0 && <p class="hint">Chưa có nhãn. Tạo nhãn đầu tiên ở ô bên dưới.</p>}
      </div>
      <form class="nhan-add" onSubmit={add} style={{ marginTop: '12px' }}>
        <input class="field" placeholder="Nhãn mới, vd ăn-uống" value={text} autocomplete="off" data-autofocus onInput={(e) => setText(e.currentTarget.value)} />
        <button class="btn" type="submit" style={{ width: 'auto', padding: '0 18px' }} disabled={!text.trim()}>
          Thêm
        </button>
      </form>
      <button class="btn gray" style={{ marginTop: '12px' }} onClick={onClose}>
        Xong
      </button>
    </Sheet>
  );
}
