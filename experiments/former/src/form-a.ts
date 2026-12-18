import { check, isRec } from './check.ts';
import { fail, ok, type Result } from './result.ts';
import { didYouMean } from './suggest.ts';
import type { View } from './tree.ts';

type Rec = Record<string, unknown>;
const q = (v: unknown): string => JSON.stringify(v) ?? String(v);

/** The tree written with short keys and positional rows: the writing form of forms A and B. */
export function toCompact(v: View): Rec {
  if (v.view === 'table') {
    const o: Rec = {};
    if (v.options.sort) o.s = [v.options.sort.col, v.options.sort.dir];
    if (v.options.highlight !== undefined) o.h = v.options.highlight;
    if (v.options.hidden.length > 0) o.x = [...v.options.hidden];
    if (v.options.open) o.open = [v.options.open.row, [...v.options.open.steps]];
    const doc: Rec = {
      v: 'table',
      id: v.id,
      t: v.title,
      c: v.columns.map((c) => [c.id, c.title, c.kind]),
      r: v.rows.map((r) => [r.id, ...v.columns.map((c) => r.cells[c.id] ?? '')]),
    };
    if (Object.keys(o).length > 0) doc.o = o;
    return doc;
  }
  if (v.view === 'graph') {
    return {
      v: 'graph',
      id: v.id,
      t: v.title,
      n: v.nodes.map((n) => (n.svg === undefined ? [n.id, n.title, n.one_line, n.short] : [n.id, n.title, n.one_line, n.short, n.svg])),
      e: v.edges.map((e) => [e.from, e.to, e.kind]),
      tr: v.tours.map((t) => [t.id, t.title, [...t.stops]]),
    };
  }
  return {
    v: 'scene',
    id: v.id,
    p: v.preset,
    a: { ...v.params },
    say: v.narration.map((s) => [s.id, s.time, s.text]),
    pt: v.points.map((p) => [p.id, p.x, p.y, p.drag]),
  };
}

/** One key per line and one row per line, as a model is shown it. */
export function formatCompact(doc: unknown): string {
  if (!isRec(doc)) return JSON.stringify(doc);
  const parts = Object.entries(doc).map(([k, v]) => {
    if (Array.isArray(v) && v.length > 0 && v.every(Array.isArray)) {
      return `${JSON.stringify(k)}:[\n${v.map((x) => '  ' + JSON.stringify(x)).join(',\n')}\n]`;
    }
    return `${JSON.stringify(k)}:${JSON.stringify(v)}`;
  });
  return `{\n${parts.join(',\n')}\n}`;
}

function keys(o: Rec, allowed: readonly string[], where: string, e: string[]): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) e.push(`${where}: unknown key ${q(k)}${didYouMean(k, allowed)}`);
}

function tuples(v: unknown, key: string, sizes: readonly number[], e: string[]): unknown[][] {
  if (!Array.isArray(v)) {
    e.push(`"${key}" must be an array`);
    return [];
  }
  const out: unknown[][] = [];
  v.forEach((item, i) => {
    if (Array.isArray(item) && sizes.includes(item.length)) out.push(item);
    else {
      const id = Array.isArray(item) ? ` ${q(item[0])}` : '';
      e.push(`"${key}" item ${i + 1}${id}: must be an array of ${sizes.join(' or ')} items`);
    }
  });
  return out;
}

function table(d: Rec, e: string[]): unknown {
  keys(d, ['v', 'id', 't', 'c', 'r', 'o'], 'table', e);
  const columns = tuples(d.c, 'c', [3], e).map(([id, title, kind]) => ({ id, title, kind }));
  const rows: unknown[] = [];
  if (!Array.isArray(d.r)) e.push('"r" must be an array of rows');
  else {
    d.r.forEach((r, i) => {
      if (!Array.isArray(r)) {
        e.push(`"r" item ${i + 1}: a row is an array: its id, then one string per column`);
        return;
      }
      const [id, ...cells] = r as unknown[];
      if (cells.length !== columns.length) {
        e.push(`row ${q(id)}: has ${cells.length} cells; "c" names ${columns.length} columns`);
        return;
      }
      rows.push({ id, cells: Object.fromEntries(columns.map((c, j) => [String(c.id), cells[j]])) });
    });
  }
  const options: Rec = { hidden: [] };
  if (d.o !== undefined) {
    if (!isRec(d.o)) e.push('"o" must be an object');
    else {
      keys(d.o, ['s', 'h', 'x', 'open'], '"o"', e);
      if (d.o.s !== undefined) {
        if (Array.isArray(d.o.s) && d.o.s.length === 2) options.sort = { col: d.o.s[0], dir: d.o.s[1] };
        else e.push('"o"."s" must be [column id, "asc" or "desc"]');
      }
      if (d.o.h !== undefined) options.highlight = d.o.h;
      if (d.o.x !== undefined) options.hidden = d.o.x;
      if (d.o.open !== undefined) {
        if (Array.isArray(d.o.open) && d.o.open.length === 2) options.open = { row: d.o.open[0], steps: d.o.open[1] };
        else e.push('"o"."open" must be [row id, [step, ...]]');
      }
    }
  }
  return { view: 'table', id: d.id, title: d.t, columns, rows, options };
}

function graph(d: Rec, e: string[]): unknown {
  keys(d, ['v', 'id', 't', 'n', 'e', 'tr'], 'graph', e);
  const nodes = tuples(d.n, 'n', [4, 5], e).map(([id, title, one_line, short, svg]) =>
    svg === undefined ? { id, title, one_line, short } : { id, title, one_line, short, svg },
  );
  const edges = tuples(d.e, 'e', [3], e).map(([from, to, kind]) => ({ from, to, kind }));
  const tours = d.tr === undefined ? [] : tuples(d.tr, 'tr', [3], e).map(([id, title, stops]) => ({ id, title, stops }));
  return { view: 'graph', id: d.id, title: d.t, nodes, edges, tours };
}

function scene(d: Rec, e: string[]): unknown {
  keys(d, ['v', 'id', 'p', 'a', 'say', 'pt'], 'scene', e);
  const narration = tuples(d.say, 'say', [3], e).map(([id, time, text]) => ({ id, time, text }));
  const points = tuples(d.pt, 'pt', [4], e).map(([id, x, y, drag]) => ({ id, x, y, drag }));
  return { view: 'scene', id: d.id, preset: d.p, params: d.a ?? {}, narration, points };
}

/** Converts a compact document to the tree and checks it. */
export function fromCompact(doc: unknown): Result<View> {
  const e: string[] = [];
  let tree: unknown = null;
  if (!isRec(doc)) e.push('the document must be a JSON object');
  else if (doc.v === 'table') tree = table(doc, e);
  else if (doc.v === 'graph') tree = graph(doc, e);
  else if (doc.v === 'scene') tree = scene(doc, e);
  else e.push(`"v" must be "table", "graph" or "scene", got ${q(doc.v)}`);
  if (e.length > 0) return fail(e.join('\n'));
  const c = check(tree);
  return c.ok ? ok(c.view) : fail(c.errors.join('\n'));
}

export function parseJson(text: string): Result<unknown> {
  try {
    return ok(JSON.parse(text) as unknown);
  } catch (err) {
    return fail(`the reply is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Parses compact JSON text to a checked tree. */
export function parseCompact(text: string): Result<View> {
  const doc = parseJson(text);
  return doc.ok ? fromCompact(doc.value) : doc;
}
