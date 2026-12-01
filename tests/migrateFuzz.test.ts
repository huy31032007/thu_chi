// Kiểm tra kiểu thuộc tính (property) cho migration v5 → v6: dữ liệu Đi dạy ngẫu nhiên (kể cả dữ liệu hỏng)
// → số dư không đổi, buổi con ⇔ bút toán `ent:*` khớp, mọi buổi hiện được trong kế hoạch tháng của nó, chạy lại không đổi.
import { describe, expect, it } from 'vitest';
import { effectiveItems } from '../src/app/derive';
import { migrate, type AppState } from '../src/app/migrate';
import { repairEntries } from '../src/core/entries';
import { balanceEffect } from '../src/core/ledger';
import type { LedgerEntry } from '../src/core/types';

/** Bộ sinh số giả ngẫu nhiên tất định (mulberry32) để lỗi tái hiện được. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ledgerSum = (xs: readonly LedgerEntry[]) => xs.reduce((s, e) => s + balanceEffect(e), 0);

function genV5(seed: number) {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const monthsList = ['2026-09', '2026-10', '2026-11', '2026-12'];
  const base = { sourceText: '', priority: 0, dateRule: { kind: 'none' }, graceDays: 0, autopay: false, currency: 'VND', fxBufferPct: 0, dateIsGuess: false, isRemainder: false };
  const names = ['Lan', 'Minh', 'Bảo', 'Lan ', 'minh'];
  const months: Record<string, unknown> = {};
  for (const m of monthsList) {
    if (r() < 0.4) continue; // tháng mượn kế hoạch
    const items = [];
    if (r() < 0.5) items.push({ ...base, id: `p-${m}-1`, section: 'income', label: pick(names), unitAmount: 800_000, quantity: 1, amount: 800_000, groupId: 'thu-co-dinh' });
    items.push({ ...base, id: `p-${m}-2`, section: 'expense', label: 'Nhà', unitAmount: 3_000_000, quantity: 1, amount: 3_000_000, groupId: 'chi-co-dinh' });
    months[m] = { id: m, items, groups: r() < 0.5 ? undefined : [{ id: 'thu-co-dinh', section: 'income', name: 'Thu' }, { id: 'chi-co-dinh', section: 'expense', name: 'Chi' }] };
  }
  const students = names.slice(0, int(1, 4)).map((n, i) => ({ id: `s${i}`, name: n, rate: pick([150_000, 200_000, 0, -5, 1.5]), createdAt: '2026-09-01' }));
  const sessions: Record<string, unknown>[] = [];
  const nSes = int(0, 14);
  for (let i = 0; i < nSes; i++) {
    const st = r() < 0.9 ? pick(students).id : 'mo-coi';
    const date = r() < 0.9 ? `${pick(monthsList)}-${String(int(1, 28)).padStart(2, '0')}` : pick(['2026-13-01', '', null, 5]);
    sessions.push({ id: r() < 0.95 ? `t${i}` : 't0', studentId: st, date, rate: pick([150_000, 200_000, 180_000, 0, Number.NaN]) });
  }
  const ledger: Record<string, unknown>[] = [];
  const payments: Record<string, unknown>[] = [];
  const nPay = int(0, 4);
  for (let p = 0; p < nPay; p++) {
    const mine = sessions.filter(() => r() < 0.4);
    if (!mine.length) continue;
    const kind = pick(['lump', 'legacy', 'lost'] as const);
    const amount = pick([300_000, 360_000, 400_000, 1_000_000]);
    const date = `2026-${pick(['10', '11', '12'])}-${String(int(1, 28)).padStart(2, '0')}`;
    const pay: Record<string, unknown> = { id: `pay${p}`, studentId: 's0', date, amount, sessionIds: mine.map((x) => x.id), entryId: '' };
    if (kind === 'lump') {
      pay.entryId = `e${p}`;
      ledger.push({ kind: 'income', id: `e${p}`, date, monthId: date.slice(0, 7), amount, label: 'Thu tiền dạy' });
    } else if (kind === 'legacy') pay.legacyOccIds = [`2026-10:old${p}:0`];
    for (const x of mine) x.paymentId = `pay${p}`;
    payments.push(pay);
  }
  ledger.push({ kind: 'transfer', id: 'b1', date: '2026-10-02', monthId: '2026-10', target: 'buffer', amount: 50_000 });
  ledger.push({ kind: 'expense', id: 'x1', date: '2026-10-03', monthId: '2026-10', amount: 45_000, label: 'cafe', sourceText: 'cafe 45' });
  // Buổi hợp lệ còn lại sau khi bỏ ngày hỏng và trùng id (giữ buổi đầu theo ngày, id) — như migration.
  const seen = new Set<unknown>();
  const kept = sessions
    .filter((s) => typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) && !s.date.startsWith('2026-13'))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)))
    .filter((s) => !seen.has(s.id) && !!seen.add(s.id));
  const legacyTotal = payments
    .filter((p) => !p.entryId && p.legacyOccIds)
    .filter((p) => kept.some((s) => s.paymentId === p.id))
    .reduce((s, p) => s + (p.amount as number), 0);
  const raw = {
    schemaVersion: 5,
    balance: int(0, 10_000) * 1000,
    months,
    status: {},
    ledger: [...ledger, null, 7],
    splits: {},
    overrides: {},
    closedMonths: { '2026-10': { at: '2026-10-31', choice: 'split', leftover: 100, stocks: 60, buffer: 40 } },
    sessions: [],
    students: [...students, null],
    teachSessions: [...sessions, null, 'rác'],
    teachPayments: [...payments, null],
    bufferSaved: 123,
    settings: { floor: 200_000, bufferPct: 10, bufferTarget: 5_000_000 },
  };
  return { raw, legacyTotal, ledgerBefore: ledgerSum(ledger as unknown as LedgerEntry[]) };
}


describe('migration v5 → v6 (thuộc tính, dữ liệu ngẫu nhiên)', () => {
  it('số dư không đổi; buổi ⇔ bút toán khớp; buổi hiện được; idempotent; hai máy ra cùng kết quả', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const { raw, legacyTotal, ledgerBefore } = genV5(seed);
      const s: AppState = migrate(structuredClone(raw));
      const ctx = `seed ${seed}`;
      expect(s.balance, ctx).toBe(raw.balance);
      // Lần thu có bút toán gộp: tổng bút toán giữ nguyên; lần thu kiểu cũ (tiền nằm trong status) thêm đúng số đã thu vào sổ.
      expect(ledgerSum(s.ledger) - ledgerBefore, ctx).toBe(legacyTotal);
      expect(repairEntries(s), ctx).toBe(s);
      for (const e of s.entries) {
        expect(Number.isSafeInteger(e.amount) && e.amount >= 0, ctx).toBe(true);
        expect(effectiveItems(s, e.monthId).some((i) => i.id === e.itemId), ctx).toBe(true);
      }
      expect(new Set(s.entries.map((e) => e.id)).size, ctx).toBe(s.entries.length);
      expect(s.ledger.every((e) => e.kind !== 'transfer' || e.target === 'stocks'), ctx).toBe(true);
      expect(s.closedMonths['2026-10'], ctx).toMatchObject({ stocks: 100 });
      expect('bufferPct' in s.settings || 'bufferSaved' in s || 'students' in s, ctx).toBe(false);
      expect(migrate(structuredClone(s)), ctx).toEqual(s);
      expect(migrate(structuredClone(raw)), ctx).toEqual(s);
    }
  });
});
