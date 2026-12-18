import { didYouMean } from './suggest.ts';
import { COLUMN_KINDS, DRAGS, ID_PATTERN, type View } from './tree.ts';

type Rec = Record<string, unknown>;
export type CheckResult = { ok: true; view: View } | { ok: false; errors: string[] };

export const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const q = (v: unknown): string => (v === undefined ? 'nothing' : (JSON.stringify(v) ?? String(v)));

/** Checks any value against the stored tree; each message names the id and the fault. */
export function check(input: unknown): CheckResult {
  const e: string[] = [];
  if (!isRec(input)) return { ok: false, errors: ['the view must be an object'] };
  if (input.view === 'table') checkTable(input, e);
  else if (input.view === 'graph') checkGraph(input, e);
  else if (input.view === 'scene') checkScene(input, e);
  else e.push(`view kind ${q(input.view)} is unknown; use "table", "graph" or "scene"`);
  return e.length > 0 ? { ok: false, errors: e } : { ok: true, view: input as unknown as View };
}

function fields(o: Rec, allowed: readonly string[], where: string, e: string[]): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) e.push(`${where}: unknown field ${q(k)}${didYouMean(k, allowed)}`);
  }
}

function text(o: Rec, k: string, where: string, e: string[], mayBeEmpty = false): void {
  const v = o[k];
  if (typeof v !== 'string') e.push(`${where}: ${k} must be text, got ${q(v)}`);
  else if (!mayBeEmpty && v.trim() === '') e.push(`${where}: ${k} is empty`);
}

function records(o: Rec, k: string, where: string, e: string[]): Rec[] {
  const v = o[k];
  if (!Array.isArray(v)) {
    e.push(`${where}: ${k} must be a list`);
    return [];
  }
  return v.filter((item, i) => {
    if (isRec(item)) return true;
    e.push(`${where}: ${k} item ${i + 1} must be an object`);
    return false;
  });
}

function idOf(o: Rec, what: string, i: number, seen: Set<string>, e: string[]): string | null {
  const id = o.id;
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    e.push(`${what} ${i + 1}: id ${q(id)} must be lower-case letters, digits, _ or -, starting with a letter`);
    return null;
  }
  if (seen.has(id)) {
    e.push(`${what} "${id}": the id is used twice`);
    return null;
  }
  seen.add(id);
  return id;
}

function ref(id: unknown, known: Set<string>, where: string, what: string, e: string[]): void {
  if (typeof id === 'string' && known.has(id)) return;
  const hint = typeof id === 'string' ? didYouMean(id, [...known]) : '';
  e.push(`${where}: no ${what} ${q(id)}${hint}`);
}

function head(o: Rec, kind: string, e: string[]): string {
  const where = `${kind} ${q(o.id)}`;
  if (typeof o.id !== 'string' || !ID_PATTERN.test(o.id)) e.push(`${kind}: id ${q(o.id)} must be lower-case letters, digits, _ or -`);
  return where;
}

function checkTable(o: Rec, e: string[]): void {
  const where = head(o, 'table', e);
  fields(o, ['view', 'id', 'title', 'columns', 'rows', 'options'], where, e);
  text(o, 'title', where, e);
  const cols = new Set<string>();
  records(o, 'columns', where, e).forEach((c, i) => {
    const id = idOf(c, 'column', i, cols, e);
    const at = `column ${q(id ?? c.id)}`;
    fields(c, ['id', 'title', 'kind'], at, e);
    text(c, 'title', at, e);
    if (!COLUMN_KINDS.includes(c.kind as never)) {
      e.push(`${at}: kind must be "text" or "tex", got ${q(c.kind)}${typeof c.kind === 'string' ? didYouMean(c.kind, COLUMN_KINDS) : ''}`);
    }
  });
  if (cols.size === 0) e.push(`${where}: needs at least one column`);
  const rows = new Set<string>();
  records(o, 'rows', where, e).forEach((r, i) => {
    const id = idOf(r, 'row', i, rows, e);
    const at = `row ${q(id ?? r.id)}`;
    fields(r, ['id', 'cells'], at, e);
    if (!isRec(r.cells)) {
      e.push(`${at}: cells must be an object of column id to text`);
      return;
    }
    const cells = r.cells;
    for (const col of cols) {
      if (!(col in cells)) e.push(`${at}: no cell for column "${col}"`);
      else if (typeof cells[col] !== 'string') e.push(`${at}: cell "${col}" must be text, got ${q(cells[col])}`);
    }
    for (const k of Object.keys(cells)) {
      if (!cols.has(k)) e.push(`${at}: cell "${k}" names no column${didYouMean(k, [...cols])}`);
    }
  });
  if (!isRec(o.options)) {
    e.push(`${where}: options must be an object`);
    return;
  }
  const opt = o.options;
  fields(opt, ['sort', 'highlight', 'hidden', 'open'], `${where} options`, e);
  if (opt.sort !== undefined) {
    if (!isRec(opt.sort)) e.push(`${where}: sort must be { col, dir }`);
    else {
      ref(opt.sort.col, cols, `${where} sort`, 'column', e);
      if (opt.sort.dir !== 'asc' && opt.sort.dir !== 'desc') e.push(`${where} sort: dir must be "asc" or "desc", got ${q(opt.sort.dir)}`);
    }
  }
  if (opt.highlight !== undefined) ref(opt.highlight, cols, `${where} highlight`, 'column', e);
  if (!Array.isArray(opt.hidden)) e.push(`${where}: hidden must be a list of column ids`);
  else {
    opt.hidden.forEach((h) => ref(h, cols, `${where} hidden`, 'column', e));
    if (new Set(opt.hidden).size !== opt.hidden.length) e.push(`${where} hidden: a column is named twice`);
  }
  if (opt.open !== undefined) {
    if (!isRec(opt.open)) e.push(`${where}: open must be { row, steps }`);
    else {
      ref(opt.open.row, rows, `${where} open`, 'row', e);
      const steps = opt.open.steps;
      if (!Array.isArray(steps) || steps.some((s) => typeof s !== 'string')) e.push(`${where} open: steps must be a list of text`);
    }
  }
}

function checkGraph(o: Rec, e: string[]): void {
  const where = head(o, 'graph', e);
  fields(o, ['view', 'id', 'title', 'nodes', 'edges', 'tours'], where, e);
  text(o, 'title', where, e);
  const nodes = new Set<string>();
  records(o, 'nodes', where, e).forEach((n, i) => {
    const id = idOf(n, 'node', i, nodes, e);
    const at = `node ${q(id ?? n.id)}`;
    fields(n, ['id', 'title', 'one_line', 'short', 'svg'], at, e);
    text(n, 'title', at, e);
    text(n, 'one_line', at, e);
    text(n, 'short', at, e);
    if (n.svg !== undefined) {
      if (typeof n.svg !== 'string' || !/^<svg[\s>]/.test(n.svg) || !n.svg.endsWith('</svg>')) {
        e.push(`${at}: svg must be text that starts with <svg and ends with </svg>`);
      }
    }
  });
  const seen = new Set<string>();
  records(o, 'edges', where, e).forEach((x) => {
    const at = `edge ${String(x.from)}>${String(x.to)}`;
    fields(x, ['from', 'to', 'kind'], at, e);
    ref(x.from, nodes, at, 'node', e);
    ref(x.to, nodes, at, 'node', e);
    if (typeof x.kind !== 'string' || !ID_PATTERN.test(x.kind)) e.push(`${at}: kind ${q(x.kind)} must be a lower-case word`);
    if (x.from === x.to) e.push(`${at}: an edge cannot point at its own node`);
    if (seen.has(at)) e.push(`${at}: the edge is given twice`);
    seen.add(at);
  });
  const tours = new Set<string>();
  records(o, 'tours', where, e).forEach((t, i) => {
    const id = idOf(t, 'tour', i, tours, e);
    const at = `tour ${q(id ?? t.id)}`;
    fields(t, ['id', 'title', 'stops'], at, e);
    text(t, 'title', at, e);
    if (!Array.isArray(t.stops) || t.stops.length === 0) e.push(`${at}: stops must be a list of node ids`);
    else {
      t.stops.forEach((s) => ref(s, nodes, at, 'node', e));
      if (new Set(t.stops).size !== t.stops.length) e.push(`${at}: a node is a stop twice`);
    }
  });
}

function checkScene(o: Rec, e: string[]): void {
  const where = head(o, 'scene', e);
  fields(o, ['view', 'id', 'preset', 'params', 'narration', 'points'], where, e);
  if (typeof o.preset !== 'string' || !ID_PATTERN.test(o.preset)) e.push(`${where}: preset ${q(o.preset)} must be a lower-case name`);
  if (!isRec(o.params)) e.push(`${where}: params must be an object`);
  else {
    for (const [k, v] of Object.entries(o.params)) {
      if (!ID_PATTERN.test(k)) e.push(`${where}: param name ${q(k)} must be a lower-case name`);
      const okValue = typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
      if (!okValue) e.push(`param "${k}": value must be a number, text or true/false, got ${q(v)}`);
    }
  }
  const says = new Set<string>();
  let last = Number.NEGATIVE_INFINITY;
  records(o, 'narration', where, e).forEach((s, i) => {
    const id = idOf(s, 'sentence', i, says, e);
    const at = `sentence ${q(id ?? s.id)}`;
    fields(s, ['id', 'time', 'text'], at, e);
    text(s, 'text', at, e);
    if (typeof s.time !== 'number' || !Number.isFinite(s.time) || s.time < 0) e.push(`${at}: time must be seconds, 0 or more, got ${q(s.time)}`);
    else {
      if (s.time <= last) e.push(`${at}: time ${s.time} is not after the sentence before it (${last}); sentences go in time order`);
      last = s.time;
    }
  });
  const points = new Set<string>();
  records(o, 'points', where, e).forEach((p, i) => {
    const id = idOf(p, 'point', i, points, e);
    const at = `point ${q(id ?? p.id)}`;
    fields(p, ['id', 'x', 'y', 'drag'], at, e);
    for (const k of ['x', 'y']) {
      const v = p[k];
      if (typeof v !== 'number' || !Number.isFinite(v)) e.push(`${at}: ${k} must be a number, got ${q(v)}`);
    }
    if (!DRAGS.includes(p.drag as never)) {
      e.push(`${at}: drag must be one of ${DRAGS.join(', ')}, got ${q(p.drag)}${typeof p.drag === 'string' ? didYouMean(p.drag, DRAGS) : ''}`);
    }
  });
}
