import { monthNum, type MonthId } from '../core/dates';
import { scoreBand, type HLevel } from '../core/health';
import { fmtK } from '../core/money';
import { monthHealth } from '../app/health';
import type { AppState } from '../app/state';
import { activeDays, combinedUsage, deviceCount, eventName, usageTotals } from '../app/usage';
import { Sheet, SheetTop } from './common';

const LV_CLASS: Record<HLevel, string> = { good: 'green', mid: 'gold', bad: 'red' };
const LV_TEXT: Record<HLevel, string> = { good: 'Tốt', mid: 'Trung bình', bad: 'Kém' };

/** Tổng kết tháng: chỉ số sức khoẻ dòng tiền (chỉ những chỉ số đủ dữ liệu) + cách bạn dùng app 30 ngày gần nhất. */
export function HealthSheet({ s, month, onClose }: { s: AppState; month: MonthId; onClose: () => void }) {
  const { input, metrics, score } = monthHealth(s, month);
  const u30 = combinedUsage(s.usage);
  const use = usageTotals(30, undefined, u30).filter((u) => u.event.startsWith('tab:') || u.event.startsWith('sheet:'));
  const days = activeDays(30, undefined, u30);
  return (
    <Sheet onClose={onClose} labelledBy="health-h">
      <SheetTop id="health-h" title={`Tổng kết tháng ${monthNum(month)}`} onClose={onClose} />
      <div class="stack" style={{ gap: '14px' }}>
        <section class="group">
          <div class="card">
            <div class="cal-month-sum">
              <span>
                Thu <b class="green">{fmtK(input.current.income)}</b>
              </span>
              <span>
                Chi <b class="red">{fmtK(input.current.spend)}</b>
              </span>
              <span>
                Số dư <b>{fmtK(input.balance)}</b>
              </span>
            </div>
            <div class="row" style={{ display: 'block' }}>
              {score.value === null ? (
                <span class="l2">Chưa tính được điểm: chưa đủ dữ liệu.</span>
              ) : (
                <>
                  <b class={LV_CLASS[scoreBand(score.value)]} style={{ fontSize: '1.5rem' }}>
                    {Math.round(score.value)}/100
                  </b>
                  <span class="l2"> · điểm tạm tính, mới có {score.coverage}/100 trọng số</span>
                </>
              )}
              <p class="group-f" style={{ margin: '6px 0 0' }}>
                Điểm chỉ chính thức khi đủ 70/100 trọng số. Còn thiếu: {score.missing.map((m) => `${m.name} (${m.weight})`).join(', ')}. Mốc màu là quy ước của app, chưa kiểm chứng riêng cho Việt Nam.
              </p>
            </div>
          </div>
        </section>
        <section class="group">
          <h2 class="group-h">Chỉ số tháng này</h2>
          <div class="card">
            {metrics.map((m) => (
              <div class="row" key={m.id} style={{ display: 'block' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                  <span>{m.name}</span>
                  <b class={m.level ? LV_CLASS[m.level] : 'l2'}>{m.display ? `${m.display} · ${LV_TEXT[m.level!]}` : 'Chưa tính được'}</b>
                </div>
                <p class="group-f" style={{ margin: '4px 0 0' }}>
                  {m.comment}
                </p>
              </div>
            ))}
          </div>
          <p class="group-f">
            Tháng đang diễn ra thì số liệu tính đến hôm nay. Chi tiêu dùng không gồm chuyển chứng khoán và điều chỉnh đối soát. "Ngoài kế hoạch" = chi nhanh không gắn ngân sách. Số ngày sống tính theo chi trung bình 3 tháng gần nhất. Biến động cần tối thiểu 6 tháng đã qua.
          </p>
        </section>
        <section class="group">
          <h2 class="group-h">Bạn dùng app thế nào (30 ngày)</h2>
          <div class="card">
            <div class="row l2" style={{ display: 'block' }}>
              Mở app {days}/30 ngày. Gộp {deviceCount(u30)} thiết bị đã đồng bộ, đếm từ lúc cập nhật bản này.
            </div>
            {use.length === 0 && <div class="row l2">Chưa có số liệu.</div>}
            {use.slice(0, 12).map((u) => (
              <div class="ledger-row" key={u.event} style={{ gridTemplateColumns: '1fr auto' }}>
                <span>{eventName(u.event)}</span>
                <span class="r">{u.count}</span>
              </div>
            ))}
          </div>
        </section>
        <p class="group-f">Muốn Claude phân tích sâu và gợi ý chỉnh app: mở Phân tích tháng, sao chép gói thông tin (đã kèm các chỉ số và số đếm này).</p>
      </div>
    </Sheet>
  );
}
