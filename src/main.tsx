import { render } from 'preact';
// Font nhúng sẵn (chạy offline, đủ dấu tiếng Việt): Saira cho chữ thường, Saira Condensed cho tiêu đề và số tiền.
import '@fontsource/saira/400.css';
import '@fontsource/saira/500.css';
import '@fontsource/saira/600.css';
import '@fontsource/saira/700.css';
import '@fontsource/saira-condensed/600.css';
import '@fontsource/saira-condensed/700.css';
import '@fontsource/saira-condensed/800.css';
import './app/styles.css';
import { initStore } from './app/state';
import { startSync } from './app/syncRuntime';
import { requestPersist } from './app/storage';
import { App } from './ui/App';

// Nạp dữ liệu trước rồi mới vẽ, tránh lần vẽ đầu bị trống.
void initStore().then(() => {
  render(<App />, document.getElementById('app')!);
  void startSync();
});
void requestPersist();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}

// iOS giữ nguyên trang cũ trong bộ nhớ khi icon Màn hình chính chỉ bị thu nhỏ: mỗi lần quay lại app (sau ≥ 20 giây)
// hỏi máy chủ xem có bản mới không; có thì tải lại (dữ liệu nằm trong IndexedDB nên không mất).
if (import.meta.env.PROD) {
  const bundle = (html: string) => (/assets\/index-[^"']+\.js/.exec(html) ?? [])[0] ?? '';
  const mine = bundle(document.documentElement.innerHTML);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    if (!mine || !hiddenAt || Date.now() - hiddenAt < 20_000) return;
    fetch(`${import.meta.env.BASE_URL}index.html?v=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((html) => {
        const latest = bundle(html);
        if (latest && latest !== mine) location.reload();
      })
      .catch(() => undefined);
  });
}
