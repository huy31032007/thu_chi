import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "preact/hooks";
import { createPortal } from "preact/compat";
import { IconChevron } from "./common";

/**
 * Ô chọn thả xuống có hiệu ứng: mũi tên xoay, menu mờ + trượt + phóng nhẹ, các mục hiện lần lượt.
 * Tối ưu điện thoại: mục cao ≥ 44px, menu tự mở lên trên khi sát mép dưới, chạm ra ngoài để đóng.
 * Bàn phím: Enter/Space mở, ↑/↓ chọn, Enter chọn, Esc đóng. Đọc màn hình: listbox + option.
 */
export function Dropdown<T extends string | number>({
  value,
  options,
  onChange,
  label,
  class: cls,
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  label: string;
  class?: string;
}) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [up, setUp] = useState(false);
  const [pos, setPos] = useState<Record<string, string>>({});
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const current = options.find(([v]) => v === value);
  const shown = open || closing;

  const close = (focusBack = true) => {
    if (!open) return;
    setOpen(false);
    setClosing(true);
    setTimeout(() => setClosing(false), 150);
    if (focusBack) btn.current?.focus({ preventScroll: true });
  };
  const openMenu = () => {
    setActive(
      Math.max(
        0,
        options.findIndex(([v]) => v === value),
      ),
    );
    setClosing(false);
    setOpen(true);
  };
  const pick = (v: T) => {
    if (v !== value) onChange(v);
    close();
  };

  // Chạm ra ngoài → đóng.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (wrap.current?.contains(n) || list.current?.contains(n)) return;
      close(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Menu nằm ngoài cùng trang (portal, position: fixed) nên không bị thẻ hay bảng trượt cắt.
  // Mở lên trên nếu bên dưới không đủ chỗ (bàn phím ảo, cuối bảng trượt).
  const place = () => {
    if (!btn.current || !list.current) return;
    const r = btn.current.getBoundingClientRect();
    const vv = window.visualViewport;
    const vh = vv?.height ?? window.innerHeight;
    const top0 = vv?.offsetTop ?? 0;
    const vw = document.documentElement.clientWidth;
    const below = vh + top0 - r.bottom - 10;
    const above = r.top - top0 - 10;
    const goUp =
      below < Math.min(list.current.scrollHeight, 260) && above > below;
    setUp(goUp);
    setPos({
      right: `${Math.max(8, vw - r.right)}px`,
      minWidth: `${Math.max(r.width, 176)}px`,
      maxHeight: `${Math.max(140, Math.min(goUp ? above : below, vh * 0.6))}px`,
      ...(goUp
        ? { bottom: `${window.innerHeight - r.top + 6}px` }
        : { top: `${r.bottom + 6}px` }),
    });
  };
  useLayoutEffect(() => {
    if (!open) return;
    place();
    list.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
    // Cuộn bảng trượt / đổi kích thước → đóng cho khỏi lệch chỗ.
    const onMove = (e: Event) => {
      if (
        list.current &&
        e.target instanceof Node &&
        list.current.contains(e.target)
      )
        return;
      close(false);
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // đừng đóng luôn bảng trượt chứa ô này
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const o = options[active];
      if (o) pick(o[0]);
    } else if (e.key === "Tab") close(false);
  };

  return (
    <div
      class={"dd" + (open ? " open" : "") + (cls ? " " + cls : "")}
      ref={wrap}
      onKeyDown={onKey}
    >
      <button
        type="button"
        class="dd-btn"
        ref={btn}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        aria-label={`${label}: ${current?.[1] ?? ""}`}
        onClick={() => (open ? close() : openMenu())}
      >
        <span class="dd-value">{current?.[1] ?? ""}</span>
        <span class="dd-chev" aria-hidden="true">
          <IconChevron size={16} />
        </span>
      </button>
      {shown &&
        createPortal(
          <div
            id={id}
            ref={list}
            role="listbox"
            aria-label={label}
            class={"dd-menu" + (up ? " up" : "") + (closing ? " closing" : "")}
            style={pos}
            onKeyDown={onKey}
          >
            {options.map(([v, l], i) => (
              <div
                key={String(v)}
                id={`${id}-${i}`}
                role="option"
                aria-selected={v === value}
                class={"dd-item" + (i === active ? " active" : "")}
                style={{ ["--i" as string]: i }}
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(v)}
              >
                {l}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
