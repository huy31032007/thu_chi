import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { evalExpr } from '../core/parser/expr';
import { fmtK, speakVnd, toK } from '../core/money';

const svg = { width: '24px', height: '24px', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'aria-hidden': true } as const;

export const IconToday = () => (
  <svg {...svg}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);
export const IconPlan = () => (
  <svg {...svg}>
    <rect x="5" y="3" width="14" height="18" rx="2" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </svg>
);
export const IconCal = () => (
  <svg {...svg}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
);
export const IconGear = () => (
  <svg {...svg} width={22} height={22}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 15H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 4V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z" />
  </svg>
);
export const IconClose = () => (
  <svg {...svg} width={16} height={16} stroke-width={2.4}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const IconWarn = () => (
  <svg {...svg} width={16} height={16} stroke-width={2}>
    <path d="M12 9v4M12 17h.01" />
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
  </svg>
);
export const IconClock = () => (
  <svg {...svg} width={20} height={20}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);
export const IconChevron = ({ left }: { left?: boolean }) => (
  <svg {...svg} width={20} height={20} stroke-width={2.2}>
    <path d={left ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
  </svg>
);

/** Số tiền kèm nhãn đọc cho VoiceOver ("2 triệu 900 nghìn đồng"). */
export function Money({ v, sign, class: cls }: { v: number; sign?: boolean; class?: string }) {
  return (
    <span class={cls} aria-label={(sign && v > 0 ? 'cộng ' : '') + speakVnd(v)}>
      {fmtK(v, { sign })}
    </span>
  );
}

/** Số kiểu Notes, không hậu tố: 1.375.000 → "1.375". */
export function NoteNum({ v }: { v: number }) {
  return <span aria-label={speakVnd(v)}>{(v < 0 ? '−' : '') + toK(v)}</span>;
}

/** "1tr6", "200", "35k" → đồng; trả về null nếu không hiểu. */
export function parseMoneyInput(s: string): number | null {
  if (!s.trim()) return null;
  try {
    return evalExpr(s.trim(), 1000).amount;
  } catch {
    return null;
  }
}

export function Sheet({
  onClose,
  labelledBy,
  children,
}: {
  onClose: () => void;
  labelledBy: string;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus], button, input, textarea, select');
    first?.focus({ preventScroll: true });
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      prev?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div
      class="scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        class="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        ref={ref}
        onTouchStart={(e) => {
          if ((ref.current?.scrollTop ?? 0) <= 0) startY.current = e.touches[0].clientY;
        }}
        onTouchEnd={(e) => {
          if (startY.current !== null && e.changedTouches[0].clientY - startY.current > 90) onClose();
          startY.current = null;
        }}
      >
        <div class="grabber" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button class="icon-btn close" aria-label="Đóng" onClick={onClick}>
      <IconClose />
    </button>
  );
}

export function haptic() {
  try {
    navigator.vibrate?.(10);
  } catch {
    /* iOS Safari không hỗ trợ — bỏ qua */
  }
}
