import { useRef } from 'preact/hooks';
import { fmtK } from '../core/money';

export interface SparkPoint {
  date: string;
  /** null = ngày đã qua, không có dự phóng. */
  v: number | null;
}

interface Props {
  points: readonly SparkPoint[];
  floor: number;
  selected: string;
  onScrub: (date: string) => void;
  label: string;
}

const W = 340;
const H = 84;
const PAD_Y = 8;

/** Đường số dư dự phóng: SVG thuần, đoạn dưới mức giữ lại tô đỏ bằng clipPath. */
export function Sparkline({ points, floor, selected, onScrub, label }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const n = points.length;
  const vals = points.map((p) => p.v).filter((v): v is number => v !== null);
  if (!vals.length || n < 2) {
    return <div class="spark" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--label-2)', fontSize: '0.8125rem' }}>Tháng đã qua, không có dự phóng</div>;
  }
  const lo = Math.min(floor, ...vals);
  const hi = Math.max(floor, ...vals);
  const span = Math.max(1, hi - lo);
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: number) => PAD_Y + (1 - (v - lo) / span) * (H - PAD_Y * 2);
  const fy = y(floor);

  let d = '';
  let started = false;
  points.forEach((p, i) => {
    if (p.v === null) return;
    d += `${started ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`;
    started = true;
  });
  const firstIdx = points.findIndex((p) => p.v !== null);
  const area = `${d}L${x(n - 1).toFixed(1)},${H}L${x(firstIdx).toFixed(1)},${H}Z`;

  const selIdx = Math.max(0, points.findIndex((p) => p.date === selected));
  const selV = points[selIdx]?.v;

  const scrub = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.round(((clientX - r.left) / r.width) * (n - 1));
    const p = points[Math.min(n - 1, Math.max(0, i))];
    if (p && p.date !== selected) onScrub(p.date);
  };

  return (
    <div style={{ position: 'relative' }}>
    <svg
      ref={ref}
      class="spark"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      onPointerDown={(e) => {
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
        scrub(e.clientX);
      }}
      onPointerMove={(e) => e.buttons && scrub(e.clientX)}
    >
      <defs>
        <clipPath id="above">
          <rect x="0" y="0" width={W} height={fy} />
        </clipPath>
        <clipPath id="below">
          <rect x="0" y={fy} width={W} height={H - fy} />
        </clipPath>
        <linearGradient id="fillg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--tint)" stop-opacity="0.18" />
          <stop offset="1" stop-color="var(--tint)" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#fillg)" clip-path="url(#above)" />
      <path d={area} fill="var(--red)" fill-opacity="0.12" clip-path="url(#below)" />
      <line x1="0" x2={W} y1={fy} y2={fy} stroke="var(--label-3)" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" />
      <path d={d} fill="none" stroke="var(--tint)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" clip-path="url(#above)" />
      <path d={d} fill="none" stroke="var(--red)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" clip-path="url(#below)" />
      <line x1={x(selIdx)} x2={x(selIdx)} y1="0" y2={H} stroke="var(--label-3)" stroke-width="1" vector-effect="non-scaling-stroke" />
      <title>{`${label} Mức giữ lại ${fmtK(floor)}.`}</title>
    </svg>
    {selV !== null && selV !== undefined && (
      // Chấm vẽ bằng HTML để luôn tròn dù SVG co giãn theo chiều ngang.
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: `${(selIdx / (n - 1)) * 100}%`,
          top: `${y(selV)}px`,
          width: '11px',
          height: '11px',
          margin: '-5.5px 0 0 -5.5px',
          borderRadius: '50%',
          background: selV < floor ? 'var(--red)' : 'var(--tint)',
          border: '2px solid var(--surface)',
          pointerEvents: 'none',
          transition: 'left 220ms var(--spring), top 220ms var(--spring)',
        }}
      />
    )}
    </div>
  );
}
