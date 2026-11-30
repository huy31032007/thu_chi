import { useEffect, useRef, useState } from 'preact/hooks';
import type { Occurrence } from '../core/cashflow';
import { type ISODate, type MonthId } from '../core/dates';
import type { PlanItem } from '../core/types';
import {
  deleteItem,
  getState,
  horizonOccurrences,
  isLoaded,
  restoreItems,
  toggleOccurrence,
  today,
  useAppState,
} from '../app/state';
import { CalendarTab } from './CalendarTab';
import { haptic, IconCal, IconPlan, IconToday } from './common';
import { ItemSheet } from './ItemSheet';
import { PasteSheet } from './PasteSheet';
import { PlanTab } from './PlanTab';
import { SettingsSheet } from './SettingsSheet';
import { SplitSheet } from './SplitSheet';
import { TodayTab } from './TodayTab';

type Tab = 'today' | 'plan' | 'cal';
type SheetState =
  | null
  | { kind: 'settings' }
  | { kind: 'split'; occId: string }
  | { kind: 'item'; id: string }
  | { kind: 'paste' };

interface Toast {
  text: string;
  undo?: () => void;
}

const TAB_HASH: Record<Tab, string> = { today: '#hom-nay', plan: '#ke-hoach', cal: '#lich' };
const tabFromHash = (): Tab => (Object.entries(TAB_HASH).find(([, h]) => h === location.hash)?.[0] as Tab) ?? 'today';

export function App() {
  const s = useAppState();
  const t = today();
  const [tab, setTabRaw] = useState<Tab>(tabFromHash());
  const [sheet, setSheet] = useState<SheetState>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [planMonth, setPlanMonth] = useState<MonthId>(t.slice(0, 7));
  const [calDay, setCalDay] = useState<ISODate>(t);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const on = () => setTabRaw(tabFromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // Mở bảng trượt thì ẩn thông báo nhỏ để không che nội dung.
  useEffect(() => {
    if (sheet) setToast(null);
  }, [sheet]);

  const setTab = (x: Tab) => {
    setTabRaw(x);
    history.replaceState(null, '', TAB_HASH[x]);
    window.scrollTo(0, 0);
  };

  const showToast = (text: string, undo?: () => void) => {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  };

  if (!isLoaded()) return null;

  const findOcc = (id: string): Occurrence | undefined => horizonOccurrences(getState(), t).find((o) => o.id === id);

  const onToggle = (o: Occurrence) => {
    haptic();
    const wasDone = !!getState().status[o.id];
    const opened = toggleOccurrence(o, t);
    if (opened) {
      setSheet({ kind: 'split', occId: o.id });
      return;
    }
    if (!wasDone) {
      showToast(`Đã đánh dấu ${o.label} ${o.section === 'income' ? 'đã nhận' : 'đã trả'}.`, () => {
        toggleOccurrence(o, t);
        setToast(null);
      });
    }
  };

  const onDelete = (it: PlanItem) => {
    const before = getState().months[planMonth]?.items ?? [];
    deleteItem(planMonth, it.id);
    setSheet(null);
    showToast(`Đã xoá dòng "${it.sourceText}".`, () => {
      restoreItems(planMonth, before);
      setToast(null);
    });
  };

  const sheetEl = (() => {
    if (!sheet) return null;
    const close = () => setSheet(null);
    if (sheet.kind === 'settings') return <SettingsSheet s={s} t={t} onClose={close} onToast={(m) => showToast(m)} />;
    if (sheet.kind === 'paste')
      return (
        <PasteSheet
          s={s}
          month={planMonth}
          onClose={close}
          onDone={(n) => {
            close();
            showToast(`Đã thêm ${n} dòng vào kế hoạch.`);
          }}
        />
      );
    if (sheet.kind === 'item') {
      const it = s.months[planMonth]?.items.find((i) => i.id === sheet.id);
      return it ? <ItemSheet s={s} month={planMonth} item={it} onClose={close} onDelete={onDelete} /> : null;
    }
    const occ = findOcc(sheet.occId);
    if (!occ || !s.splits[occ.id]) return null;
    return (
      <SplitSheet
        s={s}
        occ={occ}
        t={t}
        onClose={close}
        onUnreceive={() => {
          toggleOccurrence(occ, t);
          close();
          showToast(`Đã bỏ đánh dấu ${occ.label} đã nhận.`);
        }}
      />
    );
  })();

  return (
    <div class="app">
      {tab === 'today' && (
        <TodayTab
          s={s}
          t={t}
          onSettings={() => setSheet({ kind: 'settings' })}
          onToggle={onToggle}
          onOpenSplit={(id) => setSheet({ kind: 'split', occId: id })}
          onOpenDay={(d) => {
            setCalDay(d);
            setTab('cal');
          }}
          onGoPlan={() => setTab('plan')}
        />
      )}
      {tab === 'plan' && (
        <PlanTab
          s={s}
          month={planMonth}
          onMonth={setPlanMonth}
          onEdit={(id) => setSheet({ kind: 'item', id })}
          onPaste={() => setSheet({ kind: 'paste' })}
        />
      )}
      {tab === 'cal' && <CalendarTab s={s} t={t} selected={calDay} onSelect={setCalDay} />}

      <nav class="tabbar" aria-label="Tab chính">
        <div class="tabbar-inner">
          {(
            [
              ['today', 'Hôm nay', IconToday],
              ['plan', 'Kế hoạch', IconPlan],
              ['cal', 'Lịch', IconCal],
            ] as const
          ).map(([k, label, Icon]) => (
            <button key={k} class="tab" aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>
              <Icon />
              {label}
            </button>
          ))}
        </div>
      </nav>

      {toast && (
        <div class="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={toast.undo}>Hoàn tác</button>}
        </div>
      )}
      {sheetEl}
    </div>
  );
}
