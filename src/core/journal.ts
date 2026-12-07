// Sổ thu chi kiểu kế toán: mỗi dòng một lần tiền vào/ra thật, hai cột Thu và Chi. Hàm thuần.

import type { StatusMap } from './cashflow';
import type { ISODate, MonthId } from './dates';
import { planLookup } from './entries';
import type { LedgerEntry, PlanItem } from './types';

export interface JournalRow {
  id: string;
  date: ISODate;
  label: string;
  /** Đồng, ≥ 0: tiền vào (cột Thu). */
  thu: number;
  /** Đồng, ≥ 0: tiền ra (cột Chi). */
  chi: number;
  /** Ghi chú ngắn về nguồn: "kế hoạch", "chi nhanh", "chứng khoán"... */
  note?: string;
  /** Loại dòng: để tổng kết bỏ chuyển chứng khoán và điều chỉnh đối soát khỏi thu/chi tiêu dùng. */
  kind?: 'expense' | 'income' | 'transfer' | 'adjust' | 'plan' | 'saving';
}

export interface JournalInput {
  month: MonthId;
  ledger: readonly LedgerEntry[];
  status: StatusMap;
  months: Record<string, { items: readonly Pick<PlanItem, 'id' | 'label' | 'section'>[] }>;
  /** Tên khoản tiết kiệm theo id (để ghi "Gửi tiết kiệm: Xe máy"). */
  savingsNames?: Readonly<Record<string, string>>;
}

/** Mọi lần tiền thật vào/ra trong tháng, theo ngày tăng dần (cùng ngày giữ thứ tự ghi). */
export function buildJournal(i: JournalInput): JournalRow[] {
  const rows: JournalRow[] = [];
  const itemIn = planLookup(i.months);
  for (const e of i.ledger) {
    if (!e.date.startsWith(i.month)) continue;
    switch (e.kind) {
      case 'expense':
        rows.push({ id: e.id, date: e.date, label: e.label, thu: 0, chi: e.amount, note: e.paysItemId ? 'nộp học phí' : 'chi nhanh', kind: 'expense' });
        break;
      case 'income':
        rows.push({ id: e.id, date: e.date, label: e.label, thu: e.amount, chi: 0, kind: 'income' });
        break;
      case 'transfer':
        rows.push({ id: e.id, date: e.date, label: 'Chuyển chứng khoán', thu: 0, chi: e.amount, note: e.note, kind: 'transfer' });
        break;
      case 'saving': {
        const name = i.savingsNames?.[e.goalId];
        if (e.amount > 0) rows.push({ id: e.id, date: e.date, label: name ? `Gửi tiết kiệm: ${name}` : 'Gửi tiết kiệm', thu: 0, chi: e.amount, note: e.note, kind: 'saving' });
        else if (e.amount < 0) rows.push({ id: e.id, date: e.date, label: name ? `Rút tiết kiệm: ${name}` : 'Rút tiết kiệm', thu: -e.amount, chi: 0, note: e.note, kind: 'saving' });
        break;
      }
      case 'adjust':
        if (e.delta > 0) rows.push({ id: e.id, date: e.date, label: 'Điều chỉnh đối soát', thu: e.delta, chi: 0, kind: 'adjust' });
        else if (e.delta < 0) rows.push({ id: e.id, date: e.date, label: 'Điều chỉnh đối soát', thu: 0, chi: -e.delta, kind: 'adjust' });
        break;
      default:
        break;
    }
  }
  for (const [occId, st] of Object.entries(i.status)) {
    if (st?.state !== 'done' || typeof st.amount !== 'number' || !st.at || !st.at.startsWith(i.month)) continue;
    const parts = occId.split(':'); // `${tháng}:${khoản}:${chỉ số}`
    if (parts.length < 3) continue;
    const it = itemIn(parts[0], parts.slice(1, -1).join(':'));
    if (!it || (it.section !== 'income' && it.section !== 'expense')) continue;
    rows.push({
      id: `st:${occId}`,
      date: st.at,
      label: it.label,
      thu: it.section === 'income' ? st.amount : 0,
      chi: it.section === 'expense' ? st.amount : 0,
      kind: 'plan',
    });
  }
  return rows.map((r, n) => ({ r, n })).sort((a, b) => a.r.date.localeCompare(b.r.date) || a.n - b.n).map((x) => x.r);
}

export interface JournalTotals {
  thu: number;
  chi: number;
  net: number;
}

export function journalTotals(rows: readonly JournalRow[]): JournalTotals {
  const thu = rows.reduce((a, r) => a + r.thu, 0);
  const chi = rows.reduce((a, r) => a + r.chi, 0);
  return { thu, chi, net: thu - chi };
}

/** Chênh lệch thu − chi theo từng ngày (ngày không có phát sinh thì không có khoá). */
export function dailyNet(rows: readonly JournalRow[]): Map<ISODate, number> {
  const m = new Map<ISODate, number>();
  for (const r of rows) m.set(r.date, (m.get(r.date) ?? 0) + r.thu - r.chi);
  return m;
}

/** Tổng tiền nhận (thu) và tiêu (chi) theo từng ngày — để ô lịch hiện riêng hai số như app ngân hàng. */
export function dailyTotals(rows: readonly JournalRow[]): Map<ISODate, { thu: number; chi: number }> {
  const m = new Map<ISODate, { thu: number; chi: number }>();
  for (const r of rows) {
    const cur = m.get(r.date) ?? { thu: 0, chi: 0 };
    m.set(r.date, { thu: cur.thu + r.thu, chi: cur.chi + r.chi });
  }
  return m;
}
