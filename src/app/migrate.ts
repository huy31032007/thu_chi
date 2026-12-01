// Chuyển dữ liệu cũ (IndexedDB hoặc file sao lưu) lên schema hiện tại. Hàm thuần, không đụng DOM.
// Nguyên tắc: không bao giờ làm mất dữ liệu; trường lạ được giữ nguyên.

import type { DateOverrides, SplitRow, StatusMap } from '../core/cashflow';
import { DEFAULT_CUT_ORDER } from '../core/engine';
import type { ISODate, MonthId } from '../core/dates';
import { DEFAULT_ALIASES, type Aliases } from '../core/parser/line';
import { isEducationLabel } from '../core/classify';
import { autoSession, GROUP_EXPENSE_EDU, GROUP_EXPENSE_FIXED, GROUP_INCOME_EDU, GROUP_INCOME_FIXED, groupsOrDefault, toGrouped, withEducationGroups } from '../core/plan';
import type { CutKey, LedgerEntry, PlanGroup, PlanItem, SessionLog, Student, TeachPayment, TeachSession, TransferOut, WalletTag } from '../core/types';

export const SCHEMA_VERSION = 5;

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
  buffer: number;
  stocks: number;
}

export interface Settings {
  /** Mức giữ lại (đồng). */
  floor: number;
  bareUnit: number;
  aliases: Aliases;
  cutOrder: CutKey[];
  bufferPct: number;
  /** null = tự động bằng tổng chi cố định của tháng. */
  bufferTarget: number | null;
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
  bufferSaved: number;
  splits: Record<string, SplitSnapshot>;
  ledger: LedgerEntry[];
  overrides: DateOverrides;
  closedMonths: Record<MonthId, ClosedMonth>;
  /** Sổ buổi học (khoản chi theo buổi, từ schema 4). */
  sessions: SessionLog[];
  /** Đi dạy (từ schema 5): hồ sơ học sinh, buổi dạy, các lần thu tiền. */
  students: Student[];
  teachSessions: TeachSession[];
  teachPayments: TeachPayment[];
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  floor: 200_000,
  bareUnit: 1000,
  aliases: { ...DEFAULT_ALIASES },
  cutOrder: [...DEFAULT_CUT_ORDER],
  bufferPct: 50,
  bufferTarget: null,
};

export function emptyState(): AppState {
  return {
    schemaVersion: SCHEMA_VERSION,
    months: {},
    status: {},
    balance: 0,
    bufferSaved: 0,
    splits: {},
    ledger: [],
    overrides: {},
    closedMonths: {},
    sessions: [],
    students: [],
    teachSessions: [],
    teachPayments: [],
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
      if ((row.kind === 'buffer' || row.kind === 'stocks') && sp.done?.includes(row.key)) {
        // Số dư bản cũ đã trừ khoản này rồi → chỉ ghi lại lịch sử, không trừ lần nữa.
        const t: TransferOut = {
          kind: 'transfer',
          id: `split:${sp.inflowOccId}:${row.key}`,
          date: sp.createdAt,
          monthId: sp.monthId,
          target: row.kind,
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
    const items = Array.isArray(md.items) ? md.items.map(toGrouped) : [];
    months[k] = { ...md, items, groups: groupsOrDefault(md.groups) };
  }
  return { ...r, months, schemaVersion: 3 };
}

/**
 * v3 → v4: thêm sổ buổi; chèn thư mục Giáo dục lên đầu mỗi nhóm; chuyển các khoản dạy/học có sẵn
 * (đang nằm ở thư mục cố định mặc định) vào đó; khoản giáo dục có nhiều buổi → tính theo buổi.
 */
function v3to4(r: Record<string, unknown>): Record<string, unknown> {
  const months: Record<string, MonthData> = {};
  for (const [k, m] of Object.entries(isObj(r.months) ? r.months : {})) {
    if (!isObj(m)) continue;
    const md = m as unknown as MonthData;
    const groups = withEducationGroups(groupsOrDefault(md.groups));
    const items = (Array.isArray(md.items) ? md.items : []).map((it) => {
      let x = it;
      const inDefaultFixed = !x.groupId || x.groupId === GROUP_INCOME_FIXED || x.groupId === GROUP_EXPENSE_FIXED;
      if ((x.section === 'income' || x.section === 'expense') && inDefaultFixed && isEducationLabel(x.label)) {
        x = { ...x, groupId: x.section === 'income' ? GROUP_INCOME_EDU : GROUP_EXPENSE_EDU };
      }
      return autoSession(x);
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

/**
 * v4 → v5: thêm Đi dạy (học sinh, buổi dạy, lần thu).
 * TODO(worker A): chuyển các khoản thu bySession cũ thành học sinh + buổi dạy rồi bỏ khỏi kế hoạch.
 */
function v4to5(r: Record<string, unknown>): Record<string, unknown> {
  return { ...r, students: [], teachSessions: [], teachPayments: [], schemaVersion: 5 };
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
  const settings = isObj(r.settings) ? (r.settings as Partial<Settings>) : {};
  return {
    ...base,
    ...(r as Partial<AppState>),
    balance: num(r.balance, 0),
    bufferSaved: num(r.bufferSaved, 0),
    ledger: Array.isArray(r.ledger) ? (r.ledger as LedgerEntry[]) : [],
    overrides: isObj(r.overrides) ? (r.overrides as DateOverrides) : {},
    closedMonths: isObj(r.closedMonths) ? (r.closedMonths as Record<string, ClosedMonth>) : {},
    sessions: Array.isArray(r.sessions) ? (r.sessions as SessionLog[]) : [],
    students: Array.isArray(r.students) ? (r.students as Student[]) : [],
    teachSessions: Array.isArray(r.teachSessions) ? (r.teachSessions as TeachSession[]) : [],
    teachPayments: Array.isArray(r.teachPayments) ? (r.teachPayments as TeachPayment[]) : [],
    schemaVersion: SCHEMA_VERSION,
    settings: { ...base.settings, ...settings },
  };
}
