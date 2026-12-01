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
  /** Khoản thu ghi theo từng buổi con (dạy kèm...): hiện nút "+ buổi" nhanh ở Hôm nay; copy sang tháng sau. */
  readonly tracksEntries?: boolean;
  /** CHỈ để hiển thị (suy ra từ `entries`, không lưu): số buổi con, tổng tiền, tổng đã nhận trong tháng. */
  readonly entryCount?: number;
  readonly entryTotal?: number;
  readonly entryReceived?: number;
}

/**
 * Một buổi con của một khoản thu: ngày, số tiền nhận được, ghi chú, và đã nhận hay chưa.
 * Đã nhận ⇔ có bút toán tiền vào `ent:<id>` trong sổ phát sinh (số dư đã cộng).
 */
export interface ItemEntry {
  readonly id: string;
  readonly itemId: string;
  readonly monthId: MonthId;
  readonly date: ISODate;
  /** Đồng, số nguyên ≥ 0. */
  readonly amount: number;
  readonly note?: string;
  readonly received: boolean;
  readonly receivedAt?: ISODate;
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

// ───────────── Đi dạy: học sinh, buổi dạy, lần thu tiền ─────────────

/** Hồ sơ người học. Đơn giá cố định cho 1 buổi; lịch dạy không cố định. */
export interface Student {
  readonly id: string;
  readonly name: string;
  /** Đồng / buổi (số nguyên > 0). */
  readonly rate: number;
  /** Ẩn khỏi danh sách đang dạy nhưng giữ lịch sử. */
  readonly archived?: boolean;
  readonly createdAt: ISODate;
}

/** Một buổi dạy đã diễn ra (kể cả dạy bù/dạy thêm). */
export interface TeachSession {
  readonly id: string;
  readonly studentId: string;
  readonly date: ISODate;
  readonly note?: string;
  /** Đơn giá của buổi này (chụp lại lúc ghi; buổi chưa thu đổi theo khi sửa đơn giá). */
  readonly rate: number;
  /** Có giá trị = đã thu tiền buổi này (thuộc lần thu `paymentId`). */
  readonly paymentId?: string;
}

/** Một lần thu tiền: gom nhiều buổi của một học sinh, tương ứng một bút toán tiền vào. */
export interface TeachPayment {
  readonly id: string;
  readonly studentId: string;
  readonly date: ISODate;
  readonly amount: number;
  readonly sessionIds: readonly string[];
  /** id bút toán `income` trong sổ phát sinh (bảng chia tiền có id `extra:<entryId>`). Rỗng với lần thu cũ (xem `legacyOccIds`). */
  readonly entryId: string;
  /**
   * Lần thu chuyển từ bản cũ (schema ≤ 4): tiền đã vào số dư qua việc đánh dấu "đã nhận" các lần phát sinh này
   * của khoản thu theo buổi, không có bút toán riêng. Hoàn lại = bỏ đánh dấu các lần phát sinh đó.
   */
  readonly legacyOccIds?: readonly string[];
}
