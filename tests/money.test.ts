import { describe, expect, it } from 'vitest';
import { fmtK, fold, groupVi, speakVnd, toK } from '../src/core/money';

describe('money', () => {
  it('hiển thị kiểu Việt, đơn vị nghìn', () => {
    expect(groupVi(1375)).toBe('1.375');
    expect(toK(2_120_000)).toBe('2.120');
    expect(toK(45_500)).toBe('45,5');
    expect(fmtK(-165_000)).toBe('−165k');
    expect(fmtK(1_600_000, { sign: true })).toBe('+1.600k');
  });
  it('đọc số tiền cho VoiceOver', () => {
    expect(speakVnd(2_900_000)).toBe('2 triệu 900 nghìn đồng');
    expect(speakVnd(-165_000)).toBe('âm 165 nghìn đồng');
  });
  it('bỏ dấu để so khớp', () => {
    expect(fold('Học Phí')).toBe('hoc phi');
    expect(fold('Đi chơi')).toBe('di choi');
  });
});
