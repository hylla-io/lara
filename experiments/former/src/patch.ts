import { isRec } from './check.ts';
import { fail, ok, type Result } from './result.ts';
import { stableStringify } from './tree.ts';

/** One RFC 6902 operation. */
export interface PatchOp {
  op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test';
  path: string;
  value?: unknown;
  from?: string;
}

type Container = Record<string, unknown> | unknown[];

function pointer(p: unknown): Result<string[]> {
  if (typeof p !== 'string') return fail('a path must be a JSON Pointer string');
  if (p === '') return ok([]);
  if (!p.startsWith('/')) return fail(`path ${JSON.stringify(p)} must start with /`);
  return ok(p.slice(1).split('/').map((t) => t.replaceAll('~1', '/').replaceAll('~0', '~')));
}

const INDEX = /^(0|[1-9]\d*)$/;
const same = (a: unknown, b: unknown): boolean => stableStringify(a) === stableStringify(b);

function child(cur: unknown, key: string): unknown {
  if (Array.isArray(cur)) return INDEX.test(key) ? cur[Number(key)] : undefined;
  return isRec(cur) && Object.hasOwn(cur, key) ? cur[key] : undefined;
}

function walk(root: { doc: unknown }, tokens: string[]): Result<{ parent: Container; key: string }> {
  let cur: unknown = root;
  let key = 'doc';
  for (const t of tokens) {
    const next = child(cur, key);
    if (next === undefined) return fail(`nothing at "${key}"`);
    cur = next;
    key = t;
  }
  if (!Array.isArray(cur) && !isRec(cur)) return fail(`"${key}" is inside a value that is not an object or array`);
  return ok({ parent: cur, key });
}

function get(root: { doc: unknown }, path: unknown): Result<unknown> {
  const tokens = pointer(path);
  if (!tokens.ok) return tokens;
  const at = walk(root, tokens.value);
  if (!at.ok) return at;
  const value = child(at.value.parent, at.value.key);
  return value === undefined ? fail(`nothing at ${String(path)}`) : ok(value);
}

function add(root: { doc: unknown }, path: unknown, value: unknown): Result<null> {
  const tokens = pointer(path);
  if (!tokens.ok) return tokens;
  const at = walk(root, tokens.value);
  if (!at.ok) return at;
  const { parent, key } = at.value;
  if (Array.isArray(parent)) {
    if (key === '-') parent.push(value);
    else if (INDEX.test(key) && Number(key) <= parent.length) parent.splice(Number(key), 0, value);
    else return fail(`index ${key} is past the end of an array of ${parent.length}`);
  } else parent[key] = value;
  return ok(null);
}

function remove(root: { doc: unknown }, path: unknown): Result<unknown> {
  const tokens = pointer(path);
  if (!tokens.ok) return tokens;
  const at = walk(root, tokens.value);
  if (!at.ok) return at;
  const { parent, key } = at.value;
  if (Array.isArray(parent)) {
    if (!INDEX.test(key) || Number(key) >= parent.length) return fail(`no item ${key} in an array of ${parent.length}`);
    return ok(parent.splice(Number(key), 1)[0]);
  }
  if (!Object.hasOwn(parent, key)) return fail(`no key "${key}"`);
  const old = parent[key];
  delete parent[key];
  return ok(old);
}

function one(root: { doc: unknown }, op: Record<string, unknown>): Result<unknown> {
  switch (op.op) {
    case 'add':
      return 'value' in op ? add(root, op.path, op.value) : fail('needs a value');
    case 'remove':
      return remove(root, op.path);
    case 'replace': {
      if (!('value' in op)) return fail('needs a value');
      const old = remove(root, op.path);
      return old.ok ? add(root, op.path, op.value) : old;
    }
    case 'move': {
      if (typeof op.from === 'string' && typeof op.path === 'string' && op.path.startsWith(op.from + '/')) {
        return fail('cannot move a value into itself');
      }
      const moved = remove(root, op.from);
      return moved.ok ? add(root, op.path, moved.value) : moved;
    }
    case 'copy': {
      const v = get(root, op.from);
      return v.ok ? add(root, op.path, JSON.parse(JSON.stringify(v.value))) : v;
    }
    case 'test': {
      const v = get(root, op.path);
      return !v.ok ? v : same(v.value, op.value) ? ok(null) : fail('the value differs');
    }
    default:
      return fail('op must be add, remove, replace, move, copy or test');
  }
}

/** Applies a JSON Patch to a copy of the document. */
export function applyPatch(doc: unknown, patch: unknown): Result<unknown> {
  if (!Array.isArray(patch)) return fail('a JSON Patch must be a JSON array of operations');
  const root = { doc: JSON.parse(JSON.stringify(doc)) as unknown };
  for (let i = 0; i < patch.length; i++) {
    const op: unknown = patch[i];
    if (!isRec(op)) return fail(`op ${i + 1}: must be an object`);
    const r = one(root, op);
    if (!r.ok) return fail(`op ${i + 1} (${String(op.op)} ${String(op.path)}): ${r.error}`);
  }
  return ok(root.doc);
}

const esc = (k: string): string => k.replaceAll('~', '~0').replaceAll('/', '~1');

type Key = (x: unknown) => string;
const KEYS: Key[] = [
  (x) => String((x as unknown[])[0]),
  (x) => `${String((x as unknown[])[0])}>${String((x as unknown[])[1])}`,
];

function keyFor(a: unknown[], b: unknown[]): Key | null {
  const led = (xs: unknown[]): boolean => xs.every((x) => Array.isArray(x) && typeof x[0] === 'string');
  if (!led(a) || !led(b)) return null;
  const unique = (xs: unknown[], k: Key): boolean => new Set(xs.map(k)).size === xs.length;
  return KEYS.find((k) => unique(a, k) && unique(b, k)) ?? null;
}

/** A short patch from a to b: items of id-led arrays are matched by id, so one change gives one operation. */
export function diffPatch(a: unknown, b: unknown, path = ''): PatchOp[] {
  if (same(a, b)) return [];
  if (Array.isArray(a) && Array.isArray(b)) {
    const key = keyFor(a, b);
    const byId = key ? diffById(a, b, key, path) : null;
    if (byId) return byId;
    if (a.length === b.length) return a.flatMap((x, i) => diffPatch(x, b[i], `${path}/${i}`));
    return [{ op: 'replace', path, value: b }];
  }
  if (isRec(a) && isRec(b)) {
    const ops: PatchOp[] = [];
    for (const k of Object.keys(a)) if (!(k in b)) ops.push({ op: 'remove', path: `${path}/${esc(k)}` });
    for (const [k, v] of Object.entries(b)) {
      if (!(k in a)) ops.push({ op: 'add', path: `${path}/${esc(k)}`, value: v });
      else ops.push(...diffPatch(a[k], v, `${path}/${esc(k)}`));
    }
    return ops;
  }
  return [{ op: 'replace', path, value: b }];
}

function diffById(a: unknown[], b: unknown[], key: Key, path: string): PatchOp[] | null {
  const inA = new Set(a.map(key));
  const inB = new Set(b.map(key));
  const ops: PatchOp[] = [];
  const cur = [...a];
  for (let i = a.length - 1; i >= 0; i--) {
    if (!inB.has(key(a[i]))) {
      ops.push({ op: 'remove', path: `${path}/${i}` });
      cur.splice(i, 1);
    }
  }
  const order = (xs: unknown[]): string => xs.map(key).filter((k) => inA.has(k) && inB.has(k)).join('\n');
  if (order(cur) !== order(b)) return null;
  b.forEach((item, j) => {
    if (inA.has(key(item))) ops.push(...diffPatch(cur[j], item, `${path}/${j}`));
    else {
      ops.push({ op: 'add', path: j === cur.length ? `${path}/-` : `${path}/${j}`, value: item });
      cur.splice(j, 0, item);
    }
  });
  return ops;
}
