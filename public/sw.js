// Service worker: tải toàn bộ app về máy ngay lần mở đầu tiên để chạy không cần mạng.
// - Lúc cài: đọc index.html, tìm mọi file JS/CSS trong đó và lưu hết vào bộ nhớ đệm.
// - Mở trang: thử mạng trước (để nhận bản mới), mất mạng thì dùng bản đã lưu.
// - File tĩnh (tên có mã hash): dùng bản đã lưu trước.
// - Mỗi lần tải được index.html mới: xoá JS/CSS bản cũ không còn dùng (tránh bộ nhớ đệm phình qua các lần cập nhật).
// Dữ liệu thu chi KHÔNG đi qua đây: nó nằm trong IndexedDB trên máy.
const CACHE = 'thu-chi-v5';
// Một số máy chủ gửi "Vary: Origin"; script module có header Origin nên phải bỏ qua Vary khi tra.
const MATCH = { ignoreVary: true };
const ASSET_RE = /(?:src|href)="(\.?\/?assets\/[^"]+)"/g;
const SHELL = ['./', './manifest.webmanifest', './icon.svg', './apple-touch-icon.png', './icon-192.png', './icon-512.png'];

async function precache() {
  const cache = await caches.open(CACHE);
  const res = await fetch('./index.html', { cache: 'no-store' });
  const html = await res.clone().text();
  const assets = [...html.matchAll(ASSET_RE)].map((m) =>
    m[1].startsWith('./') ? m[1] : './' + m[1].replace(/^\//, ''),
  );
  await cache.put('./index.html', res);
  await cache.addAll([...SHELL, ...assets]);
  // Font nhúng nằm trong CSS: lưu sẵn bản tiếng Việt + latin để chạy offline ngay lần đầu.
  const fonts = new Set();
  for (const css of assets.filter((a) => a.endsWith('.css'))) {
    const text = await (await cache.match(css, MATCH)).text();
    for (const m of text.matchAll(/url\(([^)]+\.woff2)\)/g)) {
      const u = m[1].replace(/["']/g, '');
      if (/vietnamese|latin-[0-9]/.test(u) && !/latin-ext/.test(u)) fonts.add(new URL(u, new URL(css, location.href)).href);
    }
  }
  await Promise.all([...fonts].map((u) => cache.add(u).catch(() => undefined)));
}

/** Lưu index.html mới rồi bỏ các file JS/CSS có mã hash mà bản mới không còn tham chiếu. Font giữ nguyên. */
async function refreshShell(res) {
  const cache = await caches.open(CACHE);
  const html = await res.clone().text();
  await cache.put('./index.html', res);
  const keep = new Set([...html.matchAll(ASSET_RE)].map((m) => new URL(m[1], location.href).href));
  if (!keep.size) return; // không phải trang app (vd trang lỗi) → không dọn gì
  for (const req of await cache.keys()) {
    const u = new URL(req.url);
    if (/\/assets\/[^/]+\.(?:js|css)$/.test(u.pathname) && !keep.has(u.href)) await cache.delete(req);
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil(precache());
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) void refreshShell(res.clone()).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match('./index.html', MATCH)),
    );
    return;
  }
  e.respondWith(
    caches.match(req, MATCH).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
