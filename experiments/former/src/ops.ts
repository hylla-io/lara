import { check, isRec } from './check.ts';
import { fail, ok, type Result } from './result.ts';
import { didYouMean } from './suggest.ts';
import {
  cloneView,
  ID_PATTERN,
  type ColumnKind,
  type Drag,
  type GraphView,
  type ParamValue,
  type SceneView,
  type SortDir,
  type TableView,
  type View,
} from './tree.ts';

export type OpKind = 'set' | 'add' | 'remove';
/** An edit that names its target by id, e.g. { op: "set", at: "row:dc", open: true }. */
export interface IdOp {
  op: OpKind;
  at: string;
  [field: string]: unknown;
}

type Fields = Record<string, unknown>;
interface Handler<V> {
  fields: readonly string[];
  run(view: V, ref: string, f: Fields): string | null;
}
type Targets<V> = Record<string, Partial<Record<OpKind, Handler<V>>>>;

const OPS: readonly OpKind[] = ['set', 'add', 'remove'];
const q = (v: unknown): string => JSON.stringify(v) ?? String(v);

function find<T extends { id: string }>(list: T[], id: string, what: string): number | string {
  const i = list.findIndex((x) => x.id === id);
  return i >= 0 ? i : `no ${what} ${q(id)}${didYouMean(id, list.map((x) => x.id))}`;
}

function fresh(list: { id: string }[], id: string, what: string): string | null {
  if (!ID_PATTERN.test(id)) return `${q(id)} is not an id: use lower-case letters, digits, _ or -`;
  return list.some((x) => x.id === id) ? `${what} ${q(id)} already exists` : null;
}

function bool(v: unknown, name: string): string | null {
  return typeof v === 'boolean' ? null : `${name} must be true or false`;
}

function openSteps(t: TableView): string[] | string {
  return t.options.open ? t.options.open.steps : 'no row is open; open one first';
}

function stepIndex(t: TableView, ref: string): number | string {
  const steps = openSteps(t);
  if (typeof steps === 'string') return steps;
  const n = Number(ref);
  return Number.isInteger(n) && n >= 1 && n <= steps.length ? n - 1 : `no step ${q(ref)}; the open row has ${steps.length}`;
}

const tableTargets: Targets<TableView> = {
  table: {
    set: {
      fields: ['title', 'sort', 'highlight'],
      run(t, _ref, f) {
        if ('title' in f) t.title = f.title as string;
        if ('sort' in f) {
          if (f.sort === null) delete t.options.sort;
          else if (Array.isArray(f.sort) && f.sort.length === 2) t.options.sort = { col: f.sort[0] as string, dir: f.sort[1] as SortDir };
          else return 'sort must be [column id, "asc" or "desc"] or null';
        }
        if ('highlight' in f) {
          if (f.highlight === null) delete t.options.highlight;
          else t.options.highlight = f.highlight as string;
        }
        return null;
      },
    },
  },
  col: {
    set: {
      fields: ['title', 'kind', 'hidden', 'highlight'],
      run(t, ref, f) {
        const i = find(t.columns, ref, 'column');
        if (typeof i === 'string') return i;
        const c = t.columns[i]!;
        if ('title' in f) c.title = f.title as string;
        if ('kind' in f) c.kind = f.kind as ColumnKind;
        if ('hidden' in f) {
          const e = bool(f.hidden, 'hidden');
          if (e) return e;
          t.options.hidden = t.options.hidden.filter((h) => h !== ref);
          if (f.hidden) t.options.hidden.push(ref);
        }
        if ('highlight' in f) {
          const e = bool(f.highlight, 'highlight');
          if (e) return e;
          if (f.highlight) t.options.highlight = ref;
          else if (t.options.highlight === ref) delete t.options.highlight;
        }
        return null;
      },
    },
    add: {
      fields: ['title', 'kind'],
      run(t, ref, f) {
        const e = fresh(t.columns, ref, 'column');
        if (e) return e;
        t.columns.push({ id: ref, title: f.title as string, kind: (f.kind ?? 'text') as ColumnKind });
        for (const r of t.rows) r.cells[ref] = '';
        return null;
      },
    },
    remove: {
      fields: [],
      run(t, ref) {
        const i = find(t.columns, ref, 'column');
        if (typeof i === 'string') return i;
        t.columns.splice(i, 1);
        for (const r of t.rows) delete r.cells[ref];
        t.options.hidden = t.options.hidden.filter((h) => h !== ref);
        if (t.options.highlight === ref) delete t.options.highlight;
        if (t.options.sort?.col === ref) delete t.options.sort;
        return null;
      },
    },
  },
  row: {
    set: {
      fields: ['cells', 'open', 'steps'],
      run(t, ref, f) {
        const i = find(t.rows, ref, 'row');
        if (typeof i === 'string') return i;
        const r = t.rows[i]!;
        if ('cells' in f) {
          if (!isRec(f.cells)) return 'cells must be an object of column id to text';
          Object.assign(r.cells, f.cells);
        }
        if ('open' in f) {
          const e = bool(f.open, 'open');
          if (e) return e;
          const open = t.options.open;
          if (f.open) t.options.open = { row: ref, steps: open?.row === ref ? open.steps : [] };
          else if (open?.row === ref) delete t.options.open;
        }
        if ('steps' in f) {
          const open = t.options.open;
          if (!open || open.row !== ref) return `row ${q(ref)} is not open; set "open": true as well`;
          open.steps = f.steps as string[];
        }
        return null;
      },
    },
    add: {
      fields: ['cells'],
      run(t, ref, f) {
        const e = fresh(t.rows, ref, 'row');
        if (e) return e;
        if (!isRec(f.cells)) return 'cells must be an object of column id to text, one per column';
        t.rows.push({ id: ref, cells: { ...f.cells } as Record<string, string> });
        return null;
      },
    },
    remove: {
      fields: [],
      run(t, ref) {
        const i = find(t.rows, ref, 'row');
        if (typeof i === 'string') return i;
        t.rows.splice(i, 1);
        if (t.options.open?.row === ref) delete t.options.open;
        return null;
      },
    },
  },
  step: {
    set: {
      fields: ['text'],
      run(t, ref, f) {
        const i = stepIndex(t, ref);
        if (typeof i === 'string') return i;
        (openSteps(t) as string[])[i] = f.text as string;
        return null;
      },
    },
    add: {
      fields: ['text'],
      run(t, ref, f) {
        if (ref !== '') return 'add a step with at "step"; it goes at the end';
        const steps = openSteps(t);
        if (typeof steps === 'string') return steps;
        steps.push(f.text as string);
        return null;
      },
    },
    remove: {
      fields: [],
      run(t, ref) {
        const i = stepIndex(t, ref);
        if (typeof i === 'string') return i;
        (openSteps(t) as string[]).splice(i, 1);
        return null;
      },
    },
  },
};

function edgeRef(g: GraphView, ref: string): { from: string; to: string; i: number } | string {
  const m = /^([^>\s]+)>([^>\s]+)$/.exec(ref);
  if (!m) return `an edge is named FROM>TO, got ${q(ref)}`;
  const from = m[1]!;
  const to = m[2]!;
  return { from, to, i: g.edges.findIndex((e) => e.from === from && e.to === to) };
}

const NODE_FIELDS = ['title', 'one_line', 'short', 'svg'] as const;

const graphTargets: Targets<GraphView> = {
  graph: {
    set: {
      fields: ['title'],
      run(g, _ref, f) {
        g.title = f.title as string;
        return null;
      },
    },
  },
  node: {
    set: {
      fields: NODE_FIELDS,
      run(g, ref, f) {
        const i = find(g.nodes, ref, 'node');
        if (typeof i === 'string') return i;
        const n = g.nodes[i]!;
        for (const k of NODE_FIELDS) {
          if (!(k in f)) continue;
          if (k === 'svg' && f.svg === null) delete n.svg;
          else n[k] = f[k] as string;
        }
        return null;
      },
    },
    add: {
      fields: NODE_FIELDS,
      run(g, ref, f) {
        const e = fresh(g.nodes, ref, 'node');
        if (e) return e;
        const n = { id: ref, title: f.title as string, one_line: f.one_line as string, short: f.short as string };
        g.nodes.push(f.svg === undefined || f.svg === null ? n : { ...n, svg: f.svg as string });
        return null;
      },
    },
    remove: {
      fields: [],
      run(g, ref) {
        const i = find(g.nodes, ref, 'node');
        if (typeof i === 'string') return i;
        g.nodes.splice(i, 1);
        g.edges = g.edges.filter((e) => e.from !== ref && e.to !== ref);
        for (const t of g.tours) t.stops = t.stops.filter((s) => s !== ref);
        return null;
      },
    },
  },
  edge: {
    set: {
      fields: ['kind'],
      run(g, ref, f) {
        const r = edgeRef(g, ref);
        if (typeof r === 'string') return r;
        if (r.i < 0) return `no edge ${ref}`;
        g.edges[r.i]!.kind = f.kind as string;
        return null;
      },
    },
    add: {
      fields: ['kind'],
      run(g, ref, f) {
        const r = edgeRef(g, ref);
        if (typeof r === 'string') return r;
        if (r.i >= 0) return `edge ${ref} already exists`;
        g.edges.push({ from: r.from, to: r.to, kind: f.kind as string });
        return null;
      },
    },
    remove: {
      fields: [],
      run(g, ref) {
        const r = edgeRef(g, ref);
        if (typeof r === 'string') return r;
        if (r.i < 0) return `no edge ${ref}`;
        g.edges.splice(r.i, 1);
        return null;
      },
    },
  },
  tour: {
    set: {
      fields: ['title', 'stops'],
      run(g, ref, f) {
        const i = find(g.tours, ref, 'tour');
        if (typeof i === 'string') return i;
        const t = g.tours[i]!;
        if ('title' in f) t.title = f.title as string;
        if ('stops' in f) t.stops = f.stops as string[];
        return null;
      },
    },
    add: {
      fields: ['title', 'stops'],
      run(g, ref, f) {
        const e = fresh(g.tours, ref, 'tour');
        if (e) return e;
        g.tours.push({ id: ref, title: f.title as string, stops: f.stops as string[] });
        return null;
      },
    },
    remove: {
      fields: [],
      run(g, ref) {
        const i = find(g.tours, ref, 'tour');
        if (typeof i === 'string') return i;
        g.tours.splice(i, 1);
        return null;
      },
    },
  },
};

function timeOrder(s: SceneView): void {
  if (s.narration.every((n) => typeof n.time === 'number')) s.narration.sort((a, b) => a.time - b.time);
}

const sceneTargets: Targets<SceneView> = {
  scene: {
    set: {
      fields: ['preset'],
      run(s, _ref, f) {
        s.preset = f.preset as string;
        return null;
      },
    },
  },
  param: {
    set: {
      fields: ['value'],
      run(s, ref, f) {
        if (!(ref in s.params)) return `no param ${q(ref)}${didYouMean(ref, Object.keys(s.params))}`;
        s.params[ref] = f.value as ParamValue;
        return null;
      },
    },
    add: {
      fields: ['value'],
      run(s, ref, f) {
        if (!ID_PATTERN.test(ref)) return `${q(ref)} is not a param name`;
        if (ref in s.params) return `param ${q(ref)} already exists`;
        s.params[ref] = f.value as ParamValue;
        return null;
      },
    },
    remove: {
      fields: [],
      run(s, ref) {
        if (!(ref in s.params)) return `no param ${q(ref)}${didYouMean(ref, Object.keys(s.params))}`;
        delete s.params[ref];
        return null;
      },
    },
  },
  say: {
    set: {
      fields: ['time', 'text'],
      run(s, ref, f) {
        const i = find(s.narration, ref, 'sentence');
        if (typeof i === 'string') return i;
        const n = s.narration[i]!;
        if ('time' in f) n.time = f.time as number;
        if ('text' in f) n.text = f.text as string;
        timeOrder(s);
        return null;
      },
    },
    add: {
      fields: ['time', 'text'],
      run(s, ref, f) {
        const e = fresh(s.narration, ref, 'sentence');
        if (e) return e;
        s.narration.push({ id: ref, time: f.time as number, text: f.text as string });
        timeOrder(s);
        return null;
      },
    },
    remove: {
      fields: [],
      run(s, ref) {
        const i = find(s.narration, ref, 'sentence');
        if (typeof i === 'string') return i;
        s.narration.splice(i, 1);
        return null;
      },
    },
  },
  point: {
    set: {
      fields: ['x', 'y', 'drag'],
      run(s, ref, f) {
        const i = find(s.points, ref, 'point');
        if (typeof i === 'string') return i;
        const p = s.points[i]!;
        if ('x' in f) p.x = f.x as number;
        if ('y' in f) p.y = f.y as number;
        if ('drag' in f) p.drag = f.drag as Drag;
        return null;
      },
    },
    add: {
      fields: ['x', 'y', 'drag'],
      run(s, ref, f) {
        const e = fresh(s.points, ref, 'point');
        if (e) return e;
        s.points.push({ id: ref, x: f.x as number, y: f.y as number, drag: (f.drag ?? 'free') as Drag });
        return null;
      },
    },
    remove: {
      fields: [],
      run(s, ref) {
        const i = find(s.points, ref, 'point');
        if (typeof i === 'string') return i;
        s.points.splice(i, 1);
        return null;
      },
    },
  },
};

/** The target kinds each view accepts, for primers and did-you-mean. */
export const TARGET_KINDS: Record<View['view'], string[]> = {
  table: Object.keys(tableTargets),
  graph: Object.keys(graphTargets),
  scene: Object.keys(sceneTargets),
};

function dispatch<V extends View>(targets: Targets<V>, view: V, op: Record<string, unknown>): string | null {
  const kind = op.op;
  const at = op.at;
  if (kind !== 'set' && kind !== 'add' && kind !== 'remove') {
    return `"op" must be "set", "add" or "remove", got ${q(kind)}${typeof kind === 'string' ? didYouMean(kind, OPS) : ''}`;
  }
  if (typeof at !== 'string') return '"at" must name a target, such as "row:pyth"';
  const m = /^([a-z]+)(?::(.*))?$/.exec(at);
  const tk = m?.[1] ?? at;
  const t = targets[tk];
  if (!m || !t) return `target ${q(at)} is unknown in a ${view.view}${didYouMean(tk, Object.keys(targets))}`;
  const h = t[kind];
  if (!h) return `cannot ${kind} ${q(tk)}; it takes ${Object.keys(t).join(', ')}`;
  const ref = m[2] ?? '';
  if (ref === '' && !(tk === view.view || (tk === 'step' && kind === 'add'))) return `${q(at)} needs an id, as in "${tk}:ID"`;
  const f: Fields = {};
  for (const [k, v] of Object.entries(op)) {
    if (k === 'op' || k === 'at') continue;
    if (!h.fields.includes(k)) return `${kind} ${at}: unknown field ${q(k)}${didYouMean(k, h.fields)}`;
    f[k] = v;
  }
  const err = h.run(view, ref, f);
  return err ? `${kind} ${at}: ${err}` : null;
}

/** Applies one op in place; returns a message, or null when it applied. */
export function applyOp(view: View, op: unknown): string | null {
  if (!isRec(op)) return 'an operation must be an object';
  if (view.view === 'table') return dispatch(tableTargets, view, op);
  if (view.view === 'graph') return dispatch(graphTargets, view, op);
  return dispatch(sceneTargets, view, op);
}

/** Applies a list of by-id ops to a copy of the view, then checks the result. */
export function applyIdOps(view: View, ops: unknown): Result<View> {
  if (!Array.isArray(ops)) return fail('the edit must be a JSON array of operations');
  const work = cloneView(view);
  for (let i = 0; i < ops.length; i++) {
    const err = applyOp(work, ops[i]);
    if (err) return fail(`op ${i + 1}: ${err}`);
  }
  const c = check(work);
  return c.ok ? ok(c.view) : fail(c.errors.join('\n'));
}
