import type { ButtonHTMLAttributes } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ddmm, isValidISO, longDate, monthNum, monthOf, WEEKDAY_LONG, weekday, type ISODate } from '../core/dates';
import { fmtK } from '../core/money';
import { MAX_NAME, MAX_NOTE, monthStats, paymentsWithSessions, unpaidOf } from '../core/teaching';
import type { TeachSession } from '../core/types';
import {
  addStudent,
  addTeachSession,
  collectTeaching,
  deleteStudent,
  deleteTeachSession,
  parseAmount,
  revertTeachPayment,
  updateStudent,
  updateTeachSession,
  type AppState,
} from '../app/state';
import { Check, haptic, IconChevron, IconPencil, IconPlus, IconTrash, Money, Sheet, SheetTop, toInput } from './common';

const dayText = (d: ISODate) => `${ddmm(d)} · ${WEEKDAY_LONG[weekday(d)]}`;

/**
 * Ngày đã chọn, viết rõ kiểu Việt ("Thứ Năm, 3 tháng 12"): ô `type="date"` hiển thị theo
 * vùng của máy (có thể là mm/dd/yyyy) nên luôn kèm dòng chữ này để khỏi nhầm ngày/tháng.
 */
function pickedDay(d: string, t: ISODate): string | null {
  if (!isValidISO(d)) return null;
  if (d === t) return 'hôm nay';
  return longDate(d) + (d.slice(0, 4) !== t.slice(0, 4) ? ` năm ${d.slice(0, 4)}` : '');
}

function ratePreview(text: string): { text: string; err: boolean } {
  if (!text.trim()) return { text: '', err: false };
  const r = parseAmount(text);
  return r.ok ? { text: `${fmtK(r.amount)}/buổi`, err: false } : { text: r.message, err: true };
}

/** Nút nhận focus khi vừa hiện (hộp xác nhận thay chỗ nút vừa bấm → focus không rơi về <body>). */
function FocusButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <button ref={ref} {...props} />;
}

// ───────────── Thêm học sinh ─────────────

export function AddStudentSheet({ t, onClose }: { t: ISODate; onClose: () => void }) {
  const [name, setName] = useState('');
  const [rate, setRate] = useState('');
  const [err, setErr] = useState<{ field: string; message: string } | null>(null);
  const pv = ratePreview(rate);

  const submit = (e: Event) => {
    e.preventDefault();
    const r = addStudent(name, rate, t);
    if (!r.ok) return setErr({ field: r.field, message: r.message });
    onClose();
  };

  return (
    <Sheet onClose={onClose} labelledBy="addst-h">
      <SheetTop id="addst-h" title="Thêm học sinh" onClose={onClose} />
      <form class="stack" onSubmit={submit} style={{ gap: '12px' }}>
        <label class="sr-only" for="st-name">
          Tên học sinh
        </label>
        <input
          id="st-name"
          class="field"
          type="text"
          data-autofocus
          autocomplete="off"
          maxLength={MAX_NAME}
          placeholder="Tên học sinh"
          enterkeyhint="next"
          value={name}
          aria-invalid={err?.field === 'name'}
          onInput={(e) => {
            setName(e.currentTarget.value);
            setErr(null);
          }}
        />
        <label class="sr-only" for="st-rate">
          Đơn giá mỗi buổi (nghìn đồng)
        </label>
        <input
          id="st-rate"
          class="field num"
          type="text"
          inputMode="text"
          autocomplete="off"
          autocapitalize="off"
          placeholder="Đơn giá mỗi buổi, vd 160"
          enterkeyhint="done"
          value={rate}
          aria-invalid={err?.field === 'rate' || pv.err}
          onInput={(e) => {
            setRate(e.currentTarget.value);
            setErr(null);
          }}
        />
        <p class={'preview' + (err || pv.err ? ' err' : ' gold')} aria-live="polite">
          {err?.message ?? pv.text}
        </p>
        <button class="btn" type="submit">
          Thêm học sinh
        </button>
      </form>
    </Sheet>
  );
}

// ───────────── Chi tiết học sinh ─────────────

interface Props {
  s: AppState;
  t: ISODate;
  studentId: string;
  /** Ngày điền sẵn cho "Thêm buổi" (mở từ tháng khác ở tab Đi dạy); mặc định hôm nay. */
  date?: ISODate;
  onClose: () => void;
  /** Đã thu xong → mở bảng chia tiền. */
  onCollected: (splitId: string) => void;
}

function SessionLine({ ss, on, onToggle, onEdit, onDelete, editing }: { ss: TeachSession; on: boolean; onToggle: () => void; onEdit: () => void; onDelete: () => void; editing: boolean }) {
  return (
    <div class="row-wrap teach-sess">
      <button
        class="row"
        aria-pressed={on}
        aria-label={`${dayText(ss.date)}${ss.note ? ', ' + ss.note : ''}, ${fmtK(ss.rate)}. ${on ? 'Đang chọn để thu' : 'Chưa chọn'}`}
        onClick={onToggle}
      >
        <Check on={on} />
        <span class="grow">
          <span class="t">{dayText(ss.date)}</span>
          {ss.note && <span class="s">{ss.note}</span>}
        </span>
        <Money v={ss.rate} class="amt" />
      </button>
      <button class="mini-act" aria-label={`Sửa buổi ${ddmm(ss.date)}`} aria-expanded={editing} onClick={onEdit}>
        <IconPencil />
      </button>
      <button class="mini-act" aria-label={`Xoá buổi ${ddmm(ss.date)}`} onClick={onDelete}>
        <IconTrash />
      </button>
    </div>
  );
}

function SessionEditor({ ss, t, onDone }: { ss: TeachSession; t: ISODate; onDone: () => void }) {
  const [date, setDate] = useState<string>(ss.date);
  const [note, setNote] = useState(ss.note ?? '');
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      class="teach-edit"
      onSubmit={(e) => {
        e.preventDefault();
        const r = updateTeachSession(ss.id, { date, note });
        if (!r.ok) return setErr(r.message);
        onDone();
      }}
    >
      <label class="teach-lbl">
        Ngày dạy
        <input class="field" type="date" value={date} aria-invalid={!!err} onInput={(e) => { setDate(e.currentTarget.value); setErr(null); }} />
        {pickedDay(date, t) && <span class="teach-day">{pickedDay(date, t)}</span>}
      </label>
      <label class="teach-lbl">
        Ghi chú
        <input class="field" type="text" maxLength={MAX_NOTE} autocomplete="off" placeholder="vd dạy bù" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      </label>
      {err && <p class="preview err">{err}</p>}
      <div class="teach-edit-btns">
        <button type="button" class="btn gray" onClick={onDone}>
          Huỷ
        </button>
        <button type="submit" class="btn">
          Lưu buổi
        </button>
      </div>
    </form>
  );
}

export function StudentSheet({ s, t, studentId, date: initialDate, onClose, onCollected }: Props) {
  const st = s.students.find((x) => x.id === studentId);
  const [editProfile, setEditProfile] = useState(false);
  const [name, setName] = useState(st?.name ?? '');
  const [rateText, setRateText] = useState(st ? toInput(st.rate) : '');
  const [profErr, setProfErr] = useState<{ field: string; message: string } | null>(null);

  const [date, setDate] = useState<string>(initialDate ?? t);
  const [note, setNote] = useState('');
  const [addErr, setAddErr] = useState<string | null>(null);

  const [off, setOff] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [collectErr, setCollectErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [confirmRevert, setConfirmRevert] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [delErr, setDelErr] = useState<string | null>(null);

  if (!st) return null;

  const sessions = s.teachSessions;
  const unpaid = unpaidOf(sessions, st.id);
  const chosen = unpaid.filter((x) => !off.has(x.id));
  const chosenTotal = chosen.reduce((a, x) => a + x.rate, 0);
  const history = paymentsWithSessions(s.teachPayments, sessions, st.id);
  const m = monthOf(initialDate ?? t);
  const ms = monthStats(sessions, st.id, m);
  const ratePv = ratePreview(rateText);

  const toggle = (id: string, set: Set<string>, put: (x: Set<string>) => void) => {
    const n = new Set(set);
    if (!n.delete(id)) n.add(id);
    put(n);
  };

  const saveProfile = (e: Event) => {
    e.preventDefault();
    const r = updateStudent(st.id, { name, rateText });
    if (!r.ok) return setProfErr({ field: r.field, message: r.message });
    setProfErr(null);
    setEditProfile(false);
  };

  const addSession = (e: Event) => {
    e.preventDefault();
    const r = addTeachSession(st.id, t, date, note);
    if (!r.ok) return setAddErr(r.message);
    haptic();
    setAddErr(null);
    setNote('');
  };

  const collect = () => {
    const r = collectTeaching(st.id, chosen.map((x) => x.id), t);
    if (!r.ok) return setCollectErr(r.message);
    haptic();
    onCollected(r.splitId);
  };

  return (
    <Sheet onClose={onClose} labelledBy="stu-h">
      <SheetTop id="stu-h" title={st.name} onClose={onClose} lead />

      <section class="teach-head" aria-label="Thông tin học sinh">
        {editProfile ? (
          <form class="stack" onSubmit={saveProfile} style={{ gap: '10px' }}>
            <label class="sr-only" for="stu-name">
              Tên học sinh
            </label>
            <input id="stu-name" class="field" type="text" autocomplete="off" maxLength={MAX_NAME} value={name} aria-invalid={profErr?.field === 'name'} onInput={(e) => { setName(e.currentTarget.value); setProfErr(null); }} />
            <label class="sr-only" for="stu-rate">
              Đơn giá mỗi buổi (nghìn đồng)
            </label>
            <input id="stu-rate" class="field num" type="text" autocomplete="off" autocapitalize="off" placeholder="Đơn giá mỗi buổi" value={rateText} aria-invalid={profErr?.field === 'rate' || ratePv.err} onInput={(e) => { setRateText(e.currentTarget.value); setProfErr(null); }} />
            <p class={'preview' + (profErr || ratePv.err ? ' err' : ' gold')} aria-live="polite" style={{ margin: 0 }}>
              {profErr?.message ?? ratePv.text}
            </p>
            <p class="group-f" style={{ padding: 0, margin: 0 }}>
              Buổi chưa thu sẽ đổi theo đơn giá mới, buổi đã thu giữ nguyên.
            </p>
            <div class="teach-edit-btns">
              <button
                type="button"
                class="btn gray"
                onClick={() => {
                  setEditProfile(false);
                  setProfErr(null);
                  setName(st.name);
                  setRateText(toInput(st.rate));
                }}
              >
                Huỷ
              </button>
              <button type="submit" class="btn">
                Lưu
              </button>
            </div>
          </form>
        ) : (
          <div class="teach-head-row">
            <div class="grow">
              <div class="teach-rate num">
                {fmtK(st.rate)}/buổi {st.archived && <span class="tag">Đã ẩn</span>}
              </div>
              <div class="teach-month l2 num">
                Tháng {monthNum(m)}: {ms.count} buổi · {fmtK(ms.total)}
                {ms.outstanding > 0 && <> · chưa thu {fmtK(ms.outstanding)}</>}
              </div>
            </div>
            <button
              class="text-btn"
              aria-label={`Sửa tên và đơn giá của ${st.name}`}
              onClick={() => {
                setName(st.name);
                setRateText(toInput(st.rate));
                setEditProfile(true);
              }}
            >
              <IconPencil /> Sửa
            </button>
          </div>
        )}
      </section>

      <form class="teach-add" onSubmit={addSession} aria-label="Thêm buổi dạy">
        <h2 class="group-h" style={{ padding: 0 }}>
          Thêm buổi
        </h2>
        <div class="teach-add-fields">
          <label class="teach-lbl">
            Ngày dạy
            <input class="field" type="date" value={date} aria-invalid={!!addErr} onInput={(e) => { setDate(e.currentTarget.value); setAddErr(null); }} />
          </label>
          <label class="teach-lbl">
            Ghi chú (tuỳ chọn)
            <input class="field" type="text" maxLength={MAX_NOTE} autocomplete="off" placeholder="vd dạy bù" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
          </label>
        </div>
        {addErr && (
          <p class="preview err" role="alert">
            {addErr}
          </p>
        )}
        <button class="btn" type="submit" disabled={st.archived}>
          <IconPlus /> {pickedDay(date, t) ? `Thêm buổi ${pickedDay(date, t)}` : 'Thêm buổi'}
        </button>
        {st.archived && <p class="group-f" style={{ padding: 0 }}>Học sinh đang ẩn. Hiện lại để thêm buổi.</p>}
      </form>

      <section class="group" aria-labelledby="unpaid-h">
        <h2 class="group-h" id="unpaid-h">
          <span>Chưa thu</span>
          <span class="num">
            {unpaid.length} buổi · <Money v={unpaid.reduce((a, x) => a + x.rate, 0)} />
          </span>
        </h2>
        {unpaid.length === 0 ? (
          <div class="card">
            <div class="row l2">Không có buổi nào chờ thu.</div>
          </div>
        ) : (
          <div class="card teach-unpaid">
            {unpaid.map((x) => (
              <div key={x.id}>
                <SessionLine
                  ss={x}
                  on={!off.has(x.id)}
                  editing={editing === x.id}
                  onToggle={() => {
                    setCollectErr(null);
                    toggle(x.id, off, setOff);
                  }}
                  onEdit={() => setEditing(editing === x.id ? null : x.id)}
                  onDelete={() => {
                    if (editing === x.id) setEditing(null);
                    deleteTeachSession(x.id);
                  }}
                />
                {editing === x.id && <SessionEditor ss={x} t={t} onDone={() => setEditing(null)} />}
              </div>
            ))}
          </div>
        )}
        {unpaid.length > 0 && <p class="group-f">Chạm từng buổi để chọn hoặc bỏ chọn trước khi thu.</p>}
      </section>

      <section class="group" aria-labelledby="paid-h">
        <h2 class="group-h" id="paid-h">
          <span>Đã thu</span>
        </h2>
        {history.length === 0 ? (
          <div class="card">
            <div class="row l2">Chưa có lần thu nào.</div>
          </div>
        ) : (
          <div class="card">
            {history.map(({ payment: p, sessions: ps }) => {
              const isOpen = open.has(p.id);
              return (
                <div key={p.id} class="teach-pay">
                  <button class="row" aria-expanded={isOpen} onClick={() => toggle(p.id, open, setOpen)}>
                    <span class="grow">
                      <span class="t">Đã thu {ddmm(p.date)}</span>
                      <span class="s num">
                        {ps.length} buổi · {fmtK(p.amount)}
                      </span>
                    </span>
                    <span class={'folder-chev' + (isOpen ? ' open' : '')} aria-hidden="true">
                      <IconChevron size={18} />
                    </span>
                  </button>
                  {isOpen && (
                    <div class="teach-pay-body">
                      {ps.map((x) => (
                        <div class="teach-pay-line" key={x.id}>
                          <span class="grow">
                            {dayText(x.date)}
                            {x.note && <span class="l2"> · {x.note}</span>}
                          </span>
                          <Money v={x.rate} class="num" />
                        </div>
                      ))}
                      {confirmRevert === p.id ? (
                        <div class="teach-confirm">
                          <p>Hoàn lại lần thu {fmtK(p.amount)}? Số dư giảm tương ứng và các buổi này về Chưa thu.</p>
                          <div class="teach-edit-btns">
                            <FocusButton class="btn gray" onClick={() => setConfirmRevert(null)}>
                              Giữ nguyên
                            </FocusButton>
                            <button
                              class="btn danger"
                              onClick={() => {
                                setConfirmRevert(null);
                                revertTeachPayment(p.id);
                              }}
                            >
                              Hoàn lại
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button class="text-btn red" onClick={() => setConfirmRevert(p.id)}>
                          Hoàn lại lần thu
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section class="teach-danger" aria-label="Quản lý học sinh">
        <button
          class="btn gray"
          onClick={() => {
            if (updateStudent(st.id, { archived: !st.archived }).ok && !st.archived) onClose();
          }}
        >
          {st.archived ? 'Hiện lại học sinh' : 'Ẩn học sinh'}
        </button>
        {confirmDel ? (
          <div class="teach-confirm">
            <p>
              Xoá {st.name}
              {unpaid.length > 0 ? ` và ${unpaid.length} buổi chưa thu` : ''}? Có thể hoàn tác trong 5 giây.
            </p>
            <div class="teach-edit-btns">
              <FocusButton class="btn gray" onClick={() => setConfirmDel(false)}>
                Giữ lại
              </FocusButton>
              <button
                class="btn danger"
                onClick={() => {
                  if (deleteStudent(st.id)) return onClose();
                  setConfirmDel(false);
                  setDelErr(`${st.name} đã có lần thu tiền nên không xoá được. Bạn có thể ẩn học sinh để gọn danh sách.`);
                }}
              >
                Xoá học sinh
              </button>
            </div>
          </div>
        ) : (
          <button class="btn danger" onClick={() => setConfirmDel(true)}>
            Xoá học sinh
          </button>
        )}
        {delErr && (
          <p class="preview err" role="alert">
            {delErr}
          </p>
        )}
      </section>

      {unpaid.length > 0 && (
        <div class="teach-cta">
          {collectErr && (
            <p class="preview err" role="alert" style={{ margin: '0 0 6px' }}>
              {collectErr}
            </p>
          )}
          <button class="btn" disabled={chosen.length === 0} onClick={collect}>
            {chosen.length === 0 ? 'Chọn buổi để thu tiền' : `Đã thu ${fmtK(chosenTotal)} · ${chosen.length} buổi`}
          </button>
        </div>
      )}
    </Sheet>
  );
}
