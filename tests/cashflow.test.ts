import { describe, expect, it } from 'vitest';
import {
  applyOverrides,
  findShortfalls,
  forecast,
  generateOccurrences,
  lateIncomes,
  safeAfterForecast,
  safeToSpend,
  splitInflow,
  waitingText,
  type StatusMap,
} from '../src/core/cashflow';
import { computeMonth } from '../src/core/engine';
import { parseNote } from '../src/core/parser/note';
import { makePlanItem, normalizeRemainder } from '../src/core/plan';
import type { PlanItem } from '../src/core/types';
import { ORIGINAL_NOTE } from './fixtures';

const K = 1000;
let n = 0;
/** Kế hoạch gốc với ngày VÍ DỤ trong bảng 3.7h. */
function plan(opts: { grace?: boolean; withFuel?: boolean } = {}): PlanItem[] {
  const items = normalizeRemainder(parseNote(ORIGINAL_NOTE).items.map((i) => makePlanItem(i, `p${n++}`)));
  return items.map((i) => {
    if (i.label === 'quỹ' || (i.label === 'xăng' && !opts.withFuel)) return { ...i, dateRule: { kind: 'none' } };
    if (!opts.grace) return { ...i, graceDays: 0 };
    return i;
  });
}

describe('generateOccurrences', () => {
  it('sinh đúng ngày theo bảng 3.7h', () => {
    const occ = generateOccurrences(plan(), '2026-12');
    expect(occ.map((o) => [o.expected.slice(8), o.label, o.amount / K])).toEqual([
      ['02', 'claude', 600],
      ['05', 'bố cho', 1600],
      ['08', 'icloud', 90],
      ['10', 'học phí', 1375],
      ['15', 'đi làm', 1000],
      ['18', 'music', 35],
      ['30', 'dạy thêm 1', 640],
      ['30', 'dạy thêm 2', 1600],
    ]);
  });

  it('ngày 31 ở tháng ngắn → ngày cuối tháng', () => {
    const it0 = { ...plan()[0], dateRule: { kind: 'day' as const, day: 31 } };
    expect(generateOccurrences([it0], '2027-02')[0].expected).toBe('2027-02-28');
    expect(generateOccurrences([it0], '2028-02')[0].expected).toBe('2028-02-29');
    expect(generateOccurrences([it0], '2026-11')[0].expected).toBe('2026-11-30');
  });

  it('xăng 130×4 hằng tuần: 4 lần vào thứ Hai', () => {
    const fuel = plan({ withFuel: true }).find((i) => i.label === 'xăng')!;
    const occ = generateOccurrences([fuel], '2026-12');
    expect(occ.map((o) => o.expected)).toEqual(['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
    expect(occ.every((o) => o.amount === 130 * K)).toBe(true);
  });

  it('khoản USD có đệm tỷ giá', () => {
    const c = { ...plan().find((i) => i.label === 'claude')!, fxBufferPct: 3 };
    expect(generateOccurrences([c], '2026-12')[0].amountMax).toBe(618 * K);
  });

  it('nguồn thu có ngày về muộn nhất = ngày dự kiến + grace', () => {
    const occ = generateOccurrences(plan({ grace: true }), '2026-12');
    const bo = occ.find((o) => o.label === 'bố cho')!;
    expect([bo.expected, bo.latest]).toEqual(['2026-12-05', '2026-12-08']);
  });
});

describe('forecast — bảng ví dụ 3.7h (bắt đầu 300k)', () => {
  const occ = generateOccurrences(plan(), '2026-12');
  const days = forecast({ balance: 300 * K, today: '2026-12-01', occurrences: occ, status: {}, mode: 'normal', days: 31, floor: 0 });
  const end = (d: number) => days[d - 1].end / K;

  it('số dư cuối ngày khớp bảng', () => {
    expect([end(2), end(5), end(8), end(10), end(15), end(18), end(30)]).toEqual([-300, 1300, 1210, -165, 835, 800, 3040]);
  });

  it('phát hiện 2 đợt âm tiền: ngày 2 và ngày 10', () => {
    const s = findShortfalls(days, 0, occ, {});
    expect(s.map((x) => [x.date, x.shortBy / K])).toEqual([
      ['2026-12-02', 300],
      ['2026-12-10', 165],
    ]);
  });

  it('tiêu được hôm nay âm = thiếu 300k (cần giữ lại từ tháng trước)', () => {
    const r = safeAfterForecast(days, 300 * K, 0);
    expect(r.safe).toBe(-300 * K);
    expect(r.bindingDate).toBe('2026-12-02');
  });
});

describe('forecast — chế độ Thận trọng', () => {
  const occ = generateOccurrences(plan({ grace: true }), '2026-12');
  it('tiền bố cho về muộn nhất ngày 8, chi tiền ra trước trong ngày', () => {
    const days = forecast({ balance: 2900 * K, today: '2026-12-01', occurrences: occ, status: {}, mode: 'safe', days: 31, floor: 200 * K });
    const d8 = days[7];
    expect(d8.min / K).toBe(2210);
    expect(d8.end / K).toBe(3810);
    // Tiêu được = 2.900 − (600 + 90) − 200 = 2.010k (spec 3.7d)
    const r = safeAfterForecast(days, 2900 * K, 200 * K);
    expect(r.safe / K).toBe(2010);
    expect(r.reserved / K).toBe(690);
  });

  it('khoản đã trả không còn trong dự phóng', () => {
    const claude = occ.find((o) => o.label === 'claude')!;
    const status: StatusMap = { [claude.id]: { state: 'done' } };
    const days = forecast({ balance: 2300 * K, today: '2026-12-03', occurrences: occ, status, mode: 'safe', days: 29, floor: 200 * K });
    expect(safeAfterForecast(days, 2300 * K, 200 * K).safe / K).toBe(2010);
  });

  it('cảnh báo: ngày 10 thiếu nếu tiền bố cho về muộn', () => {
    const days = forecast({ balance: 250 * K, today: '2026-12-03', occurrences: occ.filter((o) => o.label !== 'claude'), status: {}, mode: 'safe', days: 28, floor: 200 * K });
    const s = findShortfalls(days, 200 * K, occ, {});
    expect(s[0].date).toBe('2026-12-08');
    expect(s[0].riskyIncome?.label).toBe('bố cho');
  });

  it('khoản thu quá hạn → tính về ngày mai và báo trễ', () => {
    const late = lateIncomes(occ, {}, '2026-12-09');
    expect(late.map((o) => o.label)).toEqual(['bố cho']);
    const days = forecast({ balance: 1000 * K, today: '2026-12-09', occurrences: occ, status: {}, mode: 'safe', days: 3, floor: 0 });
    expect(days[1].events.some((e) => e.occ.label === 'bố cho' && e.late)).toBe(true);
  });

  it('khoản chi quá hạn chưa trả → tính vào hôm nay', () => {
    const days = forecast({ balance: 1000 * K, today: '2026-12-04', occurrences: occ, status: {}, mode: 'safe', days: 1, floor: 0 });
    expect(days[0].events.map((e) => e.occ.label)).toEqual(['claude']);
  });
});

describe('splitInflow — chia tiền bố cho 1.600k (màn Chia khoản tiền)', () => {
  const items = plan({ grace: true, withFuel: true });
  const occ = [...generateOccurrences(items, '2026-12'), ...generateOccurrences(items, '2027-01')];
  const summary = computeMonth(items);
  const bo = occ.find((o) => o.label === 'bố cho' && o.monthId === '2026-12')!;
  const claude = occ.find((o) => o.label === 'claude' && o.monthId === '2026-12')!;
  const status: StatusMap = { [claude.id]: { state: 'done' }, [bo.id]: { state: 'done' } };

  it('giữ cho iCloud, học phí, music, xăng trước khi nhận lương (muộn nhất ngày 18)', () => {
    const r = splitInflow({
      inflow: bo, received: 1600 * K, balanceBefore: 200 * K, floor: 200 * K, today: '2026-12-05',
      occurrences: occ, status, items, summary, allocDone: {},
    });
    expect(r.windowEnd).toBe('2026-12-18');
    expect(r.nextInflow?.label).toBe('đi làm');
    expect(r.rows.map((x) => [x.label, x.amount / K])).toEqual([
      ['icloud', 90],
      ['học phí', 1375],
      ['music', 35],
      ['xăng', 100],
    ]);
    expect(r.leftover).toBe(0);
    expect(waitingText(r)).toBe('Chứng khoán, đi chơi unc và người yêu chờ đến khi nhận tiền đi làm ngày 18.');
  });

  it('khoản thu cuối tháng (dạy thêm ngày 30): linh hoạt rồi chứng khoán', () => {
    const allDone: StatusMap = {};
    for (const o of occ) if (o.monthId === '2026-12' && o.label !== 'dạy thêm 2') allDone[o.id] = { state: 'done' };
    const d2 = occ.find((o) => o.label === 'dạy thêm 2' && o.monthId === '2026-12')!;
    const r = splitInflow({
      inflow: d2, received: 1600 * K, balanceBefore: 800 * K, floor: 200 * K, today: '2026-12-30',
      occurrences: occ, status: allDone, items, summary, allocDone: { 'alloc:x': 0 },
    });
    // Số dư sẵn có 600k che Claude tháng 1 (ngày 02); xăng 04/01 và iCloud 08/01 lấy từ khoản này.
    expect(r.windowEnd).toBe('2027-01-08');
    const byKey = Object.fromEntries(r.rows.map((x) => [x.kind === 'alloc' ? x.label : x.key, x.amount / K]));
    expect(byKey['bill:' + items.find((i) => i.label === 'xăng')!.id]).toBe(130);
    expect(byKey['bill:' + items.find((i) => i.label === 'icloud')!.id]).toBe(90);
    expect(byKey['buffer']).toBeUndefined();
    expect(byKey['Đi chơi unc'] + byKey['Người yêu']).toBe(1380); // 1.600 − 130 − 90: linh hoạt hút hết, chứng khoán chờ
    expect(byKey['stocks']).toBeUndefined();
  });
});

describe('Thận trọng: cùng ngày có cả thu lẫn chi', () => {
  it('trừ tiền ra trước rồi mới cộng tiền vào → báo hụt dù cuối ngày dư', () => {
    const items = plan().map((i) =>
      i.label === 'học phí' ? { ...i, dateRule: { kind: 'day' as const, day: 5 } } : i,
    );
    const occ = generateOccurrences(items, '2026-12').filter((o) => ['bố cho', 'học phí'].includes(o.label));
    const safe = forecast({ balance: 500 * K, today: '2026-12-01', occurrences: occ, status: {}, mode: 'safe', days: 10, floor: 200 * K });
    const d5 = safe[4];
    expect(d5.min / K).toBe(500 - 1375);
    expect(d5.end / K).toBe(500 - 1375 + 1600);
    expect(d5.low).toBe(true);
    const normal = forecast({ balance: 500 * K, today: '2026-12-01', occurrences: occ, status: {}, mode: 'normal', days: 10, floor: 200 * K });
    expect(normal[4].low).toBe(false);
  });

  it('dời ngày giữ nguyên độ trễ của khoản thu', () => {
    const occ = generateOccurrences(plan({ grace: true }), '2026-12');
    const bo = occ.find((o) => o.label === 'bố cho')!;
    const moved = applyOverrides(occ, { [bo.id]: '2026-12-12' }).find((o) => o.id === bo.id)!;
    expect([moved.expected, moved.latest, moved.moved]).toEqual(['2026-12-12', '2026-12-15', true]);
  });
});

describe('safeToSpend — chỉ trừ khoản chi đã đến hạn', () => {
  const occ = generateOccurrences(plan(), '2026-12'); // claude 600k ngày 2, icloud 90k ngày 8, học phí 1.375k ngày 10, music 35k ngày 18
  const by = (label: string) => occ.find((o) => o.label === label)!;

  it('khoản hạn sau KHÔNG trừ', () => {
    const r = safeToSpend(occ, {}, '2026-12-01', 3000 * K, 200 * K);
    expect(r.reserved).toBe(0);
    expect(r.safe).toBe(2800 * K);
  });

  it('khoản đến hạn hôm nay thì trừ', () => {
    const r = safeToSpend(occ, {}, '2026-12-02', 3000 * K, 200 * K);
    expect(r.reserved).toBe(600 * K);
    expect(r.safe).toBe(2200 * K);
  });

  it('khoản quá hạn chưa trả thì trừ (coi như hôm nay), cộng dồn nhiều khoản', () => {
    const r = safeToSpend(occ, {}, '2026-12-09', 3000 * K, 200 * K);
    expect(r.reserved).toBe(690 * K); // claude + icloud
    expect(r.safe).toBe(2110 * K);
  });

  it('khoản chi đã trả không trừ', () => {
    const status: StatusMap = { [by('claude').id]: { state: 'done' } };
    const r = safeToSpend(occ, status, '2026-12-09', 3000 * K, 200 * K);
    expect(r.reserved).toBe(90 * K);
  });

  it('khoản thu chưa nhận không tính; có thể âm khi thiếu; trừ cả tiền đang giữ và đệm tỷ giá', () => {
    const fx = occ.map((o) => (o.label === 'claude' ? { ...o, amountMax: 618 * K } : o));
    const r = safeToSpend(fx, {}, '2026-12-02', 500 * K, 200 * K, 100 * K);
    expect(r.reserved).toBe(618 * K);
    expect(r.held).toBe(100 * K);
    expect(r.safe).toBe(500 * K - 200 * K - 100 * K - 618 * K);
  });
});
