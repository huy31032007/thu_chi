import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { fmtK, speakVnd, toK } from '../core/money';
import { evalExpr } from '../core/parser/expr';

const base = (size = 24, sw = 1.8) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': sw,
  'stroke-linecap': 'round' as const,
  'stroke-linejoin': 'round' as const,
  'aria-hidden': true as const,
});

export const IconToday = () => (
  <svg {...base(26)}>
    <rect x="3.5" y="4.5" width="17" height="16" rx="3" />
    <path d="M3.5 9.5h17M8 2.8v3.4M16 2.8v3.4" />
    <circle cx="12" cy="15" r="2" fill="currentColor" stroke="none" />
  </svg>
);
export const IconPlan = () => (
  <svg {...base(26)}>
    <rect x="5" y="3" width="14" height="18" rx="3" />
    <path d="M8.5 8h7M8.5 12h7M8.5 16h4" />
  </svg>
);
export const IconCal = () => (
  <svg {...base(26)}>
    <path d="M4 17l4.5-5 3.5 3 6-7" />
    <path d="M4 20.5h16" />
  </svg>
);
export const IconBudget = () => (
  <svg {...base(26)}>
    <rect x="3.5" y="6" width="17" height="13" rx="3" />
    <path d="M3.5 10h17" />
    <path d="M14.5 14.5h3" />
  </svg>
);
export const IconGear = () => (
  <svg {...base(22)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 15H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 4V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z" />
  </svg>
);
export const IconClose = () => (
  <svg {...base(12, 2.6)}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const IconWarn = () => (
  <svg {...base(20, 2)}>
    <path d="M12 9v4M12 17h.01" />
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
  </svg>
);
export const IconCard = () => (
  <svg {...base(20, 2)}>
    <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
    <path d="M2.5 10h19" />
  </svg>
);
export const IconCalendarDot = () => (
  <svg {...base(20, 2)}>
    <rect x="3.5" y="4.5" width="17" height="16" rx="3" />
    <path d="M3.5 9.5h17M8 2.8v3.4M16 2.8v3.4" />
  </svg>
);
export const IconClock = () => (
  <svg {...base(20, 2)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);
export const IconChevron = ({ left, size = 20 }: { left?: boolean; size?: number }) => (
  <svg {...base(size, 2.4)}>
    <path d={left ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
  </svg>
);
export const IconFolder = () => (
  <svg {...base(22, 1.8)}>
    <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6a2 2 0 0 1 1.5.7l1.2 1.4a2 2 0 0 0 1.5.7h5.2A2.5 2.5 0 0 1 21 10.3v6.2a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z" />
  </svg>
);
export const IconPencil = () => (
  <svg {...base(17, 1.9)}>
    <path d="M4 20h4L19 9a2.1 2.1 0 0 0-4-4L4 16z" />
    <path d="m13.5 6.5 4 4" />
  </svg>
);
export const IconPlus = () => (
  <svg {...base(18, 2.6)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const IconTrash = () => (
  <svg {...base(19, 2)}>
    <path d="M4 7h16M10 11v6M14 11v6" />
    <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
  </svg>
);
export const IconCheck = () => (
  <svg {...base(14, 3)}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

/** Số tiền + nhãn đọc cho VoiceOver ("2 triệu 900 nghìn đồng"). */
export function Money({ v, sign, class: cls }: { v: number; sign?: boolean; class?: string }) {
  return (
    <span class={cls} aria-label={(sign && v > 0 ? 'cộng ' : '') + speakVnd(v)}>
      {fmtK(v, { sign })}
    </span>
  );
}

/** Số kiểu Notes, không hậu tố: 1.375.000 → "1.375". */
export function NoteNum({ v, class: cls }: { v: number; class?: string }) {
  return (
    <span class={cls} aria-label={speakVnd(v)}>
      {(v < 0 ? '−' : '') + toK(v)}
    </span>
  );
}

/** "1tr6", "200", "35k" → đồng; null nếu không hiểu. */
export function parseMoneyInput(s: string): number | null {
  if (!s.trim()) return null;
  try {
    return evalExpr(s.trim(), 1000).amount;
  } catch {
    return null;
  }
}

/** Giá trị đồng → chuỗi để sửa trong ô nhập (đơn vị nghìn). */
export function toInput(v: number): string {
  return toK(v).replace(/\./g, '').replace(',', '.');
}

export function haptic() {
  try {
    navigator.vibrate?.(8);
  } catch {
    /* iOS Safari không hỗ trợ */
  }
}

export function Check({ on }: { on: boolean }) {
  return (
    <span class={'check' + (on ? ' on' : '')} aria-hidden="true">
      <IconCheck />
    </span>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  label: string;
}) {
  const i = Math.max(
    0,
    options.findIndex(([k]) => k === value),
  );
  return (
    <div class="seg" role="group" aria-label={label}>
      <span
        class="seg-thumb"
        aria-hidden="true"
        style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${i * 100}%)` }}
      />
      {options.map(([k, l]) => (
        <button type="button" key={k} aria-pressed={k === value} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button class="close" aria-label="Đóng" onClick={onClick}>
      <IconClose />
    </button>
  );
}

/**
 * Bảng trượt kiểu iOS: grabber, bo góc 24px, vuốt xuống / chạm nền / Escape để đóng,
 * tự nâng lên trên bàn phím ảo (visualViewport).
 */
export function Sheet({ onClose, labelledBy, children }: { onClose: () => void; labelledBy: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('h1, [tabindex="-1"]');
    first?.focus({ preventScroll: true });
    document.body.style.overflow = 'hidden';
    const vv = window.visualViewport;
    const onVV = () => {
      if (!el || !vv) return;
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      el.style.setProperty('--kb', `${kb}px`);
      el.style.setProperty('--vvh', `${vv.height}px`);
    };
    vv?.addEventListener('resize', onVV);
    vv?.addEventListener('scroll', onVV);
    onVV();
    return () => {
      document.removeEventListener('keydown', onKey);
      vv?.removeEventListener('resize', onVV);
      vv?.removeEventListener('scroll', onVV);
      document.body.style.overflow = '';
      prev?.focus?.({ preventScroll: true });
    };
  }, []);

  const setY = (y: number) => {
    if (ref.current) ref.current.style.transform = y ? `translateY(${y}px)` : '';
  };

  // Vẽ ngoài cùng trang (portal): phần tử cha có transform/animation (thư mục đang trượt mở) không giữ được lớp phủ cố định.
  return createPortal(
    <div class="scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        class="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        ref={ref}
        onTouchStart={(e) => {
          if ((ref.current?.scrollTop ?? 0) <= 0) drag.current = { y: e.touches[0].clientY, dy: 0 };
        }}
        onTouchMove={(e) => {
          const d = drag.current;
          if (!d) return;
          d.dy = Math.max(0, e.touches[0].clientY - d.y);
          if (ref.current) ref.current.style.transition = 'none';
          setY(d.dy);
        }}
        onTouchEnd={() => {
          const d = drag.current;
          drag.current = null;
          if (ref.current) ref.current.style.transition = '';
          if (d && d.dy > 110) onClose();
          else setY(0);
        }}
      >
        <div class="grabber" aria-hidden="true" />
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function SheetTop({ id, title, onClose, lead }: { id: string; title: string; onClose: () => void; lead?: boolean }) {
  return (
    <div class="sheet-top">
      <h1 id={id} tabIndex={-1} class={lead ? 'lead' : ''}>
        {title}
      </h1>
      <CloseButton onClick={onClose} />
    </div>
  );
}

/** Sao chép văn bản; trả true nếu thành công. Không được (iOS chặn) thì thử chia sẻ. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      await navigator.share?.({ text });
      return !!navigator.share;
    } catch {
      return false;
    }
  }
}

/** Nhãn người dùng đặt, hiện cạnh tên khoản. */
export function NhanChips({ ids, all }: { ids?: readonly string[]; all: readonly { id: string; name: string }[] }) {
  if (!ids?.length) return null;
  return (
    <>
      {ids.map((id) => (
        <span class="tag nhan" key={id}>
          {all.find((t) => t.id === id)?.name ?? id.replace(/^tag:/, '')}
        </span>
      ))}
    </>
  );
}

/**
 * Số tiền "đếm lên" tới giá trị mới (kiểu bảng điều khiển). Tôn trọng "giảm chuyển động":
 * khi đó hiện ngay. Đọc màn hình đọc giá trị cuối (aria-label), không đọc từng bước.
 */
export function CountUp({ v, class: cls }: { v: number; class?: string }) {
  const [shown, setShown] = useState(v);
  const from = useRef(v);
  useEffect(() => {
    const start = from.current;
    from.current = v;
    if (start === v) return;
    let reduce = false;
    try {
      reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      /* không có matchMedia */
    }
    if (reduce) return setShown(v);
    const t0 = performance.now();
    const dur = 650;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(k >= 1 ? v : Math.round(start + (v - start) * e));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [v]);
  return (
    <span class={cls} aria-label={speakVnd(v)}>
      <span aria-hidden="true">{(shown < 0 ? '−' : '') + toK(Math.abs(shown))}</span>
    </span>
  );
}
