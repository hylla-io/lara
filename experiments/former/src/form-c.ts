import { check } from './check.ts';
import { applyOp, type IdOp } from './ops.ts';
import { fail, ok, type Result } from './result.ts';
import { didYouMean } from './suggest.ts';
import { COLUMN_KINDS, cloneView, DRAGS, ID_PATTERN, type ParamValue, type View, type ViewKind } from './tree.ts';

/** Words that start a plain line, by view. */
const WORDS: Record<ViewKind, string[]> = { table: ['cols'], graph: ['edges', 'tour'], scene: ['params', 'say', 'point'] };
const HEADS = ['table', 'graph', 'scene'];
const SELECTORS: Record<ViewKind, string[]> = {
  table: ['table', 'col', 'row', 'cell', 'step'],
  graph: ['graph', 'node', 'edge', 'tour', 'cell'],
  scene: ['scene', 'param', 'say', 'point', 'cell'],
};
const NODE_FIELDS = ['title', 'one_line', 'short', 'svg'];
const ID = '[a-z][a-z0-9_-]*';
const NUMBER = /^-?\d+(\.\d+)?$/;

interface Prop {
  key: string | null;
  value: string;
  quoted: boolean;
}
/** What "~ <selector>" accepts: keys as key=value and bare flags. */
interface PropSpec {
  keys: string[];
  flags: Record<string, Record<string, unknown>>;
}
const PROPS: Record<string, PropSpec> = {
  table: { keys: ['title', 'sort', 'highlight'], flags: {} },
  col: { keys: ['title', 'kind'], flags: { hidden: { hidden: true }, shown: { hidden: false }, highlight: { highlight: true } } },
  row: { keys: [], flags: { open: { open: true }, closed: { open: false } } },
  graph: { keys: ['title'], flags: {} },
  node: { keys: ['title', 'one_line', 'short'], flags: {} },
  edge: { keys: ['kind'], flags: {} },
  tour: { keys: ['title', 'stops'], flags: {} },
  scene: { keys: ['preset'], flags: {} },
  param: { keys: ['value'], flags: {} },
  say: { keys: ['time'], flags: {} },
  point: { keys: ['x', 'y', 'drag'], flags: {} },
};

function props(rest: string): Result<Prop[]> {
  const out: Prop[] = [];
  let i = 0;
  while (i < rest.length) {
    if (/\s/.test(rest[i]!)) {
      i++;
      continue;
    }
    let word = '';
    let quoted = false;
    while (i < rest.length && !/\s/.test(rest[i]!)) {
      if (rest[i] === '"') {
        const end = rest.indexOf('"', i + 1);
        if (end < 0) return fail('a quote is not closed');
        word += rest.slice(i + 1, end);
        quoted = true;
        i = end + 1;
      } else word += rest[i++];
    }
    const eq = word.indexOf('=');
    out.push(eq > 0 ? { key: word.slice(0, eq), value: word.slice(eq + 1), quoted } : { key: null, value: word, quoted });
  }
  return ok(out);
}

function scalar(p: Prop): ParamValue {
  if (p.quoted) return p.value;
  if (p.value === 'true') return true;
  if (p.value === 'false') return false;
  return NUMBER.test(p.value) ? Number(p.value) : p.value;
}

function num(v: string, name: string): Result<number> {
  return NUMBER.test(v) ? ok(Number(v)) : fail(`${name} must be a number, got "${v}"`);
}

/** A cell separator: a | with a space (or the line's end) on each side. Any other | is text. */
const SEPARATOR = /(?:^|\s)\|(?=\s|$)/;

/** True when text holds a | that would read as a separator, so it cannot sit in a pipe row. */
export const breaksRow = (text: string): boolean => SEPARATOR.test(text);

function cells(rest: string, n: number, id: string): Result<string[]> {
  const parts = (' ' + rest).split(SEPARATOR).map((s) => s.trim());
  // A leading separator in rest means the first cell was empty; split leaves "" for it already.
  if (parts.length < n) return fail(`row "${id}" has ${parts.length} cells; it needs ${n}`);
  if (parts.length > n) {
    return fail(
      `row "${id}" has ${parts.length} cells; it needs ${n}. A | with a space on each side starts a new cell, so a | like that inside a cell shifts the row; write the row with that cell empty, then set it with ~ cell:${id}.FIELD TEXT`,
    );
  }
  return ok(parts);
}

function pipeAdd(view: View, id: string, rest: string): Result<IdOp[]> {
  if (view.view === 'table') {
    if (view.columns.length === 0) return fail('a row needs a cols line above it');
    const c = cells(rest, view.columns.length, id);
    if (!c.ok) return c;
    return ok([{ op: 'add', at: `row:${id}`, cells: Object.fromEntries(view.columns.map((col, i) => [col.id, c.value[i]])) }]);
  }
  if (view.view === 'graph') {
    const c = cells(rest, 3, id);
    if (!c.ok) return c;
    const [title, one_line, short] = c.value;
    return ok([{ op: 'add', at: `node:${id}`, title, one_line, short }]);
  }
  return fail('pipe rows belong in a table or a graph');
}

function colSpec(spec: string): Result<IdOp> {
  const m = new RegExp(String.raw`^(${ID})(?::(\S+))?\s+"([^"]*)"$`).exec(spec.trim());
  if (!m) return fail(`a column is written ID "TITLE" or ID:tex "TITLE", got "${spec.trim()}"`);
  const kind = m[2] ?? 'text';
  if (!COLUMN_KINDS.includes(kind as never)) return fail(`unknown word "${kind}"${didYouMean(kind, COLUMN_KINDS)}`);
  return ok({ op: 'add', at: `col:${m[1]}`, title: m[3], kind });
}

function tourRest(id: string, rest: string): Result<IdOp[]> {
  const m = /^"([^"]*)"\s*:\s*(.*)$/.exec(rest.trim());
  if (!m) return fail('a tour is written: tour ID "TITLE": a b c');
  return ok([{ op: 'add', at: `tour:${id}`, title: m[1], stops: m[2]!.split(/\s+/).filter(Boolean) }]);
}

function sayRest(id: string, rest: string): Result<IdOp[]> {
  const m = /^@(\S+)\s+(.*)$/.exec(rest.trim());
  if (!m) return fail('a sentence is written: say ID @SECONDS text');
  const at = num(m[1]!, 'the time after @');
  return at.ok ? ok([{ op: 'add', at: `say:${id}`, time: at.value, text: m[2]! }]) : at;
}

function pointRest(id: string, rest: string): Result<IdOp[]> {
  const m = /^(\S+),(\S+)(.*)$/.exec(rest.trim());
  if (!m) return fail('a point is written: point ID X,Y drag=free');
  const x = num(m[1]!, 'x');
  const y = num(m[2]!, 'y');
  if (!x.ok) return x;
  if (!y.ok) return y;
  const op: IdOp = { op: 'add', at: `point:${id}`, x: x.value, y: y.value };
  const ps = props(m[3]!);
  if (!ps.ok) return ps;
  for (const p of ps.value) {
    if (p.key !== 'drag') return fail(`unknown word "${p.key ?? p.value}"${didYouMean(p.key ?? p.value, ['drag'])}`);
    if (!DRAGS.includes(p.value as never)) return fail(`unknown word "${p.value}"${didYouMean(p.value, DRAGS)}`);
    op.drag = p.value;
  }
  return ok([op]);
}

function paramOps(rest: string): Result<IdOp[]> {
  const ps = props(rest);
  if (!ps.ok) return ps;
  const ops: IdOp[] = [];
  for (const p of ps.value) {
    if (p.key === null) return fail(`a param is written NAME=VALUE, got "${p.value}"`);
    ops.push({ op: 'add', at: `param:${p.key}`, value: scalar(p) });
  }
  return ok(ops);
}

function plain(view: View, text: string): Result<IdOp[]> {
  const pipe = new RegExp(String.raw`^(${ID})\s*\|(.*)$`).exec(text);
  if (pipe) return pipeAdd(view, pipe[1]!, pipe[2]!);
  const m = /^(\S+)\s*(.*)$/.exec(text)!;
  const word = m[1]!;
  const rest = m[2]!;
  const words = WORDS[view.view];
  if (!words.includes(word)) {
    const hint = didYouMean(word, [...words, '~', '+', '-']) || (/^[a-z]/.test(word) ? '; a row is written ID | cell | cell' : '');
    return fail(`unknown word "${word}"${hint}`);
  }
  if (word === 'cols') {
    const ops: IdOp[] = [];
    for (const spec of rest.split('|')) {
      const op = colSpec(spec);
      if (!op.ok) return op;
      ops.push(op.value);
    }
    return ok(ops);
  }
  if (word === 'edges') {
    const e = /^(\S+):\s*(.*)$/.exec(rest);
    if (!e) return fail('edges are written: edges KIND: a>b c>d');
    return ok(e[2]!.split(/\s+/).filter(Boolean).map((pair) => ({ op: 'add', at: `edge:${pair}`, kind: e[1]! })));
  }
  const t = /^(\S+)\s*(.*)$/.exec(rest);
  const id = t?.[1] ?? '';
  const after = t?.[2] ?? '';
  if (word === 'tour') return tourRest(id, after);
  if (word === 'say') return sayRest(id, after);
  if (word === 'point') return pointRest(id, after);
  return paramOps(rest);
}

function tildeProps(kind: string, at: string, rest: string): Result<IdOp[]> {
  const spec = PROPS[kind]!;
  const ps = props(rest);
  if (!ps.ok) return ps;
  if (ps.value.length === 0) return fail(`say what to set on ${at}`);
  const op: IdOp = { op: 'set', at };
  for (const p of ps.value) {
    if (p.key === null) {
      const flag = spec.flags[p.value];
      if (!flag) return fail(`unknown word "${p.value}"${didYouMean(p.value, [...Object.keys(spec.flags), ...spec.keys])}`);
      Object.assign(op, flag);
      continue;
    }
    if (!spec.keys.includes(p.key)) return fail(`unknown word "${p.key}"${didYouMean(p.key, [...spec.keys, ...Object.keys(spec.flags)])}`);
    if (p.key === 'sort') {
      if (p.value === 'none') op.sort = null;
      else {
        const s = /^([^:]+):(asc|desc)$/.exec(p.value);
        if (!s) return fail(`sort is written sort=COL:asc, sort=COL:desc or sort=none, got "${p.value}"`);
        op.sort = [s[1], s[2]];
      }
    } else if (p.key === 'highlight') op.highlight = p.value === 'none' ? null : p.value;
    else if (p.key === 'stops') op.stops = p.value.split(/\s+/).filter(Boolean);
    else if (p.key === 'value') op.value = scalar(p);
    else if (p.key === 'time' || p.key === 'x' || p.key === 'y') {
      const n = num(p.value, p.key);
      if (!n.ok) return n;
      op[p.key] = n.value;
    } else if (p.key === 'drag' && !DRAGS.includes(p.value as never)) {
      return fail(`unknown word "${p.value}"${didYouMean(p.value, DRAGS)}`);
    } else if (p.key === 'kind' && kind === 'col' && !COLUMN_KINDS.includes(p.value as never)) {
      return fail(`unknown word "${p.value}"${didYouMean(p.value, COLUMN_KINDS)}`);
    } else op[p.key] = p.value;
  }
  return ok([op]);
}

function cellSet(view: View, ref: string, raw: string): Result<IdOp[]> {
  const m = /^([^.]+)\.(.+)$/.exec(ref);
  if (!m) return fail(`a cell is named cell:ID.FIELD, got "cell:${ref}"`);
  const id = m[1]!;
  const field = m[2]!;
  if (view.view === 'table') {
    const cols = view.columns.map((c) => c.id);
    if (!cols.includes(field)) return fail(`no column "${field}"${didYouMean(field, cols)}`);
    return ok([{ op: 'set', at: `row:${id}`, cells: { [field]: raw } }]);
  }
  if (view.view === 'graph') {
    if (!NODE_FIELDS.includes(field)) return fail(`unknown word "${field}"${didYouMean(field, NODE_FIELDS)}`);
    return ok([{ op: 'set', at: `node:${id}`, [field]: raw }]);
  }
  if (field !== 'text') return fail(`unknown word "${field}"${didYouMean(field, ['text'])}`);
  return ok([{ op: 'set', at: `say:${id}`, text: raw }]);
}

function edit(view: View, sym: string, body: string): Result<IdOp[]> {
  const m = /^(\S+)\s?(.*)$/.exec(body);
  if (!m) return fail(`name a target after "${sym}"`);
  const selector = m[1]!;
  const rest = m[2]!;
  const s = /^([a-z]+)(?::(.+))?$/.exec(selector);
  const kind = s?.[1] ?? selector;
  const kinds = SELECTORS[view.view];
  if (!s || !kinds.includes(kind)) return fail(`unknown word "${kind}"${didYouMean(kind, kinds)}`);
  const ref = s[2] ?? '';
  const at = ref === '' ? kind : `${kind}:${ref}`;
  const whole = kind === view.view;
  if (!whole && ref === '' && !(kind === 'step' && sym === '+')) return fail(`${kind} needs an id, as in ${kind}:ID`);
  if (sym === '-') {
    if (rest.trim() !== '') return fail(`a "-" line names only its target; remove "${rest.trim()}"`);
    if (whole || kind === 'cell') return fail(`cannot remove ${at}; set it instead`);
    return ok([{ op: 'remove', at }]);
  }
  if (sym === '+') {
    if (kind === 'row' || kind === 'node') {
      if (!rest.trimStart().startsWith('|')) return fail(`write the new item's cells: + ${at} | cell | cell`);
      return pipeAdd(view, ref, rest.trimStart().slice(1));
    }
    if (kind === 'col') {
      const c = colSpec(`${ref} ${rest}`);
      return c.ok ? ok([c.value]) : c;
    }
    if (kind === 'tour') return tourRest(ref, rest);
    if (kind === 'say') return sayRest(ref, rest);
    if (kind === 'point') return pointRest(ref, rest);
    if (kind === 'step') return ok([{ op: 'add', at: 'step', text: rest.trim() }]);
    if (kind === 'edge' || kind === 'param') {
      const r = tildeProps(kind, at, rest);
      return r.ok ? ok(r.value.map((op) => ({ ...op, op: 'add' as const }))) : r;
    }
    return fail(`cannot add ${at}`);
  }
  if (kind === 'cell') return cellSet(view, ref, rest.trim());
  if (kind === 'step') return ok([{ op: 'set', at, text: rest.trim() }]);
  return tildeProps(kind, at, rest);
}

function line(view: View, text: string, editsOnly: boolean): Result<IdOp[]> {
  const sym = text[0] ?? '';
  if ((sym === '~' || sym === '+' || sym === '-') && text[1] === ' ') return edit(view, sym, text.slice(2).trimStart());
  if (editsOnly) return fail('an edit line starts with "~ ", "+ " or "- "');
  return plain(view, text);
}

function header(text: string): Result<View> {
  const m = /^(\S+)\s*(.*)$/.exec(text)!;
  const word = m[1]!;
  if (!HEADS.includes(word)) return fail(`unknown word "${word}"${didYouMean(word, HEADS)}; the first line names the view: table, graph or scene`);
  if (word === 'scene') {
    const s = new RegExp(String.raw`^(${ID})\s+(${ID})$`).exec(m[2]!);
    if (!s) return fail('the header is: scene ID PRESET');
    return ok({ view: 'scene', id: s[1]!, preset: s[2]!, params: {}, narration: [], points: [] });
  }
  const t = new RegExp(String.raw`^(${ID})\s+"([^"]*)"$`).exec(m[2]!);
  if (!t) return fail(`the header is: ${word} ID "TITLE"`);
  return ok(
    word === 'table'
      ? { view: 'table', id: t[1]!, title: t[2]!, columns: [], rows: [], options: { hidden: [] } }
      : { view: 'graph', id: t[1]!, title: t[2]!, nodes: [], edges: [], tours: [] },
  );
}

function run(start: View | null, src: string, editsOnly: boolean): Result<View> {
  let view = start;
  const errors: string[] = [];
  let stopped = false;
  src.split('\n').forEach((rawLine, i) => {
    const text = rawLine.replace(/\r$/, '').trim();
    if (stopped || text === '' || text.startsWith('#')) return;
    const n = i + 1;
    if (!view) {
      const h = header(text);
      if (h.ok) view = h.value;
      else {
        errors.push(`line ${n}: ${h.error}`);
        stopped = true;
      }
      return;
    }
    const ops = line(view, text, editsOnly);
    if (!ops.ok) {
      errors.push(`line ${n}: ${ops.error}`);
      return;
    }
    for (const op of ops.value) {
      const err = applyOp(view, op);
      if (err) {
        errors.push(`line ${n}: ${err}`);
        return;
      }
    }
  });
  if (!view && !stopped) errors.push('the document is empty; start with a header such as: table ID "TITLE"');
  if (errors.length > 0 || !view) return fail(errors.slice(0, 8).join('\n'));
  const c = check(view);
  return c.ok ? ok(c.view) : fail(c.errors.join('\n'));
}

/** Compiles a line-form document to a checked tree; errors name the source line. */
export function compileLines(src: string): Result<View> {
  return run(null, src, false);
}

/** Applies "~", "+" and "-" lines to a copy of a view. */
export function applyLineEdits(view: View, src: string): Result<View> {
  return run(cloneView(view), src, true);
}

const quoteValue = (v: ParamValue): string => (typeof v === 'string' ? `"${v}"` : String(v));

/** Writes a view in line form; compileLines(writeLines(v)) gives v back. */
export function writeLines(v: View): string {
  const out: string[] = [];
  if (v.view === 'table') {
    out.push(`table ${v.id} "${v.title}"`);
    out.push('cols ' + v.columns.map((c) => `${c.id}${c.kind === 'tex' ? ':tex' : ''} "${c.title}"`).join(' | '));
    const late: string[] = [];
    for (const r of v.rows) {
      const row = v.columns.map((c) => r.cells[c.id] ?? '');
      v.columns.forEach((c, i) => {
        if (breaksRow(row[i]!)) late.push(`~ cell:${r.id}.${c.id} ${row[i]}`);
      });
      out.push([r.id, ...row.map((x) => (breaksRow(x) ? '' : x))].join(' | '));
    }
    out.push(...late);
    if (v.options.sort) out.push(`~ table sort=${v.options.sort.col}:${v.options.sort.dir}`);
    if (v.options.highlight !== undefined) out.push(`~ col:${v.options.highlight} highlight`);
    for (const h of v.options.hidden) out.push(`~ col:${h} hidden`);
    if (v.options.open) {
      out.push(`~ row:${v.options.open.row} open`);
      for (const s of v.options.open.steps) out.push(`+ step ${s}`);
    }
  } else if (v.view === 'graph') {
    out.push(`graph ${v.id} "${v.title}"`);
    const late: string[] = [];
    for (const n of v.nodes) {
      const fields = [['title', n.title], ['one_line', n.one_line], ['short', n.short]] as const;
      for (const [k, x] of fields) if (breaksRow(x)) late.push(`~ cell:${n.id}.${k} ${x}`);
      out.push([n.id, ...fields.map(([, x]) => (breaksRow(x) ? '' : x))].join(' | '));
    }
    out.push(...late);
    const kinds = [...new Set(v.edges.map((e) => e.kind))];
    for (const k of kinds) {
      out.push(`edges ${k}: ${v.edges.filter((e) => e.kind === k).map((e) => `${e.from}>${e.to}`).join(' ')}`);
    }
    for (const t of v.tours) out.push(`tour ${t.id} "${t.title}": ${t.stops.join(' ')}`);
    for (const n of v.nodes) if (n.svg !== undefined) out.push(`~ cell:${n.id}.svg ${n.svg}`);
  } else {
    out.push(`scene ${v.id} ${v.preset}`);
    const params = Object.entries(v.params);
    if (params.length > 0) out.push('params ' + params.map(([k, x]) => `${k}=${quoteValue(x)}`).join(' '));
    for (const s of v.narration) out.push(`say ${s.id} @${s.time} ${s.text}`);
    for (const p of v.points) out.push(`point ${p.id} ${p.x},${p.y} drag=${p.drag}`);
  }
  return out.join('\n') + '\n';
}
