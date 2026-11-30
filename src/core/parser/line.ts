import { fold } from '../money';
import { evalExpr, ExprError } from './expr';

export type Aliases = Record<string, string>; // khoá đã fold → nhãn hiển thị

export const DEFAULT_ALIASES: Aliases = {
  ngy: 'Người yêu',
  ckhoan: 'Chứng khoán',
};

export type LineError = 'missing_amount' | 'missing_label' | 'bad_expr';

export type ParsedLine =
  | {
      ok: true;
      label: string; // đã áp dụng viết tắt
      rawLabel: string;
      exprText: string;
      unitAmount: number;
      quantity: number;
      amount: number;
      isProduct: boolean;
    }
  | { ok: false; error: LineError; rawLabel: string; message: string };

export interface ParseOptions {
  bareUnit?: number;
  aliases?: Aliases;
}

export function applyAlias(label: string, aliases: Aliases = DEFAULT_ALIASES): string {
  const hit = aliases[fold(label)];
  return hit ?? label;
}

function cleanLabel(s: string): string {
  return s
    .replace(/^[\s→>\-–•*]+/, '')
    .replace(/[\s:=\-–]+$/, '')
    .trim();
}

/**
 * Tách một dòng thành nhãn + biểu thức số ở cuối dòng.
 * "dạy thêm 1: 160x4" → nhãn "dạy thêm 1", biểu thức "160x4".
 * Phần sau dấu "=" (copy từ Notes) bị bỏ qua và tính lại.
 */
export function parseLine(input: string, opts: ParseOptions = {}): ParsedLine {
  const bareUnit = opts.bareUnit ?? 1000;
  const aliases = opts.aliases ?? DEFAULT_ALIASES;
  const eq = input.indexOf('=');
  const line = (eq >= 0 ? input.slice(0, eq) : input).replace(/\s+$/, '');

  let firstErr: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (!/[\d(\-−]/.test(c)) continue;
    const prev = i === 0 ? ' ' : line[i - 1];
    if (!/[\s:(]/.test(prev) && i !== 0) continue;
    const exprText = line.slice(i).trim();
    try {
      const r = evalExpr(exprText, bareUnit);
      const rawLabel = cleanLabel(line.slice(0, i));
      if (!rawLabel) {
        return { ok: false, error: 'missing_label', rawLabel: '', message: 'Thêm tên khoản, vd: cafe 45' };
      }
      return {
        ok: true,
        label: applyAlias(rawLabel, aliases),
        rawLabel,
        exprText,
        unitAmount: r.unitAmount,
        quantity: r.quantity,
        amount: r.amount,
        isProduct: r.isProduct,
      };
    } catch (e) {
      if (!(e instanceof ExprError)) throw e;
      firstErr ??= e.message;
    }
  }
  const rawLabel = cleanLabel(line);
  if (firstErr && /\d/.test(line)) {
    return { ok: false, error: 'bad_expr', rawLabel, message: `Không hiểu số tiền (${firstErr})` };
  }
  return { ok: false, error: 'missing_amount', rawLabel, message: 'Thêm số tiền, vd: cafe 45' };
}
