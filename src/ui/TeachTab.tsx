import { useState } from 'preact/hooks';
import { addMonths, dateInMonth, dayNum, daysInMonth, monthNum, monthOf, type ISODate, type MonthId } from '../core/dates';
import { fmtK } from '../core/money';
import type { Student } from '../core/types';
import type { StudentRow } from '../core/teaching';
import { teachingOf } from '../app/derive';
import { addTeachSession, type AppState } from '../app/state';
import { haptic, IconChevron, IconPlus, Money, NoteNum } from './common';

interface Props {
  s: AppState;
  t: ISODate;
  month: MonthId;
  onMonth: (m: MonthId) => void;
  /** `date`: ngày điền sẵn khi đang xem tháng khác. */
  onOpen: (studentId: string, date?: ISODate) => void;
  onAdd: () => void;
}

/**
 * Thứ tự hiển thị cố định (đang dạy trước, rồi theo tên). Không xếp theo công nợ/số buổi:
 * bấm +1 mà danh sách nhảy chỗ thì lần chạm kế tiếp dễ ghi nhầm sang học sinh khác.
 */
export function stableRows(rows: readonly StudentRow[]): StudentRow[] {
  return rows
    .slice()
    .sort((a, b) => Number(!!a.student.archived) - Number(!!b.student.archived) || a.student.name.localeCompare(b.student.name, 'vi', { sensitivity: 'base' }) || a.student.id.localeCompare(b.student.id));
}

/** Ngày điền sẵn khi xem tháng `m`: hôm nay nếu cùng tháng, không thì cùng ngày đó trong tháng `m`. */
export function defaultDayIn(m: MonthId, t: ISODate): ISODate {
  return m === monthOf(t) ? t : dateInMonth(m, Math.min(dayNum(t), daysInMonth(m)));
}

/**
 * Nút +1 buổi: chạm là ghi ngay 1 buổi cho hôm nay (Hoàn tác có sẵn ở toast).
 * Khi đang xem tháng khác (`away`), mở sheet học sinh để chọn ngày thay vì ghi hôm nay.
 */
export function QuickPlus({ student, t, away, onOpen }: { student: Student; t: ISODate; away?: ISODate; onOpen: (id: string, date?: ISODate) => void }) {
  return (
    <button
      type="button"
      class="teach-plus"
      aria-label={away ? `Thêm buổi cho ${student.name}, chọn ngày` : `Ghi thêm 1 buổi hôm nay cho ${student.name}`}
      onClick={() => {
        haptic();
        if (away) onOpen(student.id, away);
        else addTeachSession(student.id, t);
      }}
    >
      +1
    </button>
  );
}

export function TeachTab({ s, t, month, onMonth, onOpen, onAdd }: Props) {
  const v = teachingOf(s, month);
  const away = month !== monthOf(t) ? defaultDayIn(month, t) : undefined;
  const rows = stableRows(v.rows);
  // Học sinh đã ẩn mà tháng này không có buổi/không còn nợ: không nằm trong bảng, gom vào mục "Đã ẩn" để còn hiện lại/xoá được.
  const hidden = s.students
    .filter((st) => st.archived && !v.rows.some((r) => r.student.id === st.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' }));
  const [showHidden, setShowHidden] = useState(false);
  const prev = addMonths(month, -1);
  const next = addMonths(month, 1);
  const hasDebtElsewhere = v.outstandingAll !== v.month.outstanding;

  return (
    <main class="screen" aria-labelledby="teach-h">
      <div class="navbar">
        <div style={{ display: 'flex', alignItems: 'center', marginLeft: '-8px' }}>
          <button class="icon-btn" aria-label={`Tháng ${monthNum(prev)}`} onClick={() => onMonth(prev)}>
            <IconChevron left />
          </button>
          <h1 id="teach-h" style={{ margin: 0, fontSize: '1.0625rem', fontWeight: 600 }} aria-label={`Đi dạy, tháng ${monthNum(month)} năm ${month.slice(0, 4)}`}>
            Tháng {monthNum(month)} <span class="l2" style={{ fontWeight: 400 }}>{month.slice(0, 4)}</span>
          </h1>
          <button class="icon-btn" aria-label={`Tháng ${monthNum(next)}`} onClick={() => onMonth(next)}>
            <IconChevron />
          </button>
        </div>
        <button class="text-btn" style={{ fontWeight: 600 }} onClick={onAdd}>
          <IconPlus /> Học sinh
        </button>
      </div>

      {s.students.length === 0 ? (
        <div class="empty">
          <h2>Chưa có học sinh nào</h2>
          <p>Thêm học sinh và mức thu mỗi buổi. Mỗi buổi dạy chỉ cần bấm +1, app tự tính tiền theo tháng và theo dõi khoản chưa thu.</p>
          <button class="btn" onClick={onAdd}>
            Thêm học sinh
          </button>
        </div>
      ) : (
        <>
          <section class="teach-sum" aria-label="Tổng hợp đi dạy">
            <div class="teach-sum-k">Thu nhập đi dạy</div>
            <p class="teach-total" aria-label={fmtK(v.month.total)}>
              <NoteNum v={v.month.total} />
              <span class="unit">k</span>
            </p>
            <div class="teach-stats">
              <div>
                <div class="k">Số buổi</div>
                <div class="v num">{v.month.count}</div>
              </div>
              <div>
                <div class="k">Đã thu</div>
                <Money v={v.month.collected} class="v green" />
              </div>
              <div>
                <div class="k">Chưa thu</div>
                <Money v={v.month.outstanding} class={'v' + (v.month.outstanding > 0 ? ' orange' : '')} />
              </div>
            </div>
            {hasDebtElsewhere && (
              <div class="teach-debt">
                Công nợ tất cả tháng: <Money v={v.outstandingAll} class="orange num" />
              </div>
            )}
          </section>

          <section class="group" aria-label="Học sinh">
            {away && <p class="group-f teach-away">Đang xem tháng {monthNum(month)}: +1 mở học sinh để chọn ngày dạy trong tháng này.</p>}
            <div class="card teach-list">
              {rows.length === 0 && <div class="row l2">Không có học sinh nào đang dạy.</div>}
              {rows.map((r) => {
                const st = r.student;
                const m = r.month;
                const status =
                  m.outstanding > 0 ? (
                    <span class="tag orange">Chưa thu {fmtK(m.outstanding)}</span>
                  ) : m.count > 0 ? (
                    <span class="tag green-tag">Đã thu đủ</span>
                  ) : null;
                const elsewhere = r.outstandingAll - m.outstanding;
                return (
                  <div class="row-wrap teach-row" key={st.id}>
                    <button class="row" onClick={() => onOpen(st.id, away)} aria-label={`${st.name}, ${fmtK(st.rate)} mỗi buổi, ${m.count} buổi trong tháng. Mở chi tiết`}>
                      <span class="grow">
                        <span class="teach-name">
                          {st.name}
                          {st.archived && <span class="tag">Đã ẩn</span>}
                        </span>
                        <span class="s num">
                          {fmtK(st.rate)}/buổi · {m.count > 0 ? `${m.count} buổi · ${fmtK(m.total)}` : 'chưa có buổi'}
                        </span>
                        {(status || elsewhere > 0) && (
                          <span class="teach-tags">
                            {status}
                            {elsewhere > 0 && <span class="tag orange">Tháng khác còn {fmtK(elsewhere)}</span>}
                          </span>
                        )}
                      </span>
                    </button>
                    {!st.archived && <QuickPlus student={st} t={t} away={away} onOpen={onOpen} />}
                  </div>
                );
              })}
            </div>
          </section>

          {hidden.length > 0 && (
            <section class="group" aria-label="Học sinh đã ẩn">
              <div class="card">
                <button class="row" aria-expanded={showHidden} aria-controls="teach-hidden" onClick={() => setShowHidden((x) => !x)}>
                  <span class="grow">
                    <span class="t">Đã ẩn</span>
                  </span>
                  <span class="l2 num">{hidden.length}</span>
                  <span class={'folder-chev' + (showHidden ? ' open' : '')} aria-hidden="true">
                    <IconChevron size={18} />
                  </span>
                </button>
                {showHidden && (
                  <div id="teach-hidden">
                    {hidden.map((st) => (
                      <button class="row" key={st.id} onClick={() => onOpen(st.id, away)} aria-label={`${st.name}, đã ẩn. Mở chi tiết`}>
                        <span class="grow">
                          <span class="t">{st.name}</span>
                          <span class="s num">{fmtK(st.rate)}/buổi</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <p class="group-f">Mở học sinh để hiện lại hoặc xoá.</p>
            </section>
          )}
        </>
      )}
    </main>
  );
}
