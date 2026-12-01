// Lưu cục bộ bằng IndexedDB (một bản ghi JSON). Dự phòng localStorage nếu IndexedDB lỗi.

const DB = 'thu-chi';
const STORE = 'kv';
const KEY = 'state';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadRaw(key: string = KEY): Promise<unknown | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const s = localStorage.getItem(key === KEY ? DB : `${DB}:${key}`);
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  }
}

export async function saveRaw(value: unknown, key: string = KEY): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      localStorage.setItem(key === KEY ? DB : `${DB}:${key}`, JSON.stringify(value));
    } catch {
      /* hết chỗ hoặc bị chặn: bỏ qua, người dùng vẫn có thể xuất sao lưu */
    }
  }
}

/** Xin trình duyệt không tự xoá dữ liệu (Safari có thể xoá IndexedDB). */
export async function requestPersist(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
