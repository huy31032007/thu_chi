export type Section = 'income' | 'expense' | 'allocation';

/** 0 bắt buộc có hạn · 1 thiết yếu · 2 linh hoạt · 3 hứng dư/đầu tư */
export type Priority = 0 | 1 | 2 | 3;

/** Nhóm có thể bị cắt khi hụt tiền (thứ tự cắt lưu trong cài đặt). */
export type CutKey = 'stocks' | 'partner' | 'fun';

export type DateRule =
  | { kind: 'none' }
  | { kind: 'day'; day: number } // ngày cố định trong tháng, 29–31 ở tháng ngắn → ngày cuối tháng
  | { kind: 'last_day' }
  | { kind: 'weekly'; weekday: number }; // 0 = CN … 6 = T7; số lần = quantity

export interface PlanItem {
  id: string;
  section: Section;
  /** Nguyên văn người dùng gõ, vd "xăng 130x4". */
  sourceText: string;
  label: string;
  unitAmount: number; // đồng
  quantity: number;
  amount: number; // đồng = unitAmount × quantity (hoặc kết quả biểu thức)
  priority: Priority;
  /** Khoản hứng phần còn lại (chỉ 1 dòng/tháng, section = allocation). */
  isRemainder: boolean;
  cutKey?: CutKey;
  dateRule: DateRule;
  /** Nguồn thu có thể về trễ tối đa N ngày (dùng cho chế độ Thận trọng). */
  graceDays: number;
  autopay: boolean;
  account?: string;
  /** Đệm tỷ giá/phí thẻ cho khoản USD, vd 3 = 3%. */
  fxBufferPct: number;
  /** Ngày đang là ví dụ do app đoán, người dùng chưa xác nhận. */
  dateIsGuess: boolean;
}
