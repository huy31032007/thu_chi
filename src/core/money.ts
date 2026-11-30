// Tiền luôn lưu bằng số nguyên đồng. Hiển thị chia 1.000 kèm "k".

const MINUS = '−'; // dấu trừ "−"

/** Nhóm hàng nghìn bằng dấu chấm, kiểu Việt: 1375 → "1.375". */
export function groupVi(n: number): string {
  const s = Math.abs(Math.trunc(n)).toString();
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** 1_375_000 → "1.375"; 45_500 → "45,5" (đơn vị nghìn, không hậu tố). */
export function toK(dong: number): string {
  const k = Math.abs(dong) / 1000;
  const int = Math.trunc(k);
  const frac = Math.round((k - int) * 10);
  const head = groupVi(frac === 10 ? int + 1 : int);
  return frac > 0 && frac < 10 ? `${head},${frac}` : head;
}

/** Định dạng có dấu âm và hậu tố k: −165.000 → "−165k". */
export function fmtK(dong: number, opts: { sign?: boolean } = {}): string {
  const body = toK(dong) + 'k';
  if (dong < 0) return MINUS + body;
  if (opts.sign && dong > 0) return '+' + body;
  return body;
}

/** Số tiền dạng đọc được cho trình đọc màn hình: 2.900.000 → "2 triệu 900 nghìn đồng". */
export function speakVnd(dong: number): string {
  const neg = dong < 0;
  let n = Math.abs(Math.round(dong));
  if (n === 0) return '0 đồng';
  const parts: string[] = [];
  const ty = Math.floor(n / 1e9);
  n %= 1e9;
  const tr = Math.floor(n / 1e6);
  n %= 1e6;
  const ng = Math.floor(n / 1e3);
  const d = n % 1e3;
  if (ty) parts.push(`${ty} tỷ`);
  if (tr) parts.push(`${tr} triệu`);
  if (ng) parts.push(`${ng} nghìn`);
  if (d) parts.push(`${d}`);
  return (neg ? 'âm ' : '') + parts.join(' ') + ' đồng';
}

/** Bỏ dấu tiếng Việt + chữ thường, dùng để so khớp từ khoá. */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}
