import type { ISODate, MonthId } from './dates';

export type Section = 'income' | 'expense' | 'allocation';

/** 0 bắt buộc có hạn · 1 thiết yếu · 2 không bắt buộc · 3 hứng dư/đầu tư */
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
  /**
   * Khoản chi theo buổi "học trước, trả sau": đếm các buổi CHƯA NỘP (mọi tháng); tiền = đơn giá × số buổi đó.
   * Nộp (xác nhận) ghi một khoản chi kèm danh sách buổi được trả → số buổi về 0. Không đặt = tắt (học tháng nào nộp tháng đó).
   */
  readonly payNextMonth?: boolean;
  /** CHỈ để hiển thị: số buổi của tháng trước (khoản nộp sau). */
  readonly sessionsPrev?: number;
  /** Khoản thu ghi theo từng buổi con (dạy kèm...): hiện nút "+ buổi" nhanh ở Hôm nay; copy sang tháng sau. */
  readonly tracksEntries?: boolean;
  /** CHỈ để hiển thị (suy ra từ `entries`, không lưu): số buổi con, tổng tiền, tổng đã nhận trong tháng. */
  readonly entryCount?: number;
  readonly entryTotal?: number;
  readonly entryReceived?: number;
  /** id các nhãn gắn cho khoản này (xem `Tag`). */
  readonly tags?: readonly string[];
  /** Ghi chú tự do của người dùng cho khoản này. */
  readonly note?: string;
}

/** Nhãn người dùng tự đặt. id = "tag:" + tên bỏ dấu, nên hai máy cùng đặt một nhãn thì gộp. */
export interface Tag {
  readonly id: string;
  readonly name: string;
}

/** Bản phân tích chi tiêu của một tháng (do Claude viết, người dùng dán vào). Mỗi tháng một bản: id = monthId. */
export interface MonthAnalysis {
  readonly id: MonthId;
  readonly monthId: MonthId;
  readonly text: string;
  /** ISO timestamp lúc lưu. */
  readonly at: string;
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
  /** Số buổi trong dòng này (từ schema 8; không có = 1). */
  readonly count?: number;
  /** Đơn giá 1 buổi CHỐT lúc ghi (từ schema 8). `amount` = rate × count khi có rate; đổi đơn giá khoản sau đó không đổi dòng này. */
  readonly rate?: number;
}

/** Một lần dạy/học đã diễn ra; mỗi lần ghi làm tiền của khoản theo buổi tăng lên. */
export interface SessionLog {
  readonly id: string;
  readonly itemId: string;
  readonly monthId: MonthId;
  readonly date: ISODate;
  /** Số buổi trong lần ghi này (thường 1). */
  readonly count: number;
  /** Đơn giá 1 buổi CHỐT lúc ghi (từ schema 8). Dữ liệu cũ được điền khi nạp (migrate). */
  readonly rate?: number;
}

/** Thư mục do người dùng tạo bên dưới Thu hoặc Chi, vd "Các khoản thu cố định". */
export interface PlanGroup {
  readonly id: string;
  readonly section: 'income' | 'expense';
  readonly name: string;
}

// ───────────── Sổ phát sinh (ngoài kế hoạch) ─────────────

/** Chi phát sinh nhanh, vd "cafe 45k". */
export interface QuickExpense {
  readonly kind: 'expense';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  readonly amount: number; // > 0
  readonly label: string;
  readonly sourceText: string;
  /** @deprecated Dữ liệu cũ (ngân sách linh hoạt đã bỏ): chỉ đọc, không còn ghi; khoản chi vẫn là chi thường. */
  readonly budgetItemId?: string;
  readonly wallet?: WalletTag;
  readonly tags?: readonly string[];
  /** Thư mục chi (vd "Học", "Cố định") mà khoản chi nhanh này tính vào. */
  readonly groupId?: string;
  /** Lần nộp học phí của khoản theo buổi "nộp sau": id khoản và các buổi (SessionLog.id) được trả. */
  readonly paysItemId?: string;
  readonly sessionIds?: readonly string[];
  /** Ghi chú của lần nộp học phí, vd "nộp cho tháng 10, tháng 11". */
  readonly note?: string;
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

/**
 * @deprecated Dữ liệu cũ (ngân sách linh hoạt đã bỏ): chỉ đọc, không còn ghi. Không ảnh hưởng số dư.
 * Giữ trong LedgerEntry để sổ cũ vẫn nạp được.
 */
export interface EnvelopeRelease {
  readonly kind: 'release';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  readonly budgetItemId: string;
  readonly amount: number;
}

/** Chuyển ra khỏi ví chi tiêu (sang chứng khoán). */
export interface TransferOut {
  readonly kind: 'transfer';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  readonly target: 'stocks';
  readonly amount: number;
  readonly note?: string;
}

/**
 * Gửi tiền vào (amount > 0) hoặc rút ra (amount < 0) một khoản tiết kiệm (từ schema 9).
 * Từ schema 10: KHÔNG đổi số dư (tiền chỉ được đánh dấu để dành, vẫn nằm trong số dư). Không tính là thu hay chi.
 * Tiêu thật (tích "đã mua" món) ghi một khoản chi riêng, khoản chi đó mới trừ số dư.
 */
export interface SavingMove {
  readonly kind: 'saving';
  readonly id: string;
  readonly date: ISODate;
  readonly monthId: MonthId;
  readonly goalId: string;
  /** Đồng, số nguyên khác 0: dương = gửi vào, âm = rút ra. */
  readonly amount: number;
  readonly note?: string;
}

export type LedgerEntry = QuickExpense | BalanceAdjustment | ExtraIncome | EnvelopeRelease | TransferOut | SavingMove;
