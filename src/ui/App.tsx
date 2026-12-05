import { useEffect, useRef, useState } from 'preact/hooks';
import type { Occurrence } from '../core/cashflow';
import { monthOf, type ISODate, type MonthId } from '../core/dates';
import type { PlanItem } from '../core/types';
import { exportBackup } from '../app/backup';
import { loadUsage, track } from '../app/usage';
import { startUsageSync } from '../app/usageSync';
import type { LinkPayload } from '../app/sync';
import { sync, syncReady, takeLinkFromUrl } from '../app/syncRuntime';
import { horizonOccurrences } from '../app/derive';
import { autoSettleDue, deleteItem, getState, isLoaded, onCommit, toggleOccurrence, today, undo, unreceiveExtra, useAppState } from '../app/state';
import { AddDaySheet, CloseMonthSheet, DeficitSheet, InflowSheet, QuickSheet, ReconcileSheet } from './ActionSheets';
import { AnalysisSheet } from './AnalysisSheet';
import { BudgetTab } from './BudgetTab';
import { CalendarTab } from './CalendarTab';
import { HealthSheet } from './HealthSheet';
import { haptic, IconBudget, IconCal, IconPlan, IconToday } from './common';
import { ItemSheet } from './ItemSheet';
import { PasteSheet } from './PasteSheet';
import { PlanTab } from './PlanTab';
import { SettingsSheet } from './SettingsSheet';
import { SplitSheet } from './SplitSheet';
import { TodayTab } from './TodayTab';

type Tab = 'today' | 'plan' | 'budget' | 'cal';
type SheetState =
  | null
  | { kind: 'settings'; link?: LinkPayload | null }
  | { kind: 'split'; occId: string }
  | { kind: 'item'; month: MonthId; id: string }
  | { kind: 'paste' }
  | { kind: 'quick' }
  | { kind: 'inflow' }
  | { kind: 'reconcile' }
  | { kind: 'deficit' }
  | { kind: 'close' }
  | { kind: 'analysis'; month: MonthId }
  | { kind: 'health'; month: MonthId }
  | { kind: 'addDay'; date: ISODate };

interface Toast {
  text: string;
  token?: number;
}

const TAB_HASH: Record<Tab, string> = { today: '#hom-nay', plan: '#ke-hoach', budget: '#ngan-sach', cal: '#lich' };
const tabFromHash = (): Tab => (Object.entries(TAB_HASH).find(([, h]) => h === location.hash)?.[0] as Tab) ?? 'today';

export function App() {
  const s = useAppState();
  const t = today();
  const [tab, setTabRaw] = useState<Tab>(tabFromHash());
  const [sheet, setSheet] = useState<SheetState>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [planMonth, setPlanMonth] = useState<MonthId>(monthOf(t));
  const [calDay, setCalDay] = useState<ISODate>(t);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = (text: string, token?: number) => {
    clearTimeout(toastTimer.current);
    setToast({ text, token });
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  };

  // Bộ đếm cách dùng (chỉ trên máy): mở app, mở tab, mở bảng, lần lưu.
  useEffect(() => {
    void loadUsage();
    track('open');
    const vis = () => document.visibilityState === 'visible' && track('open');
    document.addEventListener('visibilitychange', vis);
    const off = onCommit(() => track('save'));
    const stop = startUsageSync();
    return () => {
      document.removeEventListener('visibilitychange', vis);
      off();
      stop();
    };
  }, []);
  useEffect(() => track(`tab:${tab}`), [tab]);
  useEffect(() => {
    if (sheet) track(`sheet:${sheet.kind}`);
  }, [sheet?.kind]);

  // Mở app bằng link kết nối (#sync=…) → mở sẵn Cài đặt và tự kết nối.
  useEffect(() => {
    void Promise.all([takeLinkFromUrl(), syncReady]).then(([l]) => {
      if (l && !sync.enabled) setSheet({ kind: 'settings', link: l });
    });
  }, []);

  useEffect(() => {
    const on = () => setTabRaw(tabFromHash());
    window.addEventListener('hashchange', on);
    // Mọi thao tác có nhãn → toast kèm Hoàn tác trong 5 giây.
    const off = onCommit((e) => showToast(e.label, e.token));
    return () => {
      window.removeEventListener('hashchange', on);
      off();
    };
  }, []);

  // Khoản Auto-pay có ngày rõ ràng: đến ngày thì tự trừ + tính vào Chi (lúc mở app, đổi ngày, quay lại app).
  useEffect(() => {
    const run = () => {
      if (!isLoaded()) return;
      const n = autoSettleDue(today());
      if (n > 0) showToast(`Đã tự trừ ${n} khoản Auto-pay. Bỏ tích ở Kế hoạch nếu không muốn trừ.`);
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, [t]);

  if (!isLoaded()) return null;

  const setTab = (x: Tab) => {
    setTabRaw(x);
    history.replaceState(null, '', location.pathname + location.search + TAB_HASH[x]);
    window.scrollTo(0, 0);
  };
  const close = () => setSheet(null);

  const onToggle = (o: Occurrence) => {
    haptic();
    if (toggleOccurrence(o, t)) setSheet({ kind: 'split', occId: o.id });
  };

  const onDelete = (m: MonthId, it: PlanItem) => {
    deleteItem(m, it);
    close();
  };

  const backup = () =>
    exportBackup(t)
      .then(() => showToast('Đã sao lưu.'))
      .catch(() => undefined);

  const sheetEl = (() => {
    if (!sheet) return null;
    switch (sheet.kind) {
      case 'settings':
        return <SettingsSheet s={s} t={t} onClose={close} onToast={(m) => showToast(m)} onReconcile={() => setSheet({ kind: 'reconcile' })} link={sheet.link} />;
      case 'paste':
        return <PasteSheet s={s} month={planMonth} onClose={close} onDone={close} />;
      case 'quick':
        return <QuickSheet s={s} t={t} onClose={close} />;
      case 'reconcile':
        return <ReconcileSheet s={s} t={t} onClose={close} />;
      case 'deficit':
        return <DeficitSheet s={s} t={t} onClose={close} />;
      case 'close':
        return <CloseMonthSheet s={s} t={t} month={planMonth} onClose={close} onAnalyze={(m) => setSheet({ kind: 'analysis', month: m })} />
      case 'analysis':
        return <AnalysisSheet s={s} t={t} month={sheet.month} onClose={close} onToast={(m) => showToast(m)} />;
      case 'health':
        return <HealthSheet s={s} month={sheet.month} onClose={close} />;
      case 'addDay':
        return <AddDaySheet s={s} t={t} date={sheet.date} onClose={close} />;
      case 'inflow':
        return (
          <InflowSheet
            s={s}
            t={t}
            onClose={close}
            onReceive={(o) => {
              haptic();
              toggleOccurrence(o, t);
              close();
            }}
            onExtra={close}
          />
        );
      case 'item': {
        const it = s.months[sheet.month]?.items.find((i) => i.id === sheet.id);
        return it ? <ItemSheet s={s} month={sheet.month} item={it} onClose={close} onDelete={(x) => onDelete(sheet.month, x)} /> : null;
      }
      case 'split': {
        const occ = horizonOccurrences(getState(), t).find((o) => o.id === sheet.occId);
        const sp = s.splits[sheet.occId];
        if (!sp) return null;
        return (
          <SplitSheet
            s={s}
            occId={sheet.occId}
            occ={occ}
            t={t}
            onClose={close}
            onUnreceive={() => {
              if (occ) toggleOccurrence(occ, t);
              else unreceiveExtra(sheet.occId);
              close();
            }}
          />
        );
      }
    }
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
          onGoPlan={() => {
            setPlanMonth(monthOf(t));
            setTab('plan');
          }}
          onQuick={() => setSheet({ kind: 'quick' })}
          onInflow={() => setSheet({ kind: 'inflow' })}
          onReconcile={() => setSheet({ kind: 'reconcile' })}
          onDeficit={() => setSheet({ kind: 'deficit' })}
          onBackup={backup}
        />
      )}
      {tab === 'plan' && (
        <PlanTab
          s={s}
          t={t}
          month={planMonth}
          onMonth={setPlanMonth}
          onEdit={(id) => setSheet({ kind: 'item', month: planMonth, id })}
          onPaste={() => setSheet({ kind: 'paste' })}
          onClose={() => setSheet({ kind: 'close' })}
        />
      )}
      {tab === 'budget' && <BudgetTab s={s} t={t} month={planMonth} onMonth={setPlanMonth} />}
      {tab === 'cal' && (
        <CalendarTab
          s={s}
          t={t}
          selected={calDay}
          onSelect={setCalDay}
          onToggle={onToggle}
          onEditItem={(month, id) => {
            if (s.months[month]?.items.some((i) => i.id === id)) setSheet({ kind: 'item', month, id });
            else {
              setPlanMonth(month);
              setTab('plan');
            }
          }}
          onAddOnDay={(date) => setSheet({ kind: 'addDay', date })}
          onAnalysis={(m) => setSheet({ kind: 'analysis', month: m })}
          onHealth={(m) => setSheet({ kind: 'health', month: m })}
        />
      )}

      <nav class="tabbar" aria-label="Tab chính">
        <div class="tabbar-inner">
          {(
            [
              ['today', 'Hôm nay', IconToday],
              ['plan', 'Kế hoạch', IconPlan],
              ['budget', 'Ngân sách', IconBudget],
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

      {toast && !sheet && (
        <div class="toast">
          <span>{toast.text}</span>
          {toast.token !== undefined && (
            <button
              onClick={() => {
                if (toast.token !== undefined) undo(toast.token);
                setToast(null);
              }}
            >
              Hoàn tác
            </button>
          )}
        </div>
      )}
      {/* Vùng thông báo luôn có sẵn trong DOM: VoiceOver chỉ đọc thay đổi của live region đã tồn tại từ trước. */}
      <div class="sr-only" role="status" aria-live="polite">
        {toast?.text ?? ''}
      </div>
      {sheetEl}
    </div>
  );
}
