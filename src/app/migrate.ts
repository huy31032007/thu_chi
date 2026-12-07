// Chuyển dữ liệu cũ (IndexedDB hoặc file sao lưu) lên schema hiện tại. Hàm thuần, không đụng DOM.
// Nguyên tắc: không bao giờ làm mất dữ liệu; trường lạ được giữ nguyên.

import type { DateOverrides, SplitRow, StatusMap } from '../core/cashflow';
import { DEFAULT_CUT_ORDER } from '../core/engine';
import { isValidISO, type ISODate, type MonthId } from '../core/dates';
import { DEFAULT_ALIASES, type Aliases } from '../core/parser/line';
import { isEducationLabel } from '../core/classify';
import { groupIdOf } from '../core/plan';
import { fold } from '../core/money';
import { foldMonthStatus, unfoldCarriedMonthStatus } from '../core/entries';
import { foldTuitionStatus } from '../core/sessions';
import type { Budget } from '../core/budget';
import { cleanItems, type SavingsGoal } from '../core/savings';
import { sanitizeSynced, type SyncedUsage } from './usage';
import type { BalanceAdjustment, CutKey, ExtraIncome, ItemEntry, LedgerEntry, MonthAnalysis, PlanGroup, PlanItem, SessionLog, Tag, TransferOut, WalletTag } from '../core/types';

export const SCHEMA_VERSION = 10;

export interface MonthData {
  id: MonthId;
  items: PlanItem[];
  /** Thư mục bên dưới Thu/Chi (từ schema 3). */
  groups?: PlanGroup[];
  createdFrom?: MonthId;
}

export interface SplitSnapshot {
  inflowOccId: string;
  monthId: MonthId;
  label: string;
  received: number;
  rows: SplitRow[];
  done: string[];
  waiting: string | null;
  windowEnd?: ISODate;
  createdAt: ISODate;
  /** Khoản tiền vào ngoài kế hoạch (bút toán ExtraIncome). */
  extraEntryId?: string;
}

export interface ClosedMonth {
  at: ISODate;
  choice: 'split' | 'carry';
  leftover: number;
  stocks: number;
}

export interface Settings {
  /** Mức giữ lại (đồng). */
  floor: number;
  bareUnit: number;
  /** Đã tạo sẵn nhãn "Giáo dục" (một lần; xoá rồi thì không tạo lại). */
  eduSeeded?: boolean;
  /** Người dùng đã xoá nhãn Giáo dục mặc định: không tạo lại / không để đồng bộ làm sống lại. */
  eduDeleted?: boolean;
  aliases: Aliases;
  cutOrder: CutKey[];
  /** Thời điểm sao lưu gần nhất (ISO timestamp). */
  lastBackupAt?: string;
}

export interface AppState {
  schemaVersion: number;
  months: Record<MonthId, MonthData>;
  status: StatusMap;
  /** Số dư hiện có ở ví chi tiêu (đồng). */
  balance: number;
  balanceSetAt?: ISODate;
  splits: Record<string, SplitSnapshot>;
  ledger: LedgerEntry[];
  overrides: DateOverrides;
  closedMonths: Record<MonthId, ClosedMonth>;
  /** Sổ buổi học (khoản chi theo buổi, từ schema 4). */
  sessions: SessionLog[];
  /** Buổi con của các khoản thu (từ schema 6): ngày, số tiền, đã nhận hay chưa. */
  entries: ItemEntry[];
  /** Nhãn người dùng tự đặt (từ schema 7). */
  tags: Tag[];
  /** Phân tích chi tiêu theo tháng (từ schema 7). */
  analyses: MonthAnalysis[];
  /** Hạn mức chi theo nhãn từng tháng ("đã chi" luôn tính lại, không lưu). */
  budgets: Budget[];
  /** Khoản tiết kiệm (từ schema 9). Tiền đã để dành tính từ bút toán 'saving' trong sổ, không lưu ở đây. */
  savings: SavingsGoal[];
  /** Số đếm cách dùng app theo máy (mỗi máy ghi khoá của mình). Chỉ thống kê, không ảnh hưởng tiền. */
  usage?: SyncedUsage;
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  floor: 200_000,
  bareUnit: 1000,
  aliases: { ...DEFAULT_ALIASES },
  cutOrder: [...DEFAULT_CUT_ORDER],
};

export function emptyState(): AppState {
  return {
    schemaVersion: SCHEMA_VERSION,
    months: {},
    status: {},
    balance: 0,
    splits: {},
    ledger: [],
    overrides: {},
    closedMonths: {},
    sessions: [],
    entries: [],
    tags: [],
    analyses: [],
    budgets: [],
    savings: [],
    settings: { ...DEFAULT_SETTINGS, aliases: { ...DEFAULT_ALIASES }, cutOrder: [...DEFAULT_CUT_ORDER] },
  };
}

/** Đoán loại ví từ tên thẻ/ví người dùng gõ ở bản cũ. */
export function guessWallet(account: string | undefined, autopay: boolean): WalletTag | undefined {
  const a = (account ?? '').toLowerCase();
  if (/visa|master|thẻ|the |card|jcb|amex/.test(a)) return 'card';
  if (/tiền mặt|tien mat|cash/.test(a)) return 'cash';
  if (/bank|ngân hàng|ngan hang|vcb|vietcombank|techcom|tcb|mb|acb|bidv|tpbank|momo|zalopay/.test(a)) return 'bank';
  return autopay ? 'card' : undefined;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const objs = <T>(x: unknown): T[] => (Array.isArray(x) ? (x.filter(isObj) as T[]) : []);
const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : d);

function migrateItem(raw: Record<string, unknown>): PlanItem {
  const it = raw as unknown as PlanItem;
  const fx = num(raw.fxBufferPct, 0);
  return {
    ...it,
    graceDays: num(raw.graceDays, 0),
    fxBufferPct: typeof raw.fxBufferPct === 'number' ? raw.fxBufferPct : 0,
    autopay: !!raw.autopay,
    dateIsGuess: !!raw.dateIsGuess,
    isRemainder: !!raw.isRemainder,
    currency: raw.currency === 'USD' || raw.currency === 'VND' ? raw.currency : fx > 0 ? 'USD' : 'VND',
    wallet: (raw.wallet as WalletTag | undefined) ?? guessWallet(raw.account as string | undefined, !!raw.autopay),
  };
}


// ───────────── Hành vi ĐÓNG BĂNG của schema ≤ 4 ─────────────
// Các hàm dưới đây là bản sao cục bộ của cách xếp thư mục/theo buổi tại thời điểm schema 3–4,
// để migration cũ luôn cho cùng một kết quả dù module kế hoạch hiện tại đã đổi (vd bỏ thư mục "Giáo dục (dạy học)").

const G_INCOME_EDU = 'thu-giao-duc';
const G_EXPENSE_EDU = 'chi-giao-duc';
const G_INCOME_FIXED = 'thu-co-dinh';
const G_EXPENSE_FIXED = 'chi-co-dinh';
const G_EXPENSE_EXTRA = 'chi-them';

const LEGACY_GROUPS: readonly PlanGroup[] = [
  { id: G_INCOME_EDU, section: 'income', name: 'Giáo dục (dạy học)' },
  { id: G_INCOME_FIXED, section: 'income', name: 'Các khoản thu cố định' },
  { id: G_EXPENSE_EDU, section: 'expense', name: 'Giáo dục (đi học)' },
  { id: G_EXPENSE_FIXED, section: 'expense', name: 'Các khoản chi cố định' },
  { id: G_EXPENSE_EXTRA, section: 'expense', name: 'Các khoản chi tiêu thêm' },
];

const legacyIsEduGroup = (id: string) => id === G_INCOME_EDU || id === G_EXPENSE_EDU;

function legacyGroupsOrDefault(groups: readonly PlanGroup[] | undefined): PlanGroup[] {
  return groups && groups.length ? [...groups] : LEGACY_GROUPS.map((g) => ({ ...g }));
}

function legacyWithEducationGroups(groups: readonly PlanGroup[]): PlanGroup[] {
  const out = [...groups];
  for (const def of LEGACY_GROUPS.filter((g) => legacyIsEduGroup(g.id))) {
    if (out.some((g) => g.id === def.id)) continue;
    const first = out.findIndex((g) => g.section === def.section);
    out.splice(first < 0 ? out.length : first, 0, { ...def });
  }
  return out;
}

function legacyAutoSession(it: PlanItem): PlanItem {
  if (it.bySession !== undefined || !it.groupId || !legacyIsEduGroup(it.groupId)) return it;
  return Number.isInteger(it.quantity) && it.quantity > 1 ? { ...it, bySession: true } : it;
}

function legacyToGrouped(it: PlanItem): PlanItem {
  if (it.section === 'allocation') {
    if (it.isRemainder) return it;
    return { ...it, section: 'expense', groupId: G_EXPENSE_EXTRA, priority: 2, cutKey: undefined, dateRule: { kind: 'none' }, dateIsGuess: false };
  }
  if (it.groupId) return legacyAutoSession(it);
  const edu = isEducationLabel(it.label);
  const gid = it.section === 'income' ? (edu ? G_INCOME_EDU : G_INCOME_FIXED) : edu ? G_EXPENSE_EDU : G_EXPENSE_FIXED;
  return legacyAutoSession({ ...it, groupId: gid });
}

/** v1 → v2: thêm sổ phát sinh, ghi đè ngày, chốt tháng, ví/tiền tệ; chuyển các lần đã chuyển quỹ/chứng khoán thành bút toán. */
function v1to2(r: Record<string, unknown>): Record<string, unknown> {
  const months: Record<string, MonthData> = {};
  for (const [k, m] of Object.entries(isObj(r.months) ? r.months : {})) {
    if (!isObj(m)) continue;
    const items = Array.isArray(m.items) ? m.items.filter(isObj).map(migrateItem) : [];
    months[k] = { ...(m as unknown as MonthData), id: k, items };
  }
  const ledger: LedgerEntry[] = [];
  const splits = isObj(r.splits) ? (r.splits as Record<string, SplitSnapshot>) : {};
  for (const sp of Object.values(splits)) {
    for (const row of sp.rows ?? []) {
      if (((row.kind as string) === 'buffer' || row.kind === 'stocks') && sp.done?.includes(row.key)) {
        // Số dư bản cũ đã trừ khoản này rồi → chỉ ghi lại lịch sử, không trừ lần nữa.
        const t: TransferOut = {
          kind: 'transfer',
          id: `split:${sp.inflowOccId}:${row.key}`,
          date: sp.createdAt,
          monthId: sp.monthId,
          target: 'stocks', // bản cũ còn 'buffer' → v5to6 đã gộp về 'stocks'; ở đây ghi thẳng (không đổi số dư)
          amount: row.amount,
        };
        ledger.push(t);
      }
    }
  }
  return { ...r, months, ledger, overrides: {}, closedMonths: {}, schemaVersion: 2 };
}

/** v2 → v3: thêm thư mục Thu/Chi; bỏ phần Linh hoạt (khoản phân bổ thường → "Các khoản chi tiêu thêm"). */
function v2to3(r: Record<string, unknown>): Record<string, unknown> {
  const months: Record<string, MonthData> = {};
  for (const [k, m] of Object.entries(isObj(r.months) ? r.months : {})) {
    if (!isObj(m)) continue;
    const md = m as unknown as MonthData;
    const items = Array.isArray(md.items) ? md.items.map(legacyToGrouped) : [];
    months[k] = { ...md, items, groups: legacyGroupsOrDefault(md.groups) };
  }
  return { ...r, months, schemaVersion: 3 };
}

/**
 * v3 → v4: thêm sổ buổi; chèn thư mục Giáo dục lên đầu mỗi nhóm; chuyển các khoản dạy/học có sẵn
 * (đang nằm ở thư mục cố định mặc định) vào đó; khoản giáo dục có nhiều buổi → tính theo buổi.
 */
export function v3to4(r: Record<string, unknown>): Record<string, unknown> {
  const months: Record<string, MonthData> = {};
  for (const [k, m] of Object.entries(isObj(r.months) ? r.months : {})) {
    if (!isObj(m)) continue;
    const md = m as unknown as MonthData;
    const groups = legacyWithEducationGroups(legacyGroupsOrDefault(md.groups));
    const items = (Array.isArray(md.items) ? md.items : []).map((it) => {
      let x = it;
      const inDefaultFixed = !x.groupId || x.groupId === G_INCOME_FIXED || x.groupId === G_EXPENSE_FIXED;
      if ((x.section === 'income' || x.section === 'expense') && inDefaultFixed && isEducationLabel(x.label)) {
        x = { ...x, groupId: x.section === 'income' ? G_INCOME_EDU : G_EXPENSE_EDU };
      }
      return legacyAutoSession(x);
    });
    months[k] = { ...md, groups, items };
  }
  return { ...r, months, sessions: [], schemaVersion: 4 };
}

/** Dữ liệu do phiên bản app mới hơn ghi ra (schemaVersion lớn hơn bản này hiểu). */
export class NewerSchemaError extends Error {
  constructor() {
    super('File sao lưu từ phiên bản app mới hơn. Hãy cập nhật app.');
  }
}

// Kiểu của module Đi dạy (schema 5) — chỉ còn dùng để đọc dữ liệu cũ trong migration.
interface LStudent {
  id: string;
  name: string;
  rate: number;
  archived?: boolean;
  createdAt: ISODate;
}
interface LSession {
  id: string;
  studentId: string;
  date: ISODate;
  note?: string;
  rate: number;
  paymentId?: string;
}
interface LPayment {
  id: string;
  studentId: string;
  date: ISODate;
  amount: number;
  sessionIds: string[];
  entryId: string;
  legacyOccIds?: string[];
}

const normalizeName = (s: string) => s.replace(/\s+/g, ' ').trim();

const THU_GIAO_DUC = 'thu-giao-duc';
const validRate = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;

/**
 * v4 → v5: thêm Đi dạy (học sinh, buổi dạy, lần thu). Các khoản thu theo buổi cũ được gom thành học sinh
 * (id tất định từ tên + đơn giá, nên hai máy cùng migrate ra cùng kết quả), mỗi buổi đã ghi thành một TeachSession
 * chưa thu, rồi khoản và sổ buổi của chúng bị bỏ khỏi kế hoạch. Khoản CHI theo buổi (đi học) giữ nguyên.
 */
export function v4to5(r: Record<string, unknown>): Record<string, unknown> {
  const monthsIn = isObj(r.months) ? r.months : {};
  const monthIds = Object.keys(monthsIn).sort();
  const logsIn: SessionLog[] = Array.isArray(r.sessions) ? (r.sessions as SessionLog[]) : [];

  // itemId → học sinh (hoặc null nếu đơn giá không hợp lệ: vẫn xoá khoản, không tạo học sinh).
  const itemStudent = new Map<string, { id: string; rate: number } | null>();
  const students = new Map<string, LStudent>();
  const months: Record<string, unknown> = {};

  for (const k of monthIds) {
    const m = monthsIn[k];
    if (!isObj(m) || !Array.isArray(m.items)) {
      months[k] = m;
      continue;
    }
    const kept: unknown[] = [];
    const removed: PlanItem[] = [];
    for (const raw of m.items) {
      const it = raw as PlanItem;
      if (isObj(raw) && it.section === 'income' && it.bySession === true) removed.push(it);
      else kept.push(raw);
    }
    for (const it of removed) {
      const name = normalizeName(String(it.label ?? ''));
      if (!name || !validRate(it.unitAmount)) {
        itemStudent.set(it.id, null);
        continue;
      }
      const id = `st:${fold(name)}:${it.unitAmount}`;
      itemStudent.set(it.id, { id, rate: it.unitAmount });
      if (!students.has(id)) students.set(id, { id, name, rate: it.unitAmount, createdAt: `${k}-01` });
    }
    // Bỏ thư mục "Giáo dục (dạy học)" nếu không còn khoản nào trong đó (ở mọi tháng, kể cả tháng không có khoản theo buổi).
    let groups = m.groups;
    if (Array.isArray(groups)) {
      const gs = groups as PlanGroup[];
      const used = (kept as PlanItem[]).some((it) => isObj(it) && groupIdOf(it, gs) === THU_GIAO_DUC);
      if (!used) groups = gs.filter((g) => g.id !== THU_GIAO_DUC);
    }
    months[k] = removed.length || groups !== m.groups ? { ...m, items: kept, groups } : m;
  }

  // Lần phát sinh "đã nhận" của khoản thu theo buổi (bản cũ): tiền tháng đó ĐÃ vào số dư.
  // Buổi của tháng đó phải thành "Đã thu" (lần thu cũ), không thì người dùng thu lại lần nữa → đếm đôi tiền.
  const statusIn = isObj(r.status) ? (r.status as StatusMap) : {};
  const doneOcc = new Map<string, { ids: string[]; amount: number; at?: ISODate }>(); // `${monthId}:${itemId}` → …
  for (const [occId, st] of Object.entries(statusIn)) {
    if (!isObj(st) || st.state !== 'done') continue;
    const parts = occId.split(':');
    if (parts.length < 3) continue;
    const key = parts.slice(0, -1).join(':');
    if (!itemStudent.get(parts.slice(1, -1).join(':'))) continue;
    const g = doneOcc.get(key) ?? { ids: [], amount: 0 };
    g.ids.push(occId);
    if (typeof st.amount === 'number' && Number.isFinite(st.amount)) g.amount += Math.round(st.amount);
    if (typeof st.at === 'string' && isValidISO(st.at) && (!g.at || st.at > g.at)) g.at = st.at;
    doneOcc.set(key, g);
  }

  // Buổi đã ghi → TeachSession; log của khoản thu bị gỡ khỏi sổ buổi.
  const earliest = new Map<string, ISODate>();
  const made: LSession[] = [];
  const legacyPay = new Map<string, { studentId: string; sessionIds: string[]; rates: number; lastDate: ISODate }>();
  const keptLogs: SessionLog[] = [];
  for (const log of logsIn) {
    if (!isObj(log) || !itemStudent.has(log.itemId)) {
      keptLogs.push(log);
      continue;
    }
    const st = itemStudent.get(log.itemId);
    if (!st) continue;
    const n = Number.isInteger(log.count) && log.count > 0 ? log.count : 0;
    if (n === 0) continue;
    if (typeof log.date !== 'string' || !isValidISO(log.date)) {
      keptLogs.push(log); // ngày hỏng: không tạo buổi (sẽ làm hỏng tính theo tháng) nhưng không vứt dữ liệu
      continue;
    }
    const key = `${log.monthId}:${log.itemId}`;
    const paid = doneOcc.has(key);
    for (let i = 0; i < n; i++) {
      const id = `ts:${log.id}:${i}`;
      made.push({ id, studentId: st.id, date: log.date, rate: st.rate, ...(paid ? { paymentId: `tp:${key}` } : {}) });
      if (paid) {
        const p = legacyPay.get(key) ?? { studentId: st.id, sessionIds: [], rates: 0, lastDate: log.date };
        p.sessionIds.push(id);
        p.rates += st.rate;
        if (log.date > p.lastDate) p.lastDate = log.date;
        legacyPay.set(key, p);
      }
    }
    if (!earliest.get(st.id) || log.date < earliest.get(st.id)!) earliest.set(st.id, log.date);
  }
  const payments: LPayment[] = [...legacyPay].map(([key, p]) => {
    const occ = doneOcc.get(key)!;
    return {
      id: `tp:${key}`,
      studentId: p.studentId,
      date: occ.at ?? p.lastDate,
      // Số tiền thật đã nhận ở bản cũ (có thể khác Σ đơn giá nếu nhận theo số buổi dự kiến).
      amount: occ.amount > 0 ? occ.amount : p.rates,
      sessionIds: p.sessionIds,
      entryId: '',
      legacyOccIds: occ.ids.sort(),
    };
  });
  for (const [id, st] of students) {
    const d = earliest.get(id);
    if (d) students.set(id, { ...st, createdAt: d });
  }

  const oldStudents = Array.isArray(r.students) ? (r.students as LStudent[]) : [];
  const oldSessions = Array.isArray(r.teachSessions) ? (r.teachSessions as LSession[]) : [];
  const haveS = new Set(oldStudents.map((x) => x.id));
  const haveT = new Set(oldSessions.map((x) => x.id));
  return {
    ...r,
    months,
    sessions: keptLogs,
    students: [...oldStudents, ...[...students.values()].filter((x) => !haveS.has(x.id))],
    teachSessions: [...oldSessions, ...made.filter((x) => !haveT.has(x.id))],
    teachPayments: [...(Array.isArray(r.teachPayments) ? (r.teachPayments as LPayment[]) : []), ...payments],
    schemaVersion: 5,
  };
}

const V6_INCOME_GROUP: PlanGroup = { id: G_INCOME_FIXED, section: 'income', name: 'Các khoản thu cố định' };
const V6_DEFAULT_GROUPS: readonly PlanGroup[] = [
  V6_INCOME_GROUP,
  { id: G_EXPENSE_EDU, section: 'expense', name: 'Giáo dục (đi học)' },
  { id: G_EXPENSE_FIXED, section: 'expense', name: 'Các khoản chi cố định' },
  { id: G_EXPENSE_EXTRA, section: 'expense', name: 'Các khoản chi tiêu thêm' },
];

const monthOfIso = (d: string) => d.slice(0, 7);
const validDate = (x: unknown): x is ISODate => typeof x === 'string' && isValidISO(x);

/**
 * v5 → v6: bỏ module Đi dạy và Quỹ dự phòng.
 *
 * Đi dạy → khoản thu có buổi con: mỗi (học sinh, tháng có buổi) thành một khoản thu (dùng lại khoản cùng tên trong tháng đó,
 * không có thì tạo `ti:<học sinh>:<tháng>`), mỗi buổi dạy thành `ItemEntry` `te:<buổi>`.
 *
 * Số dư KHÔNG đổi: lần thu có bút toán gộp (`entryId`) → gỡ bút toán gộp và bảng chia `extra:<entryId>` (các bút toán
 * `split:extra:<entryId>:*` đã chuyển tiền giữ nguyên), thay bằng `ent:te:<buổi>` cho từng buổi đã thu + một bút toán
 * "Điều chỉnh khi chuyển đổi" nếu Σ đơn giá khác số tiền đã thu. Lần thu kiểu cũ (tiền đã nằm trong `status`, không có bút toán)
 * → buổi `received` + bút toán `ent:` ghi vào sổ nhưng KHÔNG đổi `balance` (tiền đã có sẵn trong số dư).
 *
 * Quỹ dự phòng → gộp vào Chứng khoán: bút toán chuyển `buffer` đổi nhãn `stocks` (số dư giữ nguyên), hàng chia `buffer` đã chuyển
 * thành hàng `stocks` (giữ key/số tiền để bỏ-chuyển vẫn gỡ đúng bút toán), hàng chưa chuyển bị bỏ, `closedMonths.buffer` cộng vào `stocks`.
 * Idempotent: chạy lại trên dữ liệu đã chuyển không đổi gì.
 */
export function v5to6(r: Record<string, unknown>): Record<string, unknown> {
  const monthsIn = isObj(r.months) ? r.months : {};
  const months: Record<string, unknown> = { ...monthsIn };
  const touched = new Set<string>();

  const students = new Map<string, LStudent>();
  for (const x of objs<LStudent>(r.students)) if (typeof x.id === 'string') students.set(x.id, x);
  const payments = new Map<string, LPayment>();
  for (const x of objs<LPayment>(r.teachPayments)) if (typeof x.id === 'string') payments.set(x.id, x);
  // Buổi trùng id (dữ liệu hỏng) chỉ giữ một: không thì một buổi bị cộng hai lần vào Σ đã thu → bút toán điều chỉnh sai → lệch sổ.
  const seenSes = new Set<string>();
  const sessions = objs<LSession>(r.teachSessions)
    .filter((x) => typeof x.id === 'string' && typeof x.studentId === 'string' && validDate(x.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .filter((x) => !seenSes.has(x.id) && !!seenSes.add(x.id));

  /** Tháng đang làm việc: tháng chưa có kế hoạch riêng thì chép kế hoạch mượn của tháng trước (giữ nguyên những gì người dùng đang thấy). */
  const work = (k: string): MonthData => {
    if (touched.has(k)) return months[k] as MonthData;
    const cur = isObj(monthsIn[k]) ? (monthsIn[k] as unknown as MonthData) : undefined;
    let md: MonthData;
    if (cur && Array.isArray(cur.items) && cur.items.length) md = { ...cur, items: [...cur.items] };
    else {
      const from = Object.keys(monthsIn)
        .filter((x) => x < k && isObj(monthsIn[x]) && Array.isArray((monthsIn[x] as { items?: unknown }).items) && ((monthsIn[x] as { items: unknown[] }).items.length > 0))
        .sort()
        .pop();
      const src = from ? (monthsIn[from] as unknown as MonthData) : undefined;
      md = {
        ...(cur ?? {}),
        id: k,
        items: src ? [...src.items] : [],
        groups: cur?.groups?.length ? [...cur.groups] : src?.groups?.length ? [...src.groups] : V6_DEFAULT_GROUPS.map((g) => ({ ...g })),
        ...(src && !cur?.createdFrom ? { createdFrom: from } : {}),
      } as MonthData;
    }
    months[k] = md;
    touched.add(k);
    return md;
  };

  const newEntries: ItemEntry[] = [];
  const convertedItem = new Map<string, string>(); // `${studentId}:${month}` → itemId
  const entryOf = new Map<string, ItemEntry>(); // sessionId → entry
  const sessionLabel = new Map<string, string>();

  for (const ses of sessions) {
    const month = monthOfIso(ses.date);
    const st = students.get(ses.studentId);
    const name = normalizeName(st?.name ?? '') || 'Học sinh';
    const key = `${ses.studentId}:${month}`;
    let itemId = convertedItem.get(key);
    if (!itemId) {
      const md = work(month);
      const items = md.items as PlanItem[];
      const want = fold(name);
      const hit = items.find((it) => isObj(it) && it.section === 'income' && fold(normalizeName(String(it.label ?? ''))) === want);
      if (hit) {
        itemId = hit.id;
        if (!hit.tracksEntries) md.items = items.map((it) => (it === hit ? { ...it, tracksEntries: true } : it));
      } else {
        itemId = `ti:${ses.studentId}:${month}`;
        let groups = md.groups ? [...md.groups] : [...V6_DEFAULT_GROUPS];
        let gid = groups.find((g) => g.id === G_INCOME_FIXED && g.section === 'income')?.id ?? groups.find((g) => g.section === 'income')?.id;
        if (!gid) {
          groups = [{ ...V6_INCOME_GROUP }, ...groups];
          gid = V6_INCOME_GROUP.id;
        }
        const rt = st?.rate;
        const rate = validRate(rt) ? rt : 0;
        const item: PlanItem = {
          id: itemId,
          section: 'income',
          sourceText: name,
          label: name,
          unitAmount: rate,
          quantity: 1,
          amount: 0,
          priority: 0,
          isRemainder: false,
          dateRule: { kind: 'none' },
          graceDays: 0,
          autopay: false,
          currency: 'VND',
          fxBufferPct: 0,
          dateIsGuess: false,
          groupId: gid,
          tracksEntries: true,
        };
        if (!items.some((it) => isObj(it) && it.id === itemId)) md.items = [...items, item];
        md.groups = groups;
      }
      convertedItem.set(key, itemId);
    }
    const pay = ses.paymentId ? payments.get(ses.paymentId) : undefined;
    const note = typeof ses.note === 'string' ? ses.note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const e: ItemEntry = {
      id: `te:${ses.id}`,
      itemId,
      monthId: month,
      date: ses.date,
      amount: Number.isSafeInteger(ses.rate) && ses.rate >= 0 ? ses.rate : 0,
      ...(note ? { note } : {}),
      received: !!pay,
      ...(pay && validDate(pay.date) ? { receivedAt: pay.date } : {}),
    };
    newEntries.push(e);
    entryOf.set(ses.id, e);
    sessionLabel.set(ses.id, name);
  }

  // ── Sổ phát sinh: giữ số dư ──
  let ledger = objs<LedgerEntry>(r.ledger);
  let splits: Record<string, SplitSnapshot> = isObj(r.splits) ? { ...(r.splits as Record<string, SplitSnapshot>) } : {};
  const paidBy = new Map<string, LSession[]>();
  for (const ses of sessions) if (ses.paymentId && payments.has(ses.paymentId)) paidBy.set(ses.paymentId, [...(paidBy.get(ses.paymentId) ?? []), ses]);
  const have = new Set(ledger.map((e) => e.id));
  const add: LedgerEntry[] = [];
  const drop = new Set<string>();
  for (const [pid, list] of paidBy) {
    const p = payments.get(pid)!;
    const lump = p.entryId ? ledger.find((e) => e.id === p.entryId && e.kind === 'income') : undefined;
    let date: ISODate | undefined;
    let monthId: MonthId | undefined;
    let total = 0;
    if (lump && lump.kind === 'income') {
      date = lump.date;
      monthId = lump.monthId;
      total = lump.amount;
      drop.add(lump.id);
      delete splits[`extra:${p.entryId}`];
    } else if (!p.entryId && Array.isArray(p.legacyOccIds) && p.legacyOccIds.length && validDate(p.date)) {
      date = p.date;
      monthId = monthOfIso(p.date);
      total = Math.max(0, num(p.amount, 0));
    } else {
      // Không có bút toán nào ứng với lần thu này: tiền chưa từng vào số dư → các buổi về "chưa nhận".
      for (const ses of list) {
        const e = entryOf.get(ses.id);
        if (e) {
          const { receivedAt: _r, ...rest } = e;
          void _r;
          entryOf.set(ses.id, { ...rest, received: false });
        }
      }
      continue;
    }
    let sum = 0;
    for (const ses of list) {
      const e = entryOf.get(ses.id);
      if (!e) continue;
      const id = `ent:${e.id}`;
      sum += e.amount;
      if (have.has(id)) continue;
      have.add(id);
      add.push({ kind: 'income', id, date, monthId, amount: e.amount, label: sessionLabel.get(ses.id) ?? 'Khoản thu' } satisfies ExtraIncome);
    }
    const diff = total - sum;
    const cid = `conv:${p.id}`;
    if (diff !== 0 && !have.has(cid)) {
      have.add(cid);
      if (diff > 0) add.push({ kind: 'income', id: cid, date, monthId, amount: diff, label: 'Điều chỉnh khi chuyển đổi' } satisfies ExtraIncome);
      else add.push({ kind: 'adjust', id: cid, date, monthId, delta: diff, actual: 0, computed: -diff } satisfies BalanceAdjustment);
    }
  }
  // Quỹ dự phòng → Chứng khoán (số dư giữ nguyên: bút toán chuyển vẫn trừ như trước).
  ledger = [...ledger.filter((e) => !drop.has(e.id)).map((e) => (e.kind === 'transfer' && (e as { target?: string }).target !== 'stocks' ? ({ ...e, target: 'stocks' } as TransferOut) : e)), ...add];

  for (const [id, sp] of Object.entries(splits)) {
    if (!isObj(sp) || !Array.isArray(sp.rows)) continue;
    const done = Array.isArray(sp.done) ? sp.done : [];
    const rows = sp.rows.flatMap((row) => {
      if (!isObj(row) || (row.kind as string) !== 'buffer') return [row];
      return done.includes(row.key) ? [{ ...row, kind: 'stocks' as const }] : [];
    });
    if (rows.length !== sp.rows.length || rows.some((x, i) => x !== sp.rows[i])) splits[id] = { ...sp, rows };
  }

  const closedMonths: Record<string, unknown> = {};
  for (const [k, c] of Object.entries(isObj(r.closedMonths) ? r.closedMonths : {})) {
    if (!isObj(c) || !('buffer' in c)) {
      closedMonths[k] = c;
      continue;
    }
    const { buffer, ...rest } = c;
    closedMonths[k] = { ...rest, stocks: num(c.stocks, 0) + num(buffer, 0) };
  }

  const settings = { ...(isObj(r.settings) ? r.settings : {}) };
  delete settings.bufferPct;
  delete settings.bufferTarget;

  const have2 = new Set(objs<ItemEntry>(r.entries).map((e) => e.id));
  const out: Record<string, unknown> = {
    ...r,
    months,
    ledger,
    splits,
    closedMonths,
    settings,
    entries: [...objs<ItemEntry>(r.entries), ...[...entryOf.values()].filter((e) => !have2.has(e.id))],
    schemaVersion: 6,
  };
  for (const k of ['students', 'teachSessions', 'teachPayments', 'bufferSaved']) delete out[k];
  return out;
}

/** Kiểm tra & nâng cấp dữ liệu nạp vào. Ném lỗi nếu không phải dữ liệu app hoặc từ phiên bản mới hơn. */
export function migrate(raw: unknown): AppState {
  const base = emptyState();
  if (raw === null || raw === undefined) return base;
  if (!isObj(raw)) throw new Error('Dữ liệu không đúng định dạng.');
  const v = raw.schemaVersion;
  if (typeof v !== 'number' || v < 1) throw new Error('File sao lưu không đúng định dạng.');
  if (v > SCHEMA_VERSION) throw new NewerSchemaError();
  let r: Record<string, unknown> = raw;
  if (v < 2) r = v1to2(r);
  if (v < 3) r = v2to3(r);
  if (v < 4) r = v3to4(r);
  if (v < 5) r = v4to5(r);
  if (v < 6) r = v5to6(r);
  const settings = isObj(r.settings) ? (r.settings as Partial<Settings>) : {};
  const out: AppState = {
    ...base,
    ...(r as Partial<AppState>),
    balance: num(r.balance, 0),
    // Phần tử rác (null, số…) trong mảng làm sập mọi phép tính sau đó → bỏ; phần tử hợp lệ giữ nguyên.
    // Bút toán tiết kiệm hỏng (số tiền không phải số nguyên) sẽ làm số dư thành NaN → bỏ riêng loại này.
    ledger: objs<LedgerEntry>(r.ledger).filter((e) => e.kind !== 'saving' || (typeof e.goalId === 'string' && Number.isSafeInteger(e.amount) && e.amount !== 0)),
    overrides: isObj(r.overrides) ? (r.overrides as DateOverrides) : {},
    closedMonths: isObj(r.closedMonths) ? (r.closedMonths as Record<string, ClosedMonth>) : {},
    sessions: objs<SessionLog>(r.sessions),
    entries: objs<ItemEntry>(r.entries),
    tags: objs<Tag>(r.tags).filter((t) => typeof t.id === 'string' && typeof t.name === 'string'),
    analyses: objs<MonthAnalysis>(r.analyses).filter((a) => typeof a.id === 'string' && typeof a.monthId === 'string' && typeof a.text === 'string'),
    budgets: objs<Budget>(r.budgets).filter((b) => typeof b.id === 'string' && typeof b.tagId === 'string' && typeof b.month === 'string' && Number.isSafeInteger(b.limit) && b.limit >= 0),
    savings: objs<SavingsGoal>(r.savings)
      .filter((g) => typeof g.id === 'string' && typeof g.name === 'string' && Number.isSafeInteger(g.target) && g.target > 0)
      .map((g) => {
        if (g.items === undefined) return g;
        const items = cleanItems(g.items);
        const { items: _i, ...rest } = g;
        return items.length ? { ...rest, items } : rest;
      }),
    schemaVersion: SCHEMA_VERSION,
    settings: { ...base.settings, ...settings },
  };
  for (const k of ['students', 'teachSessions', 'teachPayments', 'bufferSaved']) delete (out as unknown as Record<string, unknown>)[k];
  // Schema 10: gửi tiết kiệm không còn trừ số dư → cộng lại vào số dư phần đã gửi ròng (gửi − rút) mà bản 9 đã trừ.
  if (v < 10) out.balance += out.ledger.reduce((a, e) => a + (e.kind === 'saving' ? e.amount : 0), 0);
  const usage = sanitizeSynced(r.usage);
  if (Object.keys(usage).length) out.usage = usage;
  else delete out.usage;
  delete (out.settings as unknown as Record<string, unknown>).bufferPct;
  delete (out.settings as unknown as Record<string, unknown>).bufferTarget;
  // Đi dạy cũ gắn buổi vào khoản thu cùng tên đã "nhận cả tháng" → dấu đó thành buổi đã nhận (số dư giữ nguyên).
  // Buổi "Đã nhận cả tháng" thật ra là tiền tháng trước → khoản thu thường (số dư giữ nguyên).
  return fillSessionRates(foldTuitionStatus(unfoldCarriedMonthStatus(v < 6 ? foldMonthStatus(out) : out)));
}

/** Kế hoạch có hiệu lực của tháng m trong dữ liệu thô: của chính tháng đó, nếu trống thì tháng gần nhất trước đó. */
function itemsAt(months: Record<MonthId, MonthData>, m: MonthId): PlanItem[] {
  if (months[m]?.items?.length) return months[m].items;
  const ids = Object.keys(months)
    .filter((k) => k < m && months[k]?.items?.length)
    .sort();
  return ids.length ? months[ids[ids.length - 1]].items : [];
}

/**
 * Schema 8: mỗi lần ghi buổi (SessionLog) chốt đơn giá lúc ghi. Buổi cũ chưa có `rate` → điền bằng đơn giá
 * khoản đó trong kế hoạch của tháng buổi đó (tiền hiển thị không đổi). Chạy mọi lần nạp/gộp đồng bộ (idempotent),
 * nên buổi do máy còn bản cũ ghi ra cũng được chốt ngay khi tới máy này.
 */
export function fillSessionRates(s: AppState): AppState {
  let changed = false;
  const sessions = s.sessions.map((l) => {
    if (okRate(l.rate)) return l;
    const it = itemsAt(s.months, l.monthId).find((x) => x.id === l.itemId);
    if (!it || !okRate(it.unitAmount)) return l;
    changed = true;
    return { ...l, rate: it.unitAmount };
  });
  return changed ? { ...s, sessions } : s;
}

const okRate = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
