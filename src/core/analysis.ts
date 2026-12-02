// Gói thông tin cuối tháng để đưa cho Claude phân tích chi tiêu. Hàm thuần: không đụng DOM/state.

import type { Occurrence, StatusMap } from './cashflow';
import type { MonthId } from './dates';
import { fmtK } from './money';
import { groupIdOf } from './plan';
import type { LedgerEntry, MonthAnalysis, PlanGroup, PlanItem, QuickExpense, Tag } from './types';

export const UNTAGGED = '(chưa gắn nhãn)';

export interface PackInput {
  month: MonthId;
  items: readonly PlanItem[];
  groups: readonly PlanGroup[];
  occurrences: readonly Occurrence[];
  status: StatusMap;
  ledger: readonly LedgerEntry[];
  tags: readonly Tag[];
  /** Tổng kết (từ monthClose) để Claude biết số thu/chi thực tế. */
  close: { actualIncome: number; plannedIncome: number; actualFixed: number; plannedExpense: number; quickInBudget: number; quickUnplanned: number; actualNet: number };
}

export interface SpendLine {
  date?: string;
  label: string;
  amount: number;
  /** "kế hoạch" (khoản cố định đã trả) hoặc "chi nhanh". */
  source: 'kế hoạch' | 'chi nhanh';
  folder?: string;
  tags: string[];
  note?: string;
}

export interface MonthStats {
  lines: SpendLine[];
  total: number;
  byTag: { tag: string; total: number; count: number }[];
  byFolder: { folder: string; total: number }[];
}

/** Mọi khoản chi thực tế trong tháng (khoản cố định đã trả + chi nhanh), kèm nhãn và thư mục. */
export function monthStats(i: PackInput): MonthStats {
  const tagName = (id: string) => i.tags.find((t) => t.id === id)?.name ?? id.replace(/^tag:/, '');
  const itemOf = new Map(i.items.map((x) => [x.id, x]));
  const folderOf = (it: PlanItem) => i.groups.find((g) => g.id === groupIdOf(it, [...i.groups]))?.name ?? 'Khác';
  const lines: SpendLine[] = [];

  for (const o of i.occurrences) {
    if (o.section !== 'expense') continue;
    const st = i.status[o.id];
    if (st?.state !== 'done') continue;
    const it = itemOf.get(o.itemId);
    lines.push({
      date: o.expected,
      label: o.label,
      amount: st.amount ?? o.amount,
      source: 'kế hoạch',
      folder: it ? folderOf(it) : undefined,
      note: it?.note,
      tags: (it?.tags ?? []).map(tagName),
    });
  }
  // Khoản chi không ngày (không có trong occurrences) nhưng đã chi: lấy từ dấu status `${tháng}:${khoản}:${k}`.
  const occIds = new Set(i.occurrences.map((o) => o.id));
  for (const [occId, st] of Object.entries(i.status)) {
    if (occIds.has(occId) || st?.state !== 'done' || typeof st.amount !== 'number' || !occId.startsWith(i.month + ':')) continue;
    const parts = occId.split(':');
    if (parts.length < 3) continue;
    const it = itemOf.get(parts.slice(1, -1).join(':'));
    if (!it || it.section !== 'expense') continue;
    lines.push({ date: st.at, label: it.label, amount: st.amount, source: 'kế hoạch', folder: folderOf(it), tags: (it.tags ?? []).map(tagName) });
  }
  const expFolders = i.groups.filter((g) => g.section === 'expense');
  const defaultFolder = (expFolders.find((g) => g.id === 'chi-them') ?? expFolders[0])?.name;
  for (const e of i.ledger) {
    if (e.kind !== 'expense' || e.monthId !== i.month) continue;
    const q = e as QuickExpense;
    lines.push({ date: q.date, label: q.label, amount: q.amount, source: 'chi nhanh', folder: (q.groupId ? i.groups.find((g) => g.id === q.groupId)?.name : undefined) ?? defaultFolder, tags: (q.tags ?? []).map(tagName) });
  }
  lines.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));

  const tagMap = new Map<string, { total: number; count: number }>();
  const folderMap = new Map<string, number>();
  for (const l of lines) {
    for (const t of l.tags.length ? l.tags : [UNTAGGED]) {
      const cur = tagMap.get(t) ?? { total: 0, count: 0 };
      tagMap.set(t, { total: cur.total + l.amount, count: cur.count + 1 });
    }
    if (l.folder) folderMap.set(l.folder, (folderMap.get(l.folder) ?? 0) + l.amount);
  }
  return {
    lines,
    total: lines.reduce((s, l) => s + l.amount, 0),
    byTag: [...tagMap].map(([tag, v]) => ({ tag, ...v })).sort((a, b) => b.total - a.total),
    byFolder: [...folderMap].map(([folder, total]) => ({ folder, total })).sort((a, b) => b.total - a.total),
  };
}

const vnd = (n: number) => fmtK(n);

/**
 * Văn bản dán thẳng vào Claude: lời nhờ + số liệu tháng. `prev` = thống kê tháng trước (nếu có) để so sánh.
 * Một tháng chưa gắn nhãn khoản nào vẫn phân tích được theo nhãn "(chưa gắn nhãn)", thư mục và tên khoản.
 */
export function buildMonthPack(i: PackInput, prev?: { month: MonthId; stats: MonthStats }, existing?: MonthAnalysis): string {
  const st = monthStats(i);
  const [y, m] = i.month.split('-');
  const out: string[] = [];
  out.push(`# Tổng kết chi tiêu tháng ${Number(m)}/${y}`);
  out.push('');
  out.push(
    'Bạn là cố vấn tài chính cá nhân. Dưới đây là số liệu thu chi của tôi trong một tháng (đơn vị: nghìn đồng, "k"). ' +
      'Hãy phân tích bằng tiếng Việt, ngắn gọn, thực tế: (1) tháng này tiền đi đâu nhiều nhất, (2) khoản nào bất thường hoặc có thể cắt, ' +
      '(3) so với tháng trước nếu có, (4) 3 việc cụ thể nên làm tháng sau, (5) gợi ý nhãn nên đặt thêm để tháng sau phân tích rõ hơn. ' +
      'Trả lời bằng văn bản thường (không bảng quá rộng) để tôi dán lại vào app.',
  );
  out.push('');
  out.push('## Tổng quan');
  out.push(`- Thu thực tế: ${vnd(i.close.actualIncome)} (kế hoạch ${vnd(i.close.plannedIncome)})`);
  out.push(`- Chi cố định thực tế: ${vnd(i.close.actualFixed)} (kế hoạch ${vnd(i.close.plannedExpense)})`);
  out.push(`- Chi trong ngân sách linh hoạt: ${vnd(i.close.quickInBudget)}; chi đột xuất: ${vnd(i.close.quickUnplanned)}`);
  out.push(`- Dư thực tế: ${vnd(i.close.actualNet)}`);
  out.push(`- Tổng chi ghi nhận: ${vnd(st.total)}${prev ? ` (tháng ${Number(prev.month.split('-')[1])}: ${vnd(prev.stats.total)})` : ''}`);
  out.push('');
  out.push('## Chi theo nhãn');
  if (!st.byTag.length) out.push('(chưa có khoản chi nào)');
  for (const t of st.byTag) {
    const p = prev?.stats.byTag.find((x) => x.tag === t.tag);
    out.push(`- ${t.tag === UNTAGGED ? t.tag : '#' + t.tag}: ${vnd(t.total)} (${t.count} khoản)${p ? `, tháng trước ${vnd(p.total)}` : ''}`);
  }
  out.push('');
  if (st.byFolder.length) {
    out.push('## Chi cố định theo thư mục');
    for (const f of st.byFolder) out.push(`- ${f.folder}: ${vnd(f.total)}`);
    out.push('');
  }
  out.push('## Chi tiết từng khoản chi');
  if (!st.lines.length) out.push('(trống)');
  for (const l of st.lines) {
    const d = l.date ? l.date.slice(8) + '/' + l.date.slice(5, 7) : '--';
    out.push(`- ${d} ${l.label}: ${vnd(l.amount)} [${l.source}${l.folder ? ' · ' + l.folder : ''}${l.tags.length ? ' · ' + l.tags.map((t) => '#' + t).join(' ') : ''}]${l.note ? ' — ' + l.note : ''}`);
  }
  const inc = i.occurrences.filter((o) => o.section === 'income');
  const incomeLines = inc.map((o) => `- ${o.label}: ${vnd(i.status[o.id]?.amount ?? o.amount)} (${i.status[o.id]?.state === 'done' ? 'đã nhận' : 'chưa nhận'})`);
  const entryIncome = i.items.filter((x) => x.section === 'income' && (x.entryCount ?? 0) > 0).map((x) => `- ${x.label}: ${vnd(x.entryTotal ?? 0)} từ ${x.entryCount} buổi (đã nhận ${vnd(x.entryReceived ?? 0)})`);
  if (incomeLines.length || entryIncome.length) {
    out.push('');
    out.push('## Khoản thu');
    out.push(...incomeLines, ...entryIncome);
  }
  if (existing) {
    out.push('');
    out.push('## Phân tích lần trước của tháng này (để tham khảo)');
    out.push(existing.text);
  }
  return out.join('\n') + '\n';
}
