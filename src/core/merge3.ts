// Gộp ba chiều (base = lần đồng bộ trước, local = máy này, remote = máy chủ). Hàm thuần.
//
// Quy tắc:
// - Bên nào không đổi so với base thì lấy bên kia; cả hai giống nhau thì lấy luôn.
// - Object thường: gộp từng khoá.
// - Mảng các object có `id` (khoản kế hoạch, thư mục, bút toán): gộp theo id, giữ thứ tự của máy chủ,
//   khoản mới của máy này nối vào cuối.
// - Đường dẫn "cộng dồn" (số dư, quỹ dự phòng): base + (thay đổi máy này) + (thay đổi máy chủ),
//   vì mọi thao tác đều cộng/trừ vào số dư → không mất thao tác của máy nào.
// - Xung đột thật (cả hai sửa cùng một giá trị): xoá vs sửa → giữ bản sửa; còn lại theo `prefer`.

export interface Merge3Options {
  /** Đường dẫn dạng "balance", "a.b" được gộp kiểu cộng dồn. */
  additive?: readonly string[];
  /** Bên thắng khi cả hai sửa cùng một giá trị. */
  prefer?: 'local' | 'remote';
}

type Obj = Record<string, unknown>;

const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);

/** JSON ổn định (sắp xếp khoá) để so sánh sâu. */
export function stableStringify(x: unknown): string {
  if (x === undefined) return 'undefined';
  if (x === null || typeof x !== 'object') return JSON.stringify(x);
  if (Array.isArray(x)) return `[${x.map(stableStringify).join(',')}]`;
  const keys = Object.keys(x as Obj)
    .filter((k) => (x as Obj)[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((x as Obj)[k])}`).join(',')}}`;
}

export const deepEqual = (a: unknown, b: unknown) => a === b || stableStringify(a) === stableStringify(b);

const hasIds = (xs: unknown[]) => xs.every((x) => isObj(x) && typeof x.id === 'string');

export function merge3<T>(base: T | undefined, local: T, remote: T, opts: Merge3Options = {}): T {
  return mergeAt(base, local, remote, '', opts) as T;
}

function mergeAt(b: unknown, l: unknown, r: unknown, path: string, o: Merge3Options): unknown {
  if (deepEqual(l, r)) return l;
  if (deepEqual(l, b)) return r;
  if (deepEqual(r, b)) return l;

  // Cả hai đều đổi.
  if (o.additive?.includes(path) && typeof l === 'number' && typeof r === 'number') {
    const base = typeof b === 'number' ? b : 0;
    return base + (l - base) + (r - base);
  }
  // Một bên xoá, bên kia sửa → giữ bản sửa.
  if (l === undefined) return r;
  if (r === undefined) return l;

  if (isObj(l) && isObj(r)) {
    const bo = isObj(b) ? b : {};
    const out: Obj = {};
    for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) {
      const v = mergeAt(bo[k], l[k], r[k], path ? `${path}.${k}` : k, o);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  if (Array.isArray(l) && Array.isArray(r) && hasIds(l) && hasIds(r)) {
    const ba = Array.isArray(b) && hasIds(b) ? (b as Obj[]) : [];
    const bm = new Map(ba.map((x) => [x.id as string, x]));
    const lm = new Map((l as Obj[]).map((x) => [x.id as string, x]));
    const rm = new Map((r as Obj[]).map((x) => [x.id as string, x]));
    const order = [...rm.keys(), ...[...lm.keys()].filter((id) => !rm.has(id))];
    const out: unknown[] = [];
    for (const id of order) {
      const v = mergeAt(bm.get(id), lm.get(id), rm.get(id), `${path}[]`, o);
      if (v !== undefined) out.push(v);
    }
    return out;
  }

  return o.prefer === 'remote' ? r : l;
}
