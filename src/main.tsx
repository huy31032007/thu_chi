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
