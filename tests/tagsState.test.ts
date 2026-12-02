import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/storage', () => ({ loadRaw: async () => null, saveRaw: async () => undefined }));

import { emptyState, type AppState } from '../src/app/migrate';
import { mergeStates } from '../src/app/sync';
import {
  addQuickExpense,
  addTag,
  applyMonthClose,
  applyRemoteState,
  autoSettleDue,
  deleteTag,
  getState,
  monthClose,
  onCommit,
  setItemTags,
  setQuickTags,
  toggleOccurrence,
  toggleItemReceived,
  undo,
} from '../src/app/state';
import { monthOccurrences } from '../src/app/derive';
import { monthStats, type PackInput } from '../src/core/analysis';
import { buildJournal } from '../src/core/journal';
import { makePlanItem } from '../src/core/plan';
import { extractTags } from '../src/core/tags';
import type { PlanItem, QuickExpense } from '../src/core/types';

const K = 1000;
const M = '2026-12';
const T = '2026-12-10';

let lastToken = 0;
let labels: string[] = [];
onCommit((e) => {
  lastToken = e.token;
  labels.push(e.label);
});

const mk = (id: string, section: 'income' | 'expense', label: string, amount: number, extra: Partial<PlanItem> = {}): PlanItem => ({
  ...makePlanItem({ section, sourceText: `${label} ${amount}`, label, unitAmount: amount, quantity: 1, amount }, id),
  ...extra,
});

const withItems = (items: PlanItem[], extra: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  months: { [M]: { id: M, items } },
  ...extra,
});

const day = (d: number) => ({ kind: 'day' as const, day: d });
const none = { kind: 'none' as const };

beforeEach(() => {
  labels = [];
  applyRemoteState(emptyState());
});

describe('addQuickExpense với extraTags', () => {
  it('nhãn đã có: dùng lại id, không tạo nhãn mới, tên khoản giữ nguyên', () => {
    applyRemoteState({ ...emptyState(), tags: [{ id: 'tag:do-an', name: 'đồ ăn' }] });
    expect(addQuickExpense('cafe 45k', T, undefined, undefined, ['đồ ăn']).ok).toBe(true);
    const s = getState();
    expect(s.tags).toHaveLength(1);
    const e = s.ledger[0] as QuickExpense;
    expect(e.tags).toEqual(['tag:do-an']);
    expect(e.label).toBe('cafe');
  });

  it('#đồ-ăn trong dòng + extraTags đồ ăn chỉ ra một id', () => {
    addQuickExpense('cafe 45k #đồ-ăn', T, undefined, undefined, ['đồ ăn']);
    expect((getState().ledger[0] as QuickExpense).tags).toHaveLength(1);
  });

  it('nhãn mới qua extraTags được thêm vào s.tags', () => {
    addQuickExpense('cafe 45k', T, undefined, undefined, ['Xe cộ']);
    expect(getState().tags.map((t) => t.id)).toEqual(['tag:xe-co']);
  });
});

describe('setQuickTags', () => {
  beforeEach(() => {
    applyRemoteState(emptyState());
    addQuickExpense('cafe 45k #a', T);
  });
  const id = () => getState().ledger[0].id;

  it('thêm, gỡ, nhãn mới; không đổi số dư; hoàn tác được', () => {
    const bal = getState().balance;
    setQuickTags(id(), ['a', 'b']);
    expect((getState().ledger[0] as QuickExpense).tags).toEqual(['tag:a', 'tag:b']);
    expect(getState().tags.map((t) => t.id)).toEqual(['tag:a', 'tag:b']);
    expect(getState().balance).toBe(bal);
    setQuickTags(id(), []);
    expect('tags' in getState().ledger[0]).toBe(false);
    expect(getState().balance).toBe(bal);
    expect(undo(lastToken)).toBe(true);
    expect((getState().ledger[0] as QuickExpense).tags).toEqual(['tag:a', 'tag:b']);
  });

  it('không đổi gì → state cũ; id không phải chi nhanh → bỏ qua', () => {
    const before = getState();
    setQuickTags(id(), ['a']);
    expect(getState()).toBe(before);
    setQuickTags('khong-co', ['a']);
    expect(getState()).toBe(before);
  });
});

describe('setQuickTags với id mồ côi', () => {
  const withOrphan = () => {
    applyRemoteState({ ...emptyState(), tags: [{ id: 'tag:a', name: 'a' }] });
    addQuickExpense('cafe 45k #a', T);
    const e = getState().ledger[0] as QuickExpense;
    applyRemoteState({ ...getState(), ledger: [{ ...e, tags: ['tag:a', 'tag:cu'] }] });
    return e.id;
  };

  it('gỡ được chip mồ côi', () => {
    const id = withOrphan();
    setQuickTags(id, ['a']);
    expect((getState().ledger[0] as QuickExpense).tags).toEqual(['tag:a']);
    expect(getState().tags.map((t) => t.id)).toEqual(['tag:a']);
  });

  it('gỡ nhãn khác không tạo lại nhãn đã xoá', () => {
    const id = withOrphan();
    setQuickTags(id, ['cu']);
    expect((getState().ledger[0] as QuickExpense).tags).toEqual(['tag:cu']);
    expect(getState().tags.map((t) => t.id)).toEqual(['tag:a']);
  });
});

describe('setItemTags', () => {
  it('gắn Giáo dục: chuyển theo buổi, có Hoàn tác; gỡ không hoàn nguyên', () => {
    applyRemoteState(withItems([mk('x', 'expense', 'học', 500 * K)]));
    setItemTags(M, 'x', ['Giáo dục']);
    let it = getState().months[M].items[0];
    expect([it.bySession, it.quantity, it.amount]).toEqual([true, 0, 0]);
    expect(labels.at(-1)).toBe('Đã gắn nhãn Giáo dục.');
    const tok = lastToken;
    expect(undo(tok)).toBe(true);
    expect(getState().months[M].items[0].bySession).toBeUndefined();
    setItemTags(M, 'x', ['Giáo dục']);
    setItemTags(M, 'x', []);
    it = getState().months[M].items[0];
    expect(it.tags).toBeUndefined();
    expect(it.bySession).toBe(true);
  });

  it('khoản thu gắn Giáo dục → tracksEntries', () => {
    applyRemoteState(withItems([mk('y', 'income', 'dạy', 1000 * K)]));
    setItemTags(M, 'y', ['Giáo dục']);
    expect(getState().months[M].items[0].tracksEntries).toBe(true);
  });

  it('lưu lại y nguyên → không đổi state; nhãn thường không có Hoàn tác', () => {
    applyRemoteState(withItems([mk('x', 'expense', 'học', 500 * K)]));
    setItemTags(M, 'x', ['abc']);
    expect(labels).toEqual([]);
    const before = getState();
    setItemTags(M, 'x', ['abc']);
    expect(getState()).toBe(before);
  });

  it('gắn lại Giáo dục sau khi đã có thì không chuyển đổi lần nữa', () => {
    applyRemoteState(withItems([mk('x', 'expense', 'học', 500 * K, { tags: ['tag:giao-duc'] })], { tags: [{ id: 'tag:giao-duc', name: 'Giáo dục' }] }));
    setItemTags(M, 'x', ['Giáo dục', 'khác']);
    expect(getState().months[M].items[0].bySession).toBeUndefined();
  });

  it('giữ id mồ côi khi vẫn còn trong danh sách tên, không tạo lại nhãn', () => {
    applyRemoteState(withItems([mk('x', 'expense', 'học', 500 * K, { tags: ['tag:cu'] })]));
    setItemTags(M, 'x', ['moi', 'cu']);
    const s = getState();
    expect(s.months[M].items[0].tags).toEqual(['tag:moi', 'tag:cu']);
    expect(s.tags.map((t) => t.id)).toEqual(['tag:moi']);
  });

  it('gỡ được chip mồ côi', () => {
    applyRemoteState(withItems([mk('x', 'expense', 'học', 500 * K, { tags: ['tag:cu'] })]));
    setItemTags(M, 'x', []);
    expect(getState().months[M].items[0].tags).toBeUndefined();
    expect(getState().tags).toEqual([]);
  });

  it('gỡ nhãn khác không tạo lại nhãn đã xoá', () => {
    applyRemoteState(withItems([mk('x', 'expense', 'học', 500 * K, { tags: ['tag:a', 'tag:cu'] })], { tags: [{ id: 'tag:a', name: 'a' }] }));
    setItemTags(M, 'x', ['cu']);
    expect(getState().months[M].items[0].tags).toEqual(['tag:cu']);
    expect(getState().tags.map((t) => t.id)).toEqual(['tag:a']);
  });
});

describe('deleteTag / addTag', () => {
  it('gỡ ở nhiều tháng và trong ledger kể cả chi nhanh', () => {
    const tags = [{ id: 'tag:a', name: 'a' }];
    applyRemoteState({
      ...emptyState(),
      tags,
      months: {
        '2026-11': { id: '2026-11', items: [mk('x', 'expense', 'x', 1000, { tags: ['tag:a'] })] },
        [M]: { id: M, items: [mk('y', 'expense', 'y', 1000, { tags: ['tag:a', 'tag:b'] })] },
      },
    });
    addQuickExpense('cafe 45k #a', T);
    deleteTag('tag:a');
    const s = getState();
    expect(s.tags).toEqual([]);
    expect(s.months['2026-11'].items[0].tags).toBeUndefined();
    expect(s.months[M].items[0].tags).toEqual(['tag:b']);
    expect((s.ledger[0] as QuickExpense).tags).toBeUndefined();
  });

  it('addTag trùng không tạo state mới', () => {
    expect(addTag('abc')).toBe('tag:abc');
    const before = getState();
    expect(addTag('ABC')).toBe('tag:abc');
    expect(getState()).toBe(before);
  });

  it('xoá Giáo dục đặt eduDeleted; tạo lại thì xoá cờ', () => {
    applyRemoteState({ ...emptyState(), tags: [{ id: 'tag:giao-duc', name: 'Giáo dục' }] });
    deleteTag('tag:giao-duc');
    expect(getState().settings.eduDeleted).toBe(true);
    addTag('Giáo dục');
    expect(getState().settings.eduDeleted).toBe(false);
  });
});

describe('autoSettleDue', () => {
  const auto = () => mk('a', 'expense', 'thẻ', 300 * K, { autopay: true, dateIsGuess: false, dateRule: day(5) });

  it('trừ một lần, commit không nhãn (không Hoàn tác); bỏ tích thì thành skipped và không bị trừ lại', () => {
    applyRemoteState({ ...withItems([auto()]), balance: 1000 * K });
    expect(autoSettleDue(T)).toBe(1);
    expect(getState().balance).toBe(700 * K);
    expect(labels).toEqual([]);
    expect(autoSettleDue(T)).toBe(0);
    const occ = monthOccurrences(getState(), M)[0];
    toggleOccurrence(occ, T);
    expect(getState().status[occ.id]?.state).toBe('skipped');
    expect(getState().balance).toBe(1000 * K);
    expect(autoSettleDue(T)).toBe(0);
    expect(getState().balance).toBe(1000 * K);
    toggleOccurrence(occ, T);
    expect(getState().status[occ.id]?.state).toBe('done');
    expect(getState().balance).toBe(700 * K);
  });

  it('tháng đã chốt bị bỏ qua', () => {
    applyRemoteState({ ...withItems([auto()]), balance: 1000 * K, closedMonths: { [M]: { at: T, choice: 'carry', leftover: 0, stocks: 0 } } });
    expect(autoSettleDue(T)).toBe(0);
    expect(getState().balance).toBe(1000 * K);
  });

  it('tháng mượn kế hoạch tháng trước vẫn tự trừ đúng một lần', () => {
    applyRemoteState({ ...emptyState(), balance: 1000 * K, months: { '2026-11': { id: '2026-11', items: [auto()] } } });
    expect(getState().months[M]).toBeUndefined();
    expect(autoSettleDue(T)).toBe(1);
    expect(getState().balance).toBe(700 * K);
    expect(autoSettleDue(T)).toBe(0);
    expect(getState().balance).toBe(700 * K);
  });

  it('chỉ xét tháng hiện tại', () => {
    applyRemoteState({ ...emptyState(), balance: 1000 * K, months: { '2027-01': { id: '2027-01', items: [auto()] } } });
    expect(autoSettleDue(T)).toBe(0);
  });
});

describe('khoản chi không ngày đã tích', () => {
  const noDay = () => mk('n', 'expense', 'điện', 200 * K, { dateRule: none });

  it('monthClose tính vào chi cố định thực tế', () => {
    applyRemoteState({ ...withItems([noDay()]), balance: 1000 * K });
    const before = monthClose(M, T).actualFixed;
    toggleItemReceived('n', M, T);
    expect(getState().balance).toBe(800 * K);
    expect(monthClose(M, T).actualFixed).toBe(before + 200 * K);
    applyMonthClose(M, T, 'carry');
  });

  it('monthStats có dòng của khoản không ngày; chi nhanh groupId rỗng vào thư mục mặc định', () => {
    const input: PackInput = {
      month: M,
      items: [mk('n', 'expense', 'điện', 200 * K, { dateRule: none, groupId: 'g1', tags: ['tag:a'] })],
      groups: [
        { id: 'g1', name: 'Hoá đơn', section: 'expense' },
        { id: 'chi-them', name: 'Chi thêm', section: 'expense' },
      ] as PackInput['groups'],
      occurrences: [],
      status: { [`${M}:n:0`]: { state: 'done', amount: 210 * K, at: T } },
      ledger: [{ kind: 'expense', id: 'q', date: T, monthId: M, amount: 50 * K, label: 'cafe', sourceText: 'cafe 50k' }],
      tags: [{ id: 'tag:a', name: 'a' }],
      close: { actualIncome: 0, plannedIncome: 0, actualFixed: 0, plannedExpense: 0, quickInBudget: 0, quickUnplanned: 0, actualNet: 0 },
    };
    const st = monthStats(input);
    expect(st.total).toBe(260 * K);
    const dien = st.lines.find((l) => l.label === 'điện')!;
    expect([dien.amount, dien.folder, dien.tags]).toEqual([210 * K, 'Hoá đơn', ['a']]);
    expect(st.lines.find((l) => l.label === 'cafe')!.folder).toBe('Chi thêm');
  });
});

describe('buildJournal ở tháng mượn kế hoạch', () => {
  it('khoản của kế hoạch tháng trước vẫn vào sổ', () => {
    const rows = buildJournal({
      month: '2026-12',
      ledger: [],
      status: { '2026-12:n:0': { state: 'done', amount: 100 * K, at: '2026-12-03' } },
      months: { '2026-11': { items: [{ id: 'n', label: 'điện', section: 'expense' }] }, '2026-12': { items: [] } },
    });
    expect(rows.map((r) => [r.label, r.chi])).toEqual([['điện', 100 * K]]);
  });
});

describe('mergeStates', () => {
  it('eduDeleted: nhãn Giáo dục không sống lại', () => {
    const edu = { id: 'tag:giao-duc', name: 'Giáo dục' };
    const base: AppState = { ...emptyState(), tags: [edu], settings: { ...emptyState().settings, eduSeeded: true } };
    const local: AppState = { ...base, tags: [], settings: { ...base.settings, eduDeleted: true } };
    const remote: AppState = { ...base, tags: [edu, { id: 'tag:x', name: 'x' }] };
    const m = mergeStates(base, local, remote);
    expect(m.tags.map((t) => t.id)).toEqual(['tag:x']);
  });

  it('analyses hai máy cùng tháng → còn một bản', () => {
    const base = emptyState();
    const a = (text: string) => [{ id: M, monthId: M, text, at: '2026-12-01T00:00:00.000Z' }];
    const m = mergeStates(base, { ...base, analyses: a('máy 1') }, { ...base, analyses: a('máy 2') });
    expect(m.analyses.filter((x) => x.monthId === M)).toHaveLength(1);
  });
});

describe('extractTags NFD', () => {
  it('chuỗi tổ hợp NFD ra cùng id với NFC', () => {
    const nfd = 'cafe #đồ-ăn'.normalize('NFD');
    const r = extractTags(nfd);
    expect(r.names).toEqual(['đồ-ăn'.normalize('NFC')]);
    expect(r.clean).toBe('cafe');
  });
});
