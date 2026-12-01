import type { ISODate, MonthId } from './dates';

export type Section = 'income' | 'expense' | 'allocation';

/** 0 bắt buộc có hạn · 1 thiết yếu · 2 linh hoạt · 3 hứng dư/đầu tư */
export type Priority = 0 | 1 | 2 | 3;

/** Nhóm có thể bị cắt khi hụt tiền (thứ tự cắt lưu trong cài đặt). */
export type CutKey = 'stocks' | 'partner' | 'fun';

/** Ví/thẻ tối giản. */
export type WalletTag = 'cash' | 'bank' | 'card';
export type Currency = 'VND' | 'USD';

export type DateRule =
  | { kind: 'none' }
  | { kind: 'day'; day: number } // ngày cố định trong tháng, 29–31 ở tháng ngắn → ngày cuối tháng
  | { kind: 'last_day' }
  | { kind: 'weekly'; weekday: number }; // 0 = CN … 6 = T7; số lần = quantity

export interface PlanItem {
  readonly id: string;
  readonly section: Section;
  /** Nguyên văn người dùng gõ, vd "xăng 130x4". */
  readonly sourceText: string;
  readonly label: string;
  readonly unitAmount: number; // đồng
  readonly quantity: number;
  readonly amount: number; // đồng = unitAmount × quantity (hoặc kết quả biểu thức)
  readonly priority: Priority;
  /** Khoản hứng phần còn lại (chỉ 1 dòng/tháng, section = allocation). */
  readonly isRemainder: boolean;
  readonly cutKey?: CutKey;
  readonly dateRule: DateRule;
  /** Nguồn thu có thể về trễ tối đa N ngày (dùng cho chế độ Thận trọng). */
  readonly graceDays: number;
  readonly autopay: boolean;
  /** Tên thẻ/ví hiển thị, vd "Visa". */
  readonly account?: string;
  readonly wallet?: WalletTag;
  readonly currency: Currency;
  /** Đệm tỷ giá/phí thẻ cho khoản USD, vd 3 = 3%. */
  readonly fxBufferPct: number;
  /** Ngày đang là ví dụ do app đoán, người dùng chưa xác nhận. */
  readonly dateIsGuess: boolean;
  /** Thư mục chứa khoản này (Thu/Chi). Không có hoặc không khớp → thư mục đầu tiên của nhóm. */
  readonly groupId?: string;
  /** Khoản tính theo buổi: tiền = đơn giá × max(số buổi dự kiến, số buổi thực tế). */
  readonly bySession?: boolean;
  /** CHỈ để hiển thị: số buổi thực tế trong tháng (suy ra từ sổ buổi, không lưu). */
  readonly sessionsDone?: number;
}

/** Một lần dạy/học đã diễn ra; mỗi lần ghi làm tiền của khoản theo buổi tăng lên. */
export interface SessionLog {
  readonly id: string;
  readonly itemId: string;
  readonly monthId: MonthId;
  readonly date: ISODate;
  /** Số buổi trong lần ghi này (thường 1). */
  readonly count: number;
}

/** Thư mục do người dùng tạo bên dưới Thu hoặc Chi, vd "Các khoản thu cố định". */
export interface PlanGroup {
  readonly id: string;
  readonly section: 'income' | 'expense';
  readonly name: string;
}

// ───────────── Sổ phát sinh (ngoài kế hoạch) ─────────────

/** Chi phát sinh nhanh, vd "cafe 45k". Gắn ngân sách linh hoạt hoặc chi đột xuất. */
export interface QuickExpense {
  readonly kind: 'expense';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  readonly amount: number; // > 0
  readonly label: string;
  readonly sourceText: string;
  /** id khoản phân bổ linh hoạt (Đi chơi, Người yêu…); không có = chi đột xuất. */
  readonly budgetItemId?: string;
  readonly wallet?: WalletTag;
}

/** Đối soát: số dư app chỉnh cho khớp số dư thật. */
export interface BalanceAdjustment {
  readonly kind: 'adjust';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  /** actual − computed (có thể âm). */
  readonly delta: number;
  readonly actual: number;
  readonly computed: number;
}

/** Tiền vào ngoài kế hoạch (vd thưởng, tiền lì xì). */
export interface ExtraIncome {
  readonly kind: 'income';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  readonly amount: number;
  readonly label: string;
}

/** Bỏ bớt tiền đang giữ trong một ngân sách linh hoạt (gỡ hụt). */
export interface EnvelopeRelease {
  readonly kind: 'release';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  readonly budgetItemId: string;
  readonly amount: number;
}

/** Chuyển ra khỏi ví chi tiêu (sang quỹ dự phòng / chứng khoán). */
export interface TransferOut {
  readonly kind: 'transfer';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  readonly target: 'buffer' | 'stocks';
  readonly amount: number;
  readonly note?: string;
}

export type LedgerEntry = QuickExpense | BalanceAdjustment | ExtraIncome | EnvelopeRelease | TransferOut;
