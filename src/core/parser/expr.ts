// Bộ tính biểu thức tiền: tokenizer + shunting-yard. Không dùng eval.
//
// Mỗi giá trị mang "loại":
//  - bare:  số trần (vd 130) — chưa nhân đơn vị; nhân bare_number_unit ở cuối
//  - money: đã là đồng (vd 35k, 1tr6, 200đ)
//  - scalar: hệ số không đơn vị (chỉ sinh ra từ money / money)
// Nhờ vậy `130x4` = 520 nghìn (không phải 130k × 4k), và `130k x 4` = 520k.

export type Kind = 'bare' | 'money' | 'scalar';
export interface Val {
  n: number;
  kind: Kind;
}

type Tok =
  | { t: 'num'; v: Val; text: string }
  | { t: 'op'; op: '+' | '-' | '*' | '/' | 'neg' }
  | { t: '(' }
  | { t: ')' };

export class ExprError extends Error {}

const NUM_RE =
  /^(\d+(?:[.,]\d+)*)(?:\s*(triệu|trieu|tr|củ|cu|nghìn|nghin|ngàn|ngan|ng|vnd|k|K|n|m|M|đ|d)(?![\p{L}]))?(\d{1,3})?/u;

/** "1.375" → 1375 (phân cách nghìn); "45.5" → 45.5 (thập phân). */
export function parseNumberVi(s: string): number {
  const groups = s.split(/[.,]/);
  if (groups.length === 1) return Number(groups[0]);
  const tail = groups.slice(1);
  if (tail.every((g) => g.length === 3)) return Number(groups.join(''));
  if (groups.length === 2 && tail[0].length <= 2) return Number(`${groups[0]}.${tail[0]}`);
  throw new ExprError(`Số không hợp lệ: ${s}`);
}

function suffixMultiplier(suf: string | undefined): number | null {
  if (!suf) return null;
  const s = suf.toLowerCase();
  if (['tr', 'triệu', 'trieu', 'củ', 'cu', 'm'].includes(s)) return 1_000_000;
  if (['k', 'n', 'ng', 'nghìn', 'nghin', 'ngàn', 'ngan'].includes(s)) return 1_000;
  if (['đ', 'd', 'vnd'].includes(s)) return 1;
  return null;
}

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/\d/.test(c)) {
      const m = NUM_RE.exec(src.slice(i));
      if (!m) throw new ExprError('Số không hợp lệ');
      const [whole, numStr, suf, trail] = m;
      const mul = suffixMultiplier(suf);
      let base = parseNumberVi(numStr);
      if (trail !== undefined) {
        // 1tr6 → 1,6 triệu; 1tr250 → 1,25 triệu; 1k5 → 1,5 nghìn
        if (!mul || mul === 1) throw new ExprError('Số không hợp lệ');
        base += Number(trail.padEnd(3, '0')) / 1000;
      }
      const v: Val = mul === null ? { n: base, kind: 'bare' } : { n: base * mul, kind: 'money' };
      toks.push({ t: 'num', v, text: whole });
      i += whole.length;
      continue;
    }
    if (c === '+') toks.push({ t: 'op', op: '+' });
    else if (c === '-' || c === '−' || c === '–') toks.push({ t: 'op', op: '-' });
    else if (c === '*' || c === '×' || c === 'x' || c === 'X' || c === '·') toks.push({ t: 'op', op: '*' });
    else if (c === '/' || c === '÷') toks.push({ t: 'op', op: '/' });
    else if (c === '(') toks.push({ t: '(' });
    else if (c === ')') toks.push({ t: ')' });
    else throw new ExprError(`Ký tự lạ: ${c}`);
    i++;
  }
  return toks;
}

const PREC: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2, neg: 3 };

function toRpn(toks: Tok[]): Tok[] {
  const out: Tok[] = [];
  const stack: Tok[] = [];
  let prevIsValue = false;
  for (const tk of toks) {
    if (tk.t === 'num') {
      if (prevIsValue) throw new ExprError('Thiếu phép tính giữa hai số');
      out.push(tk);
      prevIsValue = true;
    } else if (tk.t === 'op') {
      let op = tk.op;
      if (!prevIsValue) {
        if (op === '-') op = 'neg';
        else if (op === '+') continue;
        else throw new ExprError('Phép tính đặt sai chỗ');
      }
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.t !== 'op') break;
        const higher = op === 'neg' ? PREC[top.op] > PREC[op] : PREC[top.op] >= PREC[op];
        if (!higher) break;
        out.push(stack.pop()!);
      }
      stack.push({ t: 'op', op });
      prevIsValue = false;
    } else if (tk.t === '(') {
      if (prevIsValue) throw new ExprError('Thiếu phép tính trước ngoặc');
      stack.push(tk);
    } else {
      if (!prevIsValue) throw new ExprError('Ngoặc rỗng');
      while (stack.length && stack[stack.length - 1].t !== '(') out.push(stack.pop()!);
      if (!stack.length) throw new ExprError('Thừa dấu ngoặc đóng');
      stack.pop();
    }
  }
  if (!prevIsValue) throw new ExprError('Biểu thức chưa xong');
  while (stack.length) {
    const tk = stack.pop()!;
    if (tk.t === '(') throw new ExprError('Thiếu dấu ngoặc đóng');
    out.push(tk);
  }
  return out;
}

function asMoney(v: Val, unit: number): Val {
  if (v.kind === 'money') return v;
  if (v.kind === 'bare') return { n: v.n * unit, kind: 'money' };
  throw new ExprError('Không cộng được hệ số với tiền');
}

function apply(op: string, a: Val, b: Val, unit: number): Val {
  switch (op) {
    case '+':
    case '-': {
      const sign = op === '+' ? 1 : -1;
      if (a.kind === 'bare' && b.kind === 'bare') return { n: a.n + sign * b.n, kind: 'bare' };
      const x = asMoney(a, unit);
      const y = asMoney(b, unit);
      return { n: x.n + sign * y.n, kind: 'money' };
    }
    case '*': {
      if (a.kind === 'money' && b.kind === 'money') throw new ExprError('Không nhân tiền với tiền');
      const kind: Kind = a.kind === 'money' || b.kind === 'money' ? 'money' : a.kind === 'bare' || b.kind === 'bare' ? 'bare' : 'scalar';
      return { n: a.n * b.n, kind };
    }
    case '/': {
      if (b.n === 0) throw new ExprError('Chia cho 0');
      if (a.kind === 'money' && b.kind === 'money') return { n: a.n / b.n, kind: 'scalar' };
      if (b.kind === 'money') throw new ExprError('Không chia số cho tiền');
      return { n: a.n / b.n, kind: a.kind };
    }
  }
  throw new ExprError(`Phép tính lạ: ${op}`);
}

export interface ExprResult {
  amount: number; // đồng, số nguyên
  unitAmount: number;
  quantity: number;
  /** true nếu biểu thức đúng dạng "đơn giá × số lần". */
  isProduct: boolean;
}

/** Tính biểu thức, vd "130x4" → 520.000 (unit 130.000 × 4). */
export function evalExpr(src: string, bareUnit = 1000): ExprResult {
  const toks = tokenize(src);
  if (!toks.length) throw new ExprError('Thiếu số tiền');
  const rpn = toRpn(toks);
  const st: Val[] = [];
  for (const tk of rpn) {
    if (tk.t === 'num') st.push(tk.v);
    else if (tk.t === 'op') {
      if (tk.op === 'neg') {
        const a = st.pop()!;
        st.push({ n: -a.n, kind: a.kind });
      } else {
        const b = st.pop()!;
        const a = st.pop()!;
        st.push(apply(tk.op, a, b, bareUnit));
      }
    }
  }
  if (st.length !== 1) throw new ExprError('Biểu thức không hợp lệ');
  const amount = Math.round(asMoney(st[0], bareUnit).n);
  // Số quá lớn (Infinity thành null khi lưu JSON/đồng bộ, số thực ≥ 2^53 mất chính xác) → từ chối, không để lọt vào dữ liệu.
  const checked = (n: number) => {
    if (!Number.isSafeInteger(n)) throw new ExprError('Số tiền quá lớn');
    return n;
  };
  checked(amount);

  // Dạng "A × B" với 2 số: tách đơn giá và số lần.
  if (rpn.length === 3 && rpn[0].t === 'num' && rpn[1].t === 'num' && rpn[2].t === 'op' && rpn[2].op === '*') {
    let a = rpn[0].v;
    let b = rpn[1].v;
    if (a.kind !== 'money' && b.kind === 'money') [a, b] = [b, a];
    if (b.kind !== 'money') {
      const unitAmount = checked(Math.round(asMoney(a, bareUnit).n));
      return { amount, unitAmount, quantity: b.n, isProduct: true };
    }
  }
  return { amount, unitAmount: amount, quantity: 1, isProduct: false };
}
