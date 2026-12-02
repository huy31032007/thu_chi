import { useEffect, useState } from 'preact/hooks';
import { randomPassphrase, type SyncKeys } from '../app/crypto';
import type { AppState } from '../app/state';
import { decodeLink, type LinkPayload, type RemoteRecord } from '../app/sync';
import { DEFAULT_SYNC_URL, sync, useSyncStatus } from '../app/syncRuntime';

const MIN_PASS = 10;

const hhmm = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

type Step = { kind: 'form' } | { kind: 'choose'; keys: SyncKeys; remote: RemoteRecord } | { kind: 'create'; keys: SyncKeys };

export function SyncSection({ s, onToast, link }: { s: AppState; onToast: (m: string) => void; link?: LinkPayload | null }) {
  const status = useSyncStatus();
  const [endpoint, setEndpoint] = useState(sync.endpoint ?? DEFAULT_SYNC_URL);
  const [pass, setPass] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [confirmOff, setConfirmOff] = useState(false);

  const localEmpty = Object.values(s.months).every((m) => !m.items.length) && !s.ledger.length && !s.entries.length;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message || 'Có lỗi, thử lại.');
    } finally {
      setBusy(false);
    }
  };

  // Link kết nối dán tay (icon trên Màn hình chính iPhone: bấm link sẽ mở Safari chứ không mở trong icon).
  const [pasteText, setPasteText] = useState('');
  const [pasted, setPasted] = useState<LinkPayload | null>(null);
  const active = link ?? pasted;
  const usePasted = async () => {
    const l = await decodeLink(pasteText.trim());
    if (!l) return setErr('Link kết nối không hợp lệ. Tạo lại link trên máy đang có dữ liệu rồi dán đủ cả đường link.');
    setErr(null);
    setPasted(l);
  };

  // Mở từ link kết nối: dùng khoá trong link, khỏi nhập mật khẩu.
  useEffect(() => {
    const link = active;
    if (!link || sync.enabled) return;
    setEndpoint(link.endpoint);
    void run(async () => {
      const { keys, remote } = await sync.probeKeys(link.endpoint, link);
      if (remote && localEmpty) {
        await sync.enable(link.endpoint, keys, remote, 'download');
        onToast('Đã kết nối và tải dữ liệu về máy này.');
      } else if (remote) setStep({ kind: 'choose', keys, remote });
      else setStep({ kind: 'create', keys });
    });
  }, [active]);

  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const [linkMsg, setLinkMsg] = useState<string | null>(null);
  const copyLink = async () => {
    const part = sync.exportLink();
    if (!part) return;
    const url = `${location.origin}${location.pathname}#${part}`;
    setLinkUrl(url);
    setLinkMsg(null);
    try {
      const nav = navigator as Navigator & { share?: (d: { title?: string; url?: string }) => Promise<void> };
      if (nav.share && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
        await nav.share({ title: 'Kết nối app thu chi', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setLinkMsg('Đã chép link. Gửi sang điện thoại rồi mở bằng Safari.');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setLinkMsg('Chưa tự chép được. Chạm vào ô dưới, chọn hết rồi chép bằng tay.');
    }
  };

  const connect = (e: Event) => {
    e.preventDefault();
    if (!/^https?:\/\/\S+$/.test(endpoint.trim())) return setErr('Nhập địa chỉ máy chủ, vd https://thu-chi-sync.ten-ban.workers.dev');
    if (pass.trim().length < MIN_PASS) return setErr(`Mật khẩu đồng bộ cần ít nhất ${MIN_PASS} ký tự.`);
    void run(async () => {
      const { keys, remote } = await sync.probe(endpoint.trim(), pass);
      if (remote && localEmpty) {
        await sync.enable(endpoint.trim(), keys, remote, 'download');
        onToast('Đã tải dữ liệu đồng bộ về máy này.');
      } else if (remote) setStep({ kind: 'choose', keys, remote });
      else setStep({ kind: 'create', keys });
    });
  };

  const finish = (mode: 'download' | 'upload', keys: SyncKeys, remote: RemoteRecord | null) =>
    run(async () => {
      await sync.enable(endpoint.trim(), keys, remote, mode);
      setPass('');
      setStep({ kind: 'form' });
      onToast(mode === 'download' ? 'Đã tải dữ liệu đồng bộ về máy này.' : 'Đã bật đồng bộ.');
    });

  const statusText =
    status.kind === 'syncing'
      ? 'Đang đồng bộ…'
      : status.kind === 'offline'
        ? `Chưa có mạng, sẽ tự đồng bộ khi có mạng.${status.lastSyncAt ? ` Lần cuối ${hhmm(status.lastSyncAt)}.` : ''}`
        : status.kind === 'error'
          ? status.message
          : status.kind === 'idle'
            ? status.lastSyncAt
              ? `Đã đồng bộ lúc ${hhmm(status.lastSyncAt)}.`
              : 'Đã bật đồng bộ.'
            : '';

  if (status.kind !== 'off') {
    return (
      <section class="group">
        <h2 class="group-h">Đồng bộ</h2>
        <div class="card">
          <div class="form-row">
            <span>Trạng thái</span>
            <span class={status.kind === 'error' ? 'red' : 'l2'} style={{ textAlign: 'right', fontSize: '0.9375rem' }} role="status">
              {statusText}
            </span>
          </div>
          <div class="form-row">
            <span>Máy chủ</span>
            <span class="l2" style={{ fontSize: '0.875rem', overflowWrap: 'anywhere', textAlign: 'right' }}>
              {(sync.endpoint ?? '').replace(/^https?:\/\//, '')}
            </span>
          </div>
        </div>
        <div class="stack" style={{ marginTop: '10px' }}>
          <button class="btn" disabled={status.kind === 'syncing'} onClick={() => void sync.syncNow()}>
            Đồng bộ ngay
          </button>
          <button class="btn gray" onClick={() => void copyLink()}>
            Tạo link kết nối cho điện thoại
          </button>
          {linkUrl && (
            <div class="stack" style={{ gap: '6px' }}>
              {linkMsg && (
                <p class="group-f" role="status">
                  {linkMsg}
                </p>
              )}
              <input class="field" readOnly value={linkUrl} aria-label="Link kết nối" onFocus={(e) => e.currentTarget.select()} />
              <p class="group-f">Link chứa khoá mở dữ liệu: chỉ gửi cho chính bạn (AirDrop, Ghi chú, Zalo "Cloud của tôi").</p>
            </div>
          )}
          {confirmOff ? (
            <>
              <p class="group-f">Tắt trên máy này: dữ liệu vẫn còn trên máy và trên máy chủ, chỉ ngừng đồng bộ. Bật lại bằng cùng mật khẩu.</p>
              <button
                class="btn danger"
                onClick={() =>
                  void sync.disable().then(() => {
                    setConfirmOff(false);
                    onToast('Đã tắt đồng bộ trên máy này.');
                  })
                }
              >
                Tắt đồng bộ
              </button>
              <button class="btn gray" onClick={() => setConfirmOff(false)}>
                Giữ lại
              </button>
            </>
          ) : (
            <button class="btn gray" onClick={() => setConfirmOff(true)}>
              Tắt đồng bộ trên máy này
            </button>
          )}
        </div>
        {err && <p class="group-f red">{err}</p>}
        <p class="group-f">
          Dữ liệu được mã hoá trên máy trước khi gửi; máy chủ không đọc được số liệu của bạn. Link kết nối chứa khoá mở dữ liệu: chỉ gửi cho chính bạn (AirDrop, Ghi chú, Zalo "Cloud của tôi") và
          xoá tin nhắn sau khi dùng.
        </p>
      </section>
    );
  }

  if (step.kind === 'choose') {
    return (
      <section class="group">
        <h2 class="group-h">Đồng bộ</h2>
        <p class="group-f" style={{ marginBottom: '10px' }}>
          Máy chủ đã có dữ liệu (cập nhật {hhmm(step.remote.updatedAt)}). Máy này cũng có dữ liệu. Chọn bản muốn giữ:
        </p>
        <div class="stack">
          <button class="btn" disabled={busy} onClick={() => void finish('download', step.keys, step.remote)}>
            Dùng dữ liệu đã đồng bộ (thay máy này)
          </button>
          <button class="btn gray" disabled={busy} onClick={() => void finish('upload', step.keys, step.remote)}>
            Ghi dữ liệu máy này lên (thay bản đã đồng bộ)
          </button>
          <button class="btn gray" disabled={busy} onClick={() => setStep({ kind: 'form' })}>
            Quay lại
          </button>
        </div>
        {err && <p class="group-f red">{err}</p>}
      </section>
    );
  }

  if (step.kind === 'create') {
    return (
      <section class="group">
        <h2 class="group-h">Đồng bộ</h2>
        <p class="group-f" style={{ marginBottom: '10px' }}>
          Chưa có dữ liệu nào với mật khẩu này. Nếu bạn đã bật đồng bộ ở máy khác, có thể bạn gõ sai mật khẩu: hãy quay lại và gõ lại.
        </p>
        <div class="stack">
          <button class="btn" disabled={busy} onClick={() => void finish('upload', step.keys, null)}>
            Tạo kho đồng bộ mới từ máy này
          </button>
          <button class="btn gray" disabled={busy} onClick={() => setStep({ kind: 'form' })}>
            Quay lại
          </button>
        </div>
        {err && <p class="group-f red">{err}</p>}
      </section>
    );
  }

  if (active && busy) {
    return (
      <section class="group">
        <h2 class="group-h">Đồng bộ</h2>
        <p class="group-f" role="status">Đang kết nối bằng link…</p>
      </section>
    );
  }

  return (
    <section class="group">
      <h2 class="group-h">Đồng bộ máy tính ↔ điện thoại</h2>
      <form class="card" onSubmit={connect}>
        <label class="form-row">
          <span>Máy chủ</span>
          <input
            type="url"
            inputMode="url"
            autocapitalize="off"
            autocomplete="off"
            placeholder="https://….workers.dev"
            value={endpoint}
            onInput={(e) => setEndpoint(e.currentTarget.value)}
            style={{ width: '12rem' }}
          />
        </label>
        <label class="form-row">
          <span>Mật khẩu</span>
          <input
            type={(show ? 'text' : 'password') as 'password'}
            autocapitalize="off"
            autocomplete="new-password"
            spellcheck={false}
            placeholder={`≥ ${MIN_PASS} ký tự`}
            value={pass}
            onInput={(e) => setPass(e.currentTarget.value)}
            style={{ width: '12rem' }}
          />
        </label>
        <div class="form-row" style={{ justifyContent: 'flex-start', gap: '16px' }}>
          <button type="button" class="text-btn" onClick={() => setShow((x) => !x)}>
            {show ? 'Ẩn' : 'Hiện'}
          </button>
          <button
            type="button"
            class="text-btn"
            onClick={() => {
              setPass(randomPassphrase());
              setShow(true);
            }}
          >
            Tạo mật khẩu ngẫu nhiên
          </button>
        </div>
        <div style={{ padding: '6px 16px 14px' }}>
          <button class="btn" type="submit" disabled={busy}>
            {busy ? 'Đang kết nối…' : 'Kết nối'}
          </button>
        </div>
      </form>
      <div class="card" style={{ marginTop: '12px' }}>
        <div class="form-row" style={{ display: 'block' }}>
          <span>Hoặc dán link kết nối</span>
          <div class="nhan-add" style={{ marginTop: '8px' }}>
            <input
              class="field"
              type="url"
              inputMode="url"
              autocapitalize="off"
              autocomplete="off"
              spellcheck={false}
              placeholder="https://…#sync=…"
              aria-label="Link kết nối"
              value={pasteText}
              onInput={(e) => setPasteText(e.currentTarget.value)}
            />
            <button type="button" class="btn gray" style={{ width: 'auto', padding: '0 16px' }} disabled={busy || !pasteText.trim()} onClick={() => void usePasted()}>
              Kết nối
            </button>
          </div>
        </div>
      </div>
      {err && <p class="group-f red">{err}</p>}
      <p class="group-f">
        Trên iPhone, icon ở Màn hình chính có dữ liệu riêng với Safari: mở Cài đặt trong icon rồi dán link kết nối (hoặc nhập cùng mật khẩu) để dùng chung dữ liệu.
        Nhập cùng một mật khẩu trên máy tính và điện thoại để dùng chung dữ liệu. Mật khẩu dùng để mã hoá dữ liệu: mất mật khẩu thì không mở được bản đồng bộ, hãy lưu nó vào
        Ghi chú hoặc trình quản lý mật khẩu.
      </p>
    </section>
  );
}
