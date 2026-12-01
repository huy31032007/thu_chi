import { describe, expect, it } from 'vitest';
import { evalExpr } from '../src/core/parser/expr';
import { parseLine } from '../src/core/parser/line';
import { parseNote } from '../src/core/parser/note';
import { ORIGINAL_NOTE } from './fixtures';

const amt = (s: string) => {
  const r = parseLine(s);
  if (!r.ok) throw new Error(r.message);
  return r;
};

describe('parseLine — bảng test bắt buộc (spec 3.1)', () => {
  it.each([
    ['icloud 90', 90_000],
    ['music 35k', 35_000],
    ['học phí 1375', 1_375_000],
    ['xăng 130x4', 520_000],
    ['xăng 130×4 = 520', 520_000],
    ['bố cho 1tr6', 1_600_000],
    ['cafe 45.5', 45_500],
    ['học phí 1.375', 1_375_000],
  ])('%s → %i', (input, expected) => {
    expect(amt(input).amount).toBe(expected);
  });

  it('abc → lỗi thiếu số tiền', () => {
    const r = parseLine('abc');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe('missing_amount');
      expect(r.message).toBe('Thêm số tiền, vd: cafe 45');
    }
  });

  it('tách đơn giá × số lần', () => {
    const r = amt('xăng 130x4');
    expect(r.label).toBe('xăng');
    expect(r.unitAmount).toBe(130_000);
    expect(r.quantity).toBe(4);
    expect(r.isProduct).toBe(true);
  });

  it('nhãn có số và dấu hai chấm', () => {
    const r = amt('dạy thêm 1: 160x4');
    expect(r.label).toBe('dạy thêm 1');
    expect(r.amount).toBe(640_000);
    const r2 = amt('dạy thêm 2 200x8');
    expect(r2.label).toBe('dạy thêm 2');
    expect(r2.amount).toBe(1_600_000);
  });

  it('viết tắt cá nhân', () => {
    expect(amt('ngy 1000').label).toBe('Người yêu');
    expect(amt('ckhoan: 2120 - 1000 - 500').label).toBe('Chứng khoán');
    expect(amt('ckhoan: 2120 - 1000 - 500').amount).toBe(620_000);
    expect(amt('unc 50', ).label).toBe('unc');
  });

  it('dòng chỉ có số → thiếu tên', () => {
    const r = parseLine('90 + 35');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('missing_label');
  });
});

describe('evalExpr — hậu tố và phép tính', () => {
  it.each([
    ['1tr6', 1_600_000],
    ['1tr250', 1_250_000],
    ['1.5tr', 1_500_000],
    ['1,5tr', 1_500_000],
    ['2 triệu', 2_000_000],
    ['3 củ', 3_000_000],
    ['2m', 2_000_000],
    ['1k5', 1_500],
    ['200đ', 200],
    ['1.375.000đ', 1_375_000],
    ['130x4 + 50', 570_000],
    ['(130+20)*2', 300_000],
    ['130k x 4', 520_000],
    ['4 x 130k', 520_000],
    ['1000/4', 250_000],
    ['-50', -50_000],
    ['35k + 10', 45_000],
  ])('%s → %i', (src, expected) => {
    expect(evalExpr(src).amount).toBe(expected);
  });

  it('đơn vị số trần đổi được (bare_number_unit = 1)', () => {
    expect(evalExpr('90000', 1).amount).toBe(90_000);
  });

  it.each(['130 4', '35k x 2k', '1.5.3', '(1+2', '1+', '5/0'])('báo lỗi: %s', (src) => {
    expect(() => evalExpr(src)).toThrow();
  });
});

describe('parseNote — dán nguyên ghi chú gốc', () => {
  const r = parseNote(ORIGINAL_NOTE);
  const by = (s: string) => r.items.filter((i) => i.section === s);

  it('chia đúng 3 nhóm', () => {
    expect(by('expense').map((i) => i.label)).toEqual(['icloud', 'music', 'quỹ', 'claude', 'học phí', 'xăng']);
    expect(by('income').map((i) => i.label)).toEqual(['đi làm', 'bố cho', 'dạy thêm 1', 'dạy thêm 2']);
    expect(by('allocation').map((i) => i.label)).toEqual(['Đi chơi unc', 'Người yêu', 'Chứng khoán']);
  });

  it('bỏ qua dòng tổng', () => {
    expect(r.skipped).toHaveLength(3);
    expect(r.errors).toHaveLength(0);
  });

  it('tổng khớp ghi chú: chi 2.720k, thu 4.840k', () => {
    const s = (sec: string) => by(sec).reduce((a, i) => a + i.amount, 0);
    expect(s('expense')).toBe(2_720_000);
    expect(s('income')).toBe(4_840_000);
  });

  it('giữ nguyên văn, bỏ phần sau dấu =', () => {
    expect(by('expense')[5].sourceText).toBe('xăng 130×4');
  });
});

describe('evalExpr — số quá lớn bị từ chối (không để Infinity/số thực khổng lồ lọt vào dữ liệu)', () => {
  it('ném lỗi thay vì trả Infinity hoặc số ≥ 2^53', () => {
    expect(() => evalExpr('9'.repeat(400))).toThrow(/quá lớn/);
    expect(() => evalExpr('99999999999999999999')).toThrow(/quá lớn/);
    expect(() => evalExpr('9999999999999tr x 2')).toThrow(/quá lớn/);
    expect(evalExpr('9000000tr').amount).toBe(9_000_000_000_000);
  });
  it('parseLine báo lỗi đọc được, không ném ra ngoài', () => {
    const r = parseLine('cafe ' + '9'.repeat(30));
    expect(r.ok).toBe(false);
  });
});
