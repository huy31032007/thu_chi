import { monthOf, type MonthId } from '../core/dates';
import { budgetLines, effectiveBudgets } from '../core/budget';
import { computeMetrics, computeScore, type HealthInput, type Metric, type MonthFlow, type Score } from '../core/health';
import { buildJournal } from '../core/journal';
import { fmtK } from '../core/money';
import { monthExpenseTxns } from './derive';
import type { AppState } from './migrate';
import { activeDays, combinedUsage, deviceCount, eventName, usageTotals } from './usage';

/** Thu / chi tiêu dùng thực tế của một tháng, từ sổ thu chi (bỏ chuyển chứng khoán, gửi/rút tiết kiệm và điều chỉnh đối soát). */
export function monthFlow(s: AppState, m: MonthId): MonthFlow {
  const rows = buildJournal({ month: m, ledger: s.ledger, status: s.status, months: s.months });
  let income = 0;
  let spend = 0;
  for (const r of rows) {
    if (r.kind === 'adjust' || r.kind === 'saving') continue;
    income += r.thu;
    if (r.kind !== 'transfer') spend += r.chi;
  }
  return { month: m, income, spend };
}

/** Các tháng đã qua (trước `m`) có phát sinh thật, cũ → mới, tối đa 12 tháng. */
export function pastFlows(s: AppState, m: MonthId): MonthFlow[] {
  const ids = new Set<MonthId>();
  for (const e of s.ledger) ids.add(monthOf(e.date));
  for (const st of Object.values(s.status)) if (st?.state === 'done' && st.at) ids.add(monthOf(st.at));
  const out: MonthFlow[] = [];
  for (const id of [...ids].filter((x) => x < m).sort().slice(-12)) {
    const f = monthFlow(s, id);
    if (f.income > 0 || f.spend > 0) out.push(f);
  }
  return out;
}

export function healthInput(s: AppState, m: MonthId): HealthInput {
  const budgets = effectiveBudgets(s.budgets, m, s.tags.map((x) => x.id));
  const lines = budgetLines(budgets, monthExpenseTxns(s, m));
  const unplanned = s.ledger.reduce((a, e) => (e.kind === 'expense' && e.monthId === m && !e.paysItemId ? a + e.amount : a), 0);
  return {
    current: monthFlow(s, m),
    history: pastFlows(s, m),
    unplanned,
    budgets: lines.map((l) => ({ limit: l.budget.limit, spent: l.spent })),
    balance: s.balance,
  };
}

export function monthHealth(s: AppState, m: MonthId): { input: HealthInput; metrics: Metric[]; score: Score } {
  const input = healthInput(s, m);
  const metrics = computeMetrics(input);
  return { input, metrics, score: computeScore(metrics) };
}

/** Văn bản chỉ số + cách dùng app 30 ngày, dán vào gói gửi Claude. */
export function healthPackText(s: AppState, m: MonthId): string {
  const { input, metrics, score } = monthHealth(s, m);
  const out: string[] = ['', '## Chỉ số sức khoẻ dòng tiền (app tính, ngưỡng là quy ước sản phẩm)'];
  out.push(`Thu ${fmtK(input.current.income)}, chi tiêu dùng ${fmtK(input.current.spend)}, số dư ${fmtK(input.balance)}, ${input.history.length} tháng lịch sử.`);
  for (const x of metrics) out.push(`- ${x.name}: ${x.display || 'chưa tính được'}${x.level ? ` (${{ good: 'tốt', mid: 'trung bình', bad: 'kém' }[x.level]})` : ''}. ${x.comment}`);
  out.push(score.value === null ? 'Điểm: chưa tính được.' : `Điểm tạm tính ${Math.round(score.value)}/100 (bao phủ ${score.coverage}/100 trọng số${score.official ? '' : ', chưa đủ 70 nên chưa chính thức'}).`);
  const u30 = combinedUsage(s.usage);
  const use = usageTotals(30, undefined, u30);
  if (use.length) {
    out.push('', '## Cách dùng app 30 ngày gần nhất', `Số ngày có mở app: ${activeDays(30, undefined, u30)}/30 (gộp ${deviceCount(u30)} thiết bị).`);
    for (const u of use.slice(0, 15)) out.push(`- ${eventName(u.event)}: ${u.count}`);
  }
  return out.join('\n');
}
