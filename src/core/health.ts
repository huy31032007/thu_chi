// Chỉ số sức khoẻ dòng tiền hằng tháng. Hàm thuần, số nguyên đồng. Ngưỡng và câu nhận xét lấy từ bảng tra chỉ số
// (hồ sơ 70/20/10, người thu nhập không đều). Các ngưỡng là QUY ƯỚC SẢN PHẨM, chưa kiểm chứng riêng cho Việt Nam.
// Chỉ tính những chỉ số app có đủ dữ liệu; thiếu thì trả null kèm lý do, không đoán.

import type { MonthId } from './dates';

export type HLevel = 'good' | 'mid' | 'bad';

export interface MonthFlow {
  month: MonthId;
  /** Thu thực nhận (không gồm điều chỉnh đối soát). */
  income: number;
  /** Chi tiêu dùng thực tế (không gồm chuyển chứng khoán và điều chỉnh đối soát). */
  spend: number;
}

export interface HealthInput {
  /** Tháng đang xét. */
  current: MonthFlow;
  /** Các tháng đã qua có dữ liệu, cũ → mới, không gồm tháng đang xét (tối đa 12 tháng gần nhất được dùng). */
  history: readonly MonthFlow[];
  /** Chi nhanh không gắn ngân sách linh hoạt (chi đột xuất), đồng. */
  unplanned: number;
  /** Từng nhóm ngân sách trần của tháng: hạn mức và thực chi. */
  budgets: readonly { limit: number; spent: number }[];
  /** Số dư ví hiện tại. */
  balance: number;
}

export interface Metric {
  id: 'savings' | 'unplanned' | 'budget_over' | 'income_cv' | 'spend_cv' | 'runway';
  name: string;
  formula: string;
  /** Chuỗi hiển thị giá trị, '' khi chưa tính được. */
  display: string;
  value: number | null;
  level: HLevel | null;
  /** Nhận xét theo mức, hoặc lý do chưa tính được. */
  comment: string;
}

export interface Score {
  /** 0-100 trên các thành phần đã có dữ liệu; null khi chưa thành phần nào. */
  value: number | null;
  /** Tổng trọng số đã có dữ liệu / 100. */
  coverage: number;
  /** Chỉ "chính thức" khi bao phủ ≥ 70 trọng số (quy tắc của bảng tra). */
  official: boolean;
  parts: { id: string; name: string; weight: number; points: number }[];
  missing: { name: string; weight: number }[];
}

export const MIN_MONTHS_VARIATION = 6;
export const OFFICIAL_COVERAGE = 70;
const POINTS: Record<HLevel, number> = { good: 100, mid: 50, bad: 0 };

/**
 * Phần trăm 1 chữ số thập phân, làm tròn VỀ PHÍA mức đang xét để số hiện ra không trái với mức:
 * 'down' cho chỉ số "càng cao càng tốt" (9,96% tiết kiệm hiện 9,9% chứ không 10%), 'up' cho chỉ số "càng thấp càng tốt"
 * (5,04% ngoài kế hoạch hiện 5,1% chứ không 5%; vượt ngân sách rất nhỏ hiện 0,1% chứ không 0%).
 */
const pct = (v: number, dir: 'down' | 'up') => {
  const x = dir === 'down' ? Math.floor(v * 1000 + 1e-9) : Math.ceil(v * 1000 - 1e-9);
  return `${(x / 10).toString().replace('.', ',')}%`;
};

function level(v: number, good: (x: number) => boolean, mid: (x: number) => boolean): HLevel {
  return good(v) ? 'good' : mid(v) ? 'mid' : 'bad';
}

/** Độ lệch chuẩn mẫu (n−1); null khi n < 2. */
export function sampleSd(xs: readonly number[]): number | null {
  if (xs.length < 2) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1));
}

function cv(xs: readonly number[]): number | null {
  const sd = sampleSd(xs);
  const mean = xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
  return sd === null || !(mean > 0) ? null : sd / mean;
}

const none = (m: Omit<Metric, 'display' | 'value' | 'level' | 'comment'>, why: string): Metric => ({ ...m, display: '', value: null, level: null, comment: why });

export function computeMetrics(i: HealthInput): Metric[] {
  const out: Metric[] = [];
  const { income: I, spend: C } = i.current;

  // Tỷ lệ tiết kiệm = (I − C)/I
  const sv = { id: 'savings' as const, name: 'Tỷ lệ tiết kiệm', formula: '(thu − chi tiêu dùng) / thu' };
  if (I > 0) {
    const v = (I - C) / I;
    const lv = level(v, (x) => x >= 0.1, (x) => x >= 0);
    out.push({
      ...sv,
      value: v,
      display: v < 0 ? '−' + pct(-v, 'up') : pct(v, 'down'),
      level: lv,
      comment: {
        good: 'Bạn đã dành được ít nhất 10 đồng trên mỗi 100 đồng thu về.',
        mid: 'Tháng này bạn giữ được từ 0 đến dưới 10 đồng trên mỗi 100 đồng thu về.',
        bad: 'Chi tiêu tháng này cao hơn thu nhập. Hãy xem khoản nào đã dùng tiền tích lũy.',
      }[lv],
    });
  } else out.push(none(sv, 'Chưa có khoản thu trong tháng nên chưa tính được.'));

  // Chi ngoài kế hoạch = U/C
  const up = { id: 'unplanned' as const, name: 'Chi ngoài kế hoạch', formula: 'chi nhanh không gắn ngân sách / tổng chi tiêu dùng' };
  if (C > 0) {
    const v = i.unplanned / C;
    const lv = level(v, (x) => x <= 0.05, (x) => x <= 0.15);
    out.push({
      ...up,
      value: v,
      display: pct(v, 'up'),
      level: lv,
      comment: {
        good: 'Phần lớn khoản chi đã được dự tính.',
        mid: 'Bạn có thể dành riêng một khoản cho phát sinh.',
        bad: 'Chi ngoài kế hoạch vượt 15%. Hãy tách việc khẩn cấp và việc lặp lại.',
      }[lv],
    });
  } else out.push(none(up, 'Chưa có khoản chi trong tháng nên chưa tính được.'));

  // Vượt ngân sách gộp = Σ max(0, A−B) / ΣB
  const bo = { id: 'budget_over' as const, name: 'Vượt ngân sách gộp', formula: 'tổng phần vượt các nhóm / tổng hạn mức các nhóm' };
  const limits = i.budgets.reduce((a, b) => a + b.limit, 0);
  if (limits > 0) {
    const over = i.budgets.reduce((a, b) => a + Math.max(0, b.spent - b.limit), 0);
    const v = over / limits;
    const lv: HLevel = over === 0 ? 'good' : v <= 0.1 ? 'mid' : 'bad';
    out.push({
      ...bo,
      value: v,
      display: pct(v, 'up'),
      level: lv,
      comment: {
        good: 'Các nhóm có ngân sách đều nằm trong hạn mức.',
        mid: 'Có nhóm vượt nhẹ. Hãy xem khoản vượt tính bằng đồng.',
        bad: 'Tổng phần vượt đã hơn 10% ngân sách theo dõi.',
      }[lv],
    });
  } else out.push(none(bo, 'Chưa đặt ngân sách nào cho tháng này.'));

  // Biến động thu / chi: cần ≥ 6 tháng đã qua
  const past = i.history.slice(-12);
  const need = `Cần ít nhất ${MIN_MONTHS_VARIATION} tháng đã qua có dữ liệu (hiện có ${past.length}).`;
  const ic = { id: 'income_cv' as const, name: 'Biến động thu nhập', formula: 'độ lệch chuẩn thu / thu trung bình' };
  const icv = past.length >= MIN_MONTHS_VARIATION ? cv(past.map((m) => m.income)) : null;
  if (icv !== null) {
    const lv = level(icv, (x) => x <= 0.15, (x) => x <= 0.3);
    out.push({
      ...ic,
      value: icv,
      display: pct(icv, 'up'),
      level: lv,
      comment: {
        good: 'Thu nhập khá đều trong kỳ quan sát.',
        mid: 'Hãy dùng tháng thu thấp để kiểm tra kế hoạch.',
        bad: 'Hãy lập ngân sách cơ bản theo tháng ít lớp.',
      }[lv],
    });
  } else out.push(none(ic, past.length >= MIN_MONTHS_VARIATION ? 'Thu trung bình chưa dương nên chưa tính được.' : need));

  const sc = { id: 'spend_cv' as const, name: 'Biến động chi', formula: 'độ lệch chuẩn chi / chi trung bình (chưa tách khoản bất thường)' };
  const scv = past.length >= MIN_MONTHS_VARIATION ? cv(past.map((m) => m.spend)) : null;
  if (scv !== null) {
    const lv = level(scv, (x) => x <= 0.1, (x) => x <= 0.25);
    out.push({
      ...sc,
      value: scv,
      display: pct(scv, 'up'),
      level: lv,
      comment: {
        good: 'Chi thường lệ khá ổn định.',
        mid: 'Một số tháng chi cao hơn thường lệ. Hãy xem nhóm tăng.',
        bad: 'Chi dao động mạnh. Hãy kiểm tra lịch học và các khoản trả theo kỳ.',
      }[lv],
    });
  } else out.push(none(sc, past.length >= MIN_MONTHS_VARIATION ? 'Chi trung bình chưa dương nên chưa tính được.' : need));

  // Runway: ước lượng bằng chi trung bình 3 tháng gần nhất thay cho "chi tối thiểu" (app chưa có số này)
  const rw = { id: 'runway' as const, name: 'Số ngày sống bằng số dư', formula: 'số dư / (chi trung bình 3 tháng / 30)' };
  const last3 = past.slice(-3);
  const avg = last3.length ? last3.reduce((a, m) => a + m.spend, 0) / last3.length : 0;
  if (avg > 0) {
    const days = Math.max(0, i.balance) / (avg / 30);
    const lv = level(days, (x) => x >= 30, (x) => x >= 14);
    out.push({
      ...rw,
      value: days,
      display: `${Math.floor(days)} ngày`,
      level: lv,
      comment: {
        good: 'Số dư đủ khoảng một tháng trở lên.',
        mid: 'Số dư còn khoảng hai đến bốn tuần.',
        bad: 'Số dư còn dưới hai tuần. Hãy so với ngày nhận tiền kế tiếp.',
      }[lv] + (i.balance < 0 ? ` Đang thiếu ${Math.abs(i.balance).toLocaleString('vi-VN')}đ.` : ''),
    });
  } else out.push(none(rw, 'Chưa có tháng đã qua để ước lượng mức chi.'));

  return out;
}

/** Điểm tạm tính: chỉ các thành phần có dữ liệu (tiết kiệm 20, vượt ngân sách gộp 15). Đúng hạn 25, quỹ khẩn cấp 25, nợ 15 chưa có dữ liệu trong app. */
export function computeScore(metrics: readonly Metric[]): Score {
  const w: { id: Metric['id']; name: string; weight: number }[] = [
    { id: 'savings', name: 'Tiết kiệm', weight: 20 },
    { id: 'budget_over', name: 'Vượt ngân sách gộp', weight: 15 },
  ];
  const parts: Score['parts'] = [];
  for (const c of w) {
    const m = metrics.find((x) => x.id === c.id);
    if (m?.level) parts.push({ id: c.id, name: c.name, weight: c.weight, points: POINTS[m.level] });
  }
  const missing: Score['missing'] = [
    { name: 'Thanh toán đúng hạn', weight: 25 },
    { name: 'Quỹ khẩn cấp', weight: 25 },
    { name: 'Gánh trả nợ', weight: 15 },
  ];
  for (const c of w) if (!parts.some((p) => p.id === c.id)) missing.push({ name: c.name, weight: c.weight });
  const total = parts.reduce((a, p) => a + p.weight, 0);
  const value = total > 0 ? parts.reduce((a, p) => a + p.weight * p.points, 0) / total : null;
  return { value, coverage: total, official: total >= OFFICIAL_COVERAGE, parts, missing };
}

export const scoreBand = (v: number): HLevel => (v >= 80 ? 'good' : v >= 50 ? 'mid' : 'bad');
