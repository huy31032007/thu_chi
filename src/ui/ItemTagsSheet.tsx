import { useState } from 'preact/hooks';
import { cleanTagName, tagIdOf } from '../core/tags';
import type { AppState } from '../app/state';
import { Sheet, SheetTop } from './common';

/** Gắn / gỡ nhãn cho một khoản hoặc chi nhanh: chạm nhãn để bật tắt, hoặc tạo nhãn mới. Lưu ngay khi chạm. */
export function ItemTagsSheet({ s, title, current, onChange, onClose }: { s: AppState; title: string; current: readonly string[]; onChange: (names: string[]) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const nameOf = (id: string) => s.tags.find((x) => x.id === id)?.name ?? id.replace(/^tag:/, '');
  const mine = current.map(nameOf);
  const has = (n: string) => current.includes(tagIdOf(n));
  const toggle = (n: string) => onChange(has(n) ? mine.filter((x) => tagIdOf(x) !== tagIdOf(n)) : [...mine, n]);
  const add = (e: Event) => {
    e.preventDefault();
    const n = cleanTagName(text);
    if (n && !has(n)) onChange([...mine, n]);
    setText('');
  };
  return (
    <Sheet onClose={onClose} labelledBy="itags-h">
      <SheetTop id="itags-h" title={title} onClose={onClose} />
      <div class="chips" role="group" aria-label="Nhãn">
        {s.tags.map((t) => (
          <button type="button" class="chip" key={t.id} aria-pressed={has(t.name)} onClick={() => toggle(t.name)}>
            {t.name}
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
