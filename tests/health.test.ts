import { describe, expect, it } from 'vitest';
import { computeMetrics, computeScore, sampleSd, type HealthInput, type MonthFlow } from '../src/core/health';
import { mergeStates } from '../src/app/sync';
import { activeDays, combinedUsage, deviceCount, usageTotals, type UsageStore } from '../src/app/usage';
import { emptyState, migrate } from '../src/app/migrate';

const K = 1000;
const flow = (month: string, income: number, spend: number): MonthFlow => ({ month, income, spend });
const base = (over: Partial<HealthInput> = {}): HealthInput => ({
  current: flow('2026-12', 6000 * K, 5520 * K),
  history: [],
  unplanned: 0,
  budgets: [],
  balance: 0,
  ...over,
});
const get = (i: HealthInput, id: string) => computeMetrics(i).find((m) => m.id === id)!;

describe('chỉ số sức khoẻ dòng tiền', () => {
  it('tiết kiệm: ví dụ (6−5,52)/6 = 8% → trung bình; ≥10% tốt; âm kém; thu 0 → chưa tính', () => {
    expect(get(base(), 'savings')).toMatchObject({ display: '8%', level: 'mid' });
    expect(get(base({ current: flow('m', 6000 * K, 5000 * K) }), 'savings').level).toBe('good');
    expect(get(base({ current: flow('m', 1000 * K, 1500 * K) }), 'savings')).toMatchObject({ level: 'bad', display: '−50%' });
    expect(get(base({ current: flow('m', 0, 100 * K) }), 'savings')).toMatchObject({ value: null, level: null });
  });

  it('vượt ngân sách gộp: 0 tốt; 0,2/2,5 = 8% trung bình; >10% kém; không ngân sách → chưa tính', () => {
    expect(get(base({ budgets: [{ limit: 1000, spent: 900 }] }), 'budget_over').level).toBe('good');
    const mid = get(base({ budgets: [{ limit: 1000 * K, spent: 1200 * K }, { limit: 1500 * K, spent: 100 * K }] }), 'budget_over');
    expect(mid).toMatchObject({ display: '8%', level: 'mid' });
    expect(get(base({ budgets: [{ limit: 1000, spent: 1200 }] }), 'budget_over').level).toBe('bad');
    expect(get(base(), 'budget_over').value).toBeNull();
  });

  it('ngoài kế hoạch: ngưỡng 5% / 15%', () => {
    expect(get(base({ unplanned: 200 * K }), 'unplanned').level).toBe('good'); // 3,6%
    expect(get(base({ unplanned: 800 * K }), 'unplanned').level).toBe('mid'); // 14,5%
    expect(get(base({ unplanned: 1000 * K }), 'unplanned').level).toBe('bad'); // 18%
  });

  it('biến động thu: cần ≥ 6 tháng; 4,6,5,8,4,9 triệu → sd mẫu ≈ 2,0976, CV ≈ 35% (kém)', () => {
    expect(sampleSd([4, 6, 5, 8, 4, 9])!).toBeCloseTo(2.0976, 3);
    const hist = [4, 6, 5, 8, 4, 9].map((v, i) => flow(`2026-0${i + 1}`, v * 1000 * K, 3000 * K));
    expect(get(base({ history: hist.slice(1) }), 'income_cv').value).toBeNull();
    const m = get(base({ history: hist }), 'income_cv');
    expect(m.display).toBe('35%');
    expect(m.level).toBe('bad');
  });

  it('runway: số dư 2,4tr, chi TB 4tr/tháng → 18 ngày (trung bình); âm → 0 ngày', () => {
    const hist = [flow('2026-09', 5000 * K, 4000 * K), flow('2026-10', 5000 * K, 4000 * K), flow('2026-11', 5000 * K, 4000 * K)];
    expect(get(base({ history: hist, balance: 2400 * K }), 'runway')).toMatchObject({ display: '18 ngày', level: 'mid' });
    expect(get(base({ history: hist, balance: -100 * K }), 'runway').display).toBe('0 ngày');
    expect(get(base(), 'runway').value).toBeNull();
  });

  it('điểm tạm tính chỉ từ thành phần có dữ liệu; chưa đủ 70 trọng số thì chưa chính thức', () => {
    // tiết kiệm trung bình (50) × 20, vượt ngân sách trung bình (50) × 15 → 50
    const m = computeMetrics(base({ budgets: [{ limit: 1000 * K, spent: 1080 * K }] }));
    const sc = computeScore(m);
    expect(sc.value).toBe(50);
    expect(sc.coverage).toBe(35);
    expect(sc.official).toBe(false);
    expect(sc.missing.map((x) => x.name)).toEqual(['Thanh toán đúng hạn', 'Quỹ khẩn cấp', 'Gánh trả nợ']);
    expect(computeScore(computeMetrics(base({ current: flow('m', 0, 0) }))).value).toBeNull();
  });
});

describe('làm tròn phần trăm không trái với mức', () => {
  it('sát mốc: 9,96% tiết kiệm không hiện 10%; 5,04% ngoài kế hoạch không hiện 5%; vượt rất nhỏ không hiện 0%; âm rất nhỏ không hiện −0%', () => {
    expect(get(base({ current: flow('m', 10000, 9004) }), 'savings')).toMatchObject({ display: '9,9%', level: 'mid' });
    expect(get(base({ current: flow('m', 10000, 9000) }), 'savings')).toMatchObject({ display: '10%', level: 'good' });
    expect(get(base({ current: flow('m', 100000, 100001) }), 'savings')).toMatchObject({ display: '−0,1%', level: 'bad' });
    expect(get(base({ current: flow('m', 100000, 100000) }), 'savings')).toMatchObject({ display: '0%', level: 'mid' });
    expect(get(base({ current: flow('m', 0, 10000), unplanned: 504 }), 'unplanned')).toMatchObject({ display: '5,1%', level: 'mid' });
    expect(get(base({ current: flow('m', 0, 10000), unplanned: 500 }), 'unplanned')).toMatchObject({ display: '5%', level: 'good' });
    expect(get(base({ budgets: [{ limit: 100000, spent: 100001 }] }), 'budget_over')).toMatchObject({ display: '0,1%', level: 'mid' });
    expect(get(base({ budgets: [{ limit: 100000, spent: 110000 }] }), 'budget_over')).toMatchObject({ display: '10%', level: 'mid' });
  });
});

describe('bộ đếm cách dùng', () => {
  it('số đếm các máy: migrate giữ dạng đúng, bỏ rác, và không tạo khoá usage khi rỗng', () => {
    const raw = { ...emptyState(), usage: { dA: { '2026-12-01': { open: 2, bad: -1, str: 'x' } }, dB: 'rác', '': { '2026-12-01': { open: 1 } } } };
    expect(migrate(JSON.parse(JSON.stringify(raw))).usage).toEqual({ dA: { '2026-12-01': { open: 2 } } });
    expect('usage' in migrate(JSON.parse(JSON.stringify(emptyState())))).toBe(false);
  });

  it('đồng bộ: hai máy cùng ghi số đếm (mỗi máy khoá riêng) → gộp ba chiều giữ cả hai', () => {
    const base = emptyState();
    const local = { ...base, usage: { dA: { '2026-12-01': { open: 4 } } } };
    const remote = { ...base, usage: { dB: { '2026-12-01': { open: 6, 'tab:cal': 2 } } } };
    expect(mergeStates(base, local, remote).usage).toEqual({ dA: { '2026-12-01': { open: 4 } }, dB: { '2026-12-01': { open: 6, 'tab:cal': 2 } } });
  });

  it('gộp máy này với máy khác, không đếm đôi bản của chính máy này trong dữ liệu đồng bộ', () => {
    const own: UsageStore = { v: 1, device: 'dA', days: { '2026-12-01': { open: 5 } } };
    const synced = { dA: { '2026-12-01': { open: 3 } }, dB: { '2026-12-01': { open: 2, 'tab:plan': 1 } } };
    const u = combinedUsage(synced, own);
    expect(u.days['2026-12-01']).toEqual({ open: 7, 'tab:plan': 1 });
    expect(deviceCount(u)).toBe(2);
  });

  const store: UsageStore = {
    v: 1,
    device: 'dA',
    days: {
      '2026-12-01': { open: 2, 'tab:plan': 3 },
      '2026-12-04': { open: 1, 'tab:plan': 1, 'sheet:quick': 5 },
      '2026-10-01': { open: 9 },
    },
  };
  it('cộng theo cửa sổ ngày và xếp nhiều nhất lên đầu', () => {
    expect(usageTotals(30, '2026-12-05', store)).toEqual([
      { event: 'open', count: 3 },
      { event: 'sheet:quick', count: 5 },
      { event: 'tab:plan', count: 4 },
    ].sort((a, b) => b.count - a.count || a.event.localeCompare(b.event)));
    expect(activeDays(30, '2026-12-05', store)).toBe(2);
  });
});

import { spendByTag, type SpendTxn } from '../src/core/budget';
describe('chi theo nhãn', () => {
  const tx = (id: string, amount: number, tags: string[]): SpendTxn => ({ id, label: id, amount, source: 'quick', tags });
  it('cộng theo nhãn, nhiều nhãn tính ở từng nhãn, không nhãn = "", nhiều nhất lên đầu', () => {
    const r = spendByTag([tx('a', 50, ['tag:an']), tx('b', 30, ['tag:an', 'tag:xe']), tx('c', 20, []), tx('d', 10, ['tag:xe'])]);
    expect(r.map((x) => [x.tagId, x.amount, x.count])).toEqual([['tag:an', 80, 2], ['tag:xe', 40, 2], ['', 20, 1]]);
    expect(spendByTag([])).toEqual([]);
  });
});
