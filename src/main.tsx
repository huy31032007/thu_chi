import { render } from 'preact';
import './app/styles.css';
import { initStore } from './app/state';
import { requestPersist } from './app/storage';
import { App } from './ui/App';

// Nạp dữ liệu trước rồi mới vẽ, tránh lần vẽ đầu bị trống.
void initStore().then(() => render(<App />, document.getElementById('app')!));
void requestPersist();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}
