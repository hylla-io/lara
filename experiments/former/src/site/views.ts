import type { GraphView, SceneView, TableView, View } from '../tree.ts';
import { h, visible, type El, type Node } from './html.ts';

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ',
};
const SYMBOLS: Record<string, string> = { cdot: '·', times: '×', pm: '±', le: '≤', ge: '≥', ne: '≠', infty: '∞', to: '→', circ: '∘' };
const FUNCS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'log', 'ln', 'exp', 'lim'];
const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', n: 'ⁿ', '-': '⁻', '+': '⁺' };
const THIN = '\u{2009}';
const SUP_CHARS: Record<string, true> = Object.fromEntries(Object.values(SUP).map((c) => [c, true]));

const atom = (s: string): boolean => /^[\p{L}\p{N}]+$/u.test(s);
const wrap = (s: string): string => (atom(s) ? s : `(${s})`);
const sup = (s: string): string => ([...s].every((c) => c in SUP) ? [...s].map((c) => SUP[c]!).join('') : `^${wrap(s)}`);

/** LaTeX made readable as plain text: no math library, only common commands turned into Unicode. Unknown commands lose their backslash. */
export function readableTex(src: string): string {
  let t = src.replace(/\\([A-Za-z]+)(?![A-Za-z])/g, (m, w: string) => GREEK[w] ?? SYMBOLS[w] ?? m);
  for (let i = 0; i < 20; i++) {
    const next = t
      .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_m, a: string, b: string) => `${wrap(a.trim())}/${wrap(b.trim())}`)
      .replace(/\\sqrt\{([^{}]*)\}/g, (_m, a: string) => `√${wrap(a.trim())}`)
      .replace(/\^\{([^{}]*)\}/g, (_m, a: string) => sup(a));
    if (next === t) break;
    t = next;
  }
  t = t
    .replace(/\\(left|right)\s*([|()[\]]|\\\{|\\\})/g, (_m, _s, d: string) => d.replace('\\', ''))
    .replace(/\\[,;:!]/g, THIN)
    .replace(/\^([0-9a-z+-])/g, (_m, a: string) => sup(a));
  return t
    .replace(/\\([A-Za-z]+)\s*/g, (m: string, w: string, at: number, all: string) => {
      const before = at > 0 && /[\p{L}\p{N})]/u.test(all[at - 1]!) ? ' ' : '';
      const nextChar = all[at + m.length] ?? '';
      const after = nextChar !== '' && !(nextChar in SUP_CHARS) && nextChar !== '(' && !/\s/.test(nextChar) ? ' ' : m.length > w.length + 1 ? ' ' : '';
      return before + w + after;
    })
    .replace(/[{}]/g, '')
    .replace(/ +/g, ' ')
    .trim();
}

/** A formula: the readable text in a math font, with the exact source under it; control characters are shown, never hidden. */
export function tex(src: string): El {
  return h('span', { class: 'tex' }, h('span', { class: 'math' }, visible(readableTex(src))), h('code', { class: 'tex-src', 'aria-label': 'LaTeX source' }, visible(src)));
}

export function renderTable(v: TableView): El {
  const o = v.options;
  const cols = v.columns.filter((c) => !o.hidden.includes(c.id));
  const rows = [...v.rows];
  if (o.sort) {
    const { col, dir } = o.sort;
    rows.sort((a, b) => (a.cells[col] ?? '').localeCompare(b.cells[col] ?? '') * (dir === 'asc' ? 1 : -1));
  }
  const cell = (kind: string, text: string): Node | Node[] => (kind === 'tex' ? tex(text) : visible(text));
  const notes: string[] = [];
  const title = (id: string): string => v.columns.find((c) => c.id === id)?.title ?? id;
  if (o.sort) notes.push(`sorted by ${title(o.sort.col)}, ${o.sort.dir === 'asc' ? 'A to Z' : 'Z to A'}`);
  if (o.highlight) notes.push(`column ${title(o.highlight)} highlighted`);
  if (o.hidden.length > 0) notes.push(`hidden: ${o.hidden.map(title).join(', ')}`);
  const body: El[] = [];
  for (const r of rows) {
    const open = o.open?.row === r.id;
    body.push(
      h(
        'tr',
        { class: open ? 'open' : undefined },
        cols.map((c, i) => h(i === 0 ? 'th' : 'td', { scope: i === 0 ? 'row' : undefined, class: o.highlight === c.id ? 'hl' : undefined }, cell(c.kind, r.cells[c.id] ?? ''))),
      ),
    );
    if (open && o.open) {
      body.push(
        h('tr', { class: 'steps' }, h('td', { colspan: Math.max(cols.length, 1) }, h('p', { class: 'steps-head' }, `Steps, open under row ${r.id}:`), h('ol', null, o.open.steps.map((s) => h('li', null, tex(s)))))),
      );
    }
  }
  return h(
    'figure',
    { class: 'view view-table' },
    h(
      'div',
      { class: 'scroll', role: 'region', tabindex: 0, 'aria-label': `Table: ${v.title}` },
      h(
        'table',
        null,
        h('caption', null, visible(v.title), notes.length > 0 ? h('small', null, ` (${notes.join('; ')})`) : null),
        h('thead', null, h('tr', null, cols.map((c) => h('th', { scope: 'col', class: o.highlight === c.id ? 'hl' : undefined, 'aria-sort': o.sort?.col === c.id ? (o.sort.dir === 'asc' ? 'ascending' : 'descending') : undefined }, visible(c.title))))),
        h('tbody', null, body),
      ),
    ),
  );
}

const NODE_W = 150;
const NODE_H = 40;
const GAP_X = 20;
const GAP_Y = 48;

/** Layers by longest path from a node with no links in; a loop is cut after as many passes as there are nodes. */
export function layers(v: GraphView): string[][] {
  const depth = new Map(v.nodes.map((n) => [n.id, 0]));
  for (let i = 0; i < v.nodes.length; i++) {
    let moved = false;
    for (const e of v.edges) {
      const a = depth.get(e.from);
      const b = depth.get(e.to);
      if (a === undefined || b === undefined || a + 1 <= b || a + 1 >= v.nodes.length) continue;
      depth.set(e.to, a + 1);
      moved = true;
    }
    if (!moved) break;
  }
  const out: string[][] = [];
  for (const n of v.nodes) (out[depth.get(n.id)!] ??= []).push(n.id);
  return out.filter((l) => l !== undefined);
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const r1 = (x: number): number => Math.round(x * 10) / 10;

/** A layered drawing of the graph, with the same facts as lists under it for a screen reader. */
export function renderGraph(v: GraphView, prefix = 'g'): El {
  const ls = layers(v);
  const widest = Math.max(1, ...ls.map((l) => l.length));
  const width = widest * (NODE_W + GAP_X) + GAP_X;
  const height = ls.length * (NODE_H + GAP_Y) + GAP_Y / 2;
  const at = new Map<string, { x: number; y: number }>();
  ls.forEach((l, d) => {
    const left = (width - l.length * (NODE_W + GAP_X) + GAP_X) / 2;
    l.forEach((id, i) => at.set(id, { x: left + i * (NODE_W + GAP_X), y: GAP_Y / 2 + d * (NODE_H + GAP_Y) }));
  });
  const marker = `${prefix}-arrow`;
  const counts = new Map<string, number>();
  for (const e of v.edges) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const title = (id: string): string => v.nodes.find((n) => n.id === id)?.title ?? id;
  const edges = v.edges.flatMap((e) => {
    const a = at.get(e.from);
    const b = at.get(e.to);
    if (!a || !b) return [];
    const down = b.y > a.y;
    const x1 = a.x + NODE_W / 2;
    const y1 = down ? a.y + NODE_H : a.y + NODE_H / 2;
    const x2 = b.x + NODE_W / 2;
    const y2 = down ? b.y - 4 : b.y + NODE_H / 2;
    const label = e.kind !== common ? h('text', { x: r1((x1 + x2) / 2 + 4), y: r1((y1 + y2) / 2), class: 'edge-kind' }, e.kind) : null;
    return [h('g', null, h('title', null, `${title(e.from)} to ${title(e.to)}, ${e.kind}`), h('line', { x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2), class: e.kind !== common ? 'edge other' : 'edge', 'marker-end': `url(#${marker})` }), label)];
  });
  const nodes = v.nodes.map((n) => {
    const p = at.get(n.id)!;
    return h(
      'g',
      { class: 'node' },
      h('title', null, `${n.title}: ${n.one_line}`),
      h('rect', { x: r1(p.x), y: r1(p.y), width: NODE_W, height: NODE_H, rx: 8 }),
      h('text', { x: r1(p.x + NODE_W / 2), y: r1(p.y + NODE_H / 2 + 5), 'text-anchor': 'middle' }, clip(n.title, 20)),
    );
  });
  const into = (id: string): string[] => v.edges.filter((e) => e.to === id).map((e) => title(e.from) + (e.kind !== common ? ` (${e.kind})` : ''));
  return h(
    'figure',
    { class: 'view view-graph' },
    h('figcaption', null, visible(v.title)),
    h(
      'svg',
      { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${r1(width)} ${r1(height)}`, role: 'img', 'aria-label': `Concept graph with ${v.nodes.length} ideas and ${v.edges.length} links; the same facts are listed below.`, class: 'graph' },
      h('defs', null, h('marker', { id: marker, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse' }, h('path', { d: 'M0 0 L10 5 L0 10 z', class: 'arrow' }))),
      edges,
      nodes,
    ),
    common !== undefined ? h('p', { class: 'note' }, `Each arrow is a link of kind "${common}" unless it is labelled.`) : null,
    h(
      'dl',
      { class: 'nodes' },
      v.nodes.map((n) => [
        h('dt', null, visible(n.title), n.svg !== undefined ? h('small', null, ' (has an icon; not drawn here)') : null),
        h('dd', null, visible(n.one_line), '. ', visible(n.short), into(n.id).length > 0 ? h('small', null, ` Comes after: ${into(n.id).join(', ')}.`) : null),
      ]),
    ),
    v.tours.map((t) => h('div', { class: 'tour' }, h('p', null, h('strong', null, 'Tour: '), visible(t.title)), h('ol', null, t.stops.map((s) => h('li', null, title(s)))))),
  );
}

const SCALE = 100;
const PAD = 40;

/** A still picture of the scene call: axes, the circle, the points and the triangle when it is on; the narration listed under it. */
export function renderScene(v: SceneView): El {
  const size = 2 * (SCALE + PAD);
  const c = size / 2;
  const sx = (x: number): number => r1(c + x * SCALE);
  const sy = (y: number): number => r1(c - y * SCALE);
  const circlePreset = v.preset === 'unit-circle';
  const angle = v.params.angle;
  const rad = typeof angle === 'number' ? (v.params.unit === 'rad' ? angle : (angle * Math.PI) / 180) : null;
  const onCircle = v.points.find((p) => p.drag === 'circle') ?? v.points[0];
  const parts: Node[] = [
    h('line', { x1: 0, y1: c, x2: size, y2: c, class: 'axis' }),
    h('line', { x1: c, y1: 0, x2: c, y2: size, class: 'axis' }),
    h('text', { x: sx(1) + 4, y: c + 14, class: 'tick' }, '1'),
    h('text', { x: c + 4, y: sy(1) - 4, class: 'tick' }, '1'),
  ];
  if (circlePreset) parts.push(h('circle', { cx: c, cy: c, r: SCALE, class: 'ring' }));
  if (circlePreset && rad !== null) parts.push(h('line', { x1: c, y1: c, x2: sx(Math.cos(rad) * 1.15), y2: sy(Math.sin(rad) * 1.15), class: 'ray' }));
  if (v.params.show_triangle === true && onCircle) {
    parts.push(h('polygon', { points: `${c},${c} ${sx(onCircle.x)},${c} ${sx(onCircle.x)},${sy(onCircle.y)}`, class: 'tri' }));
  }
  for (const p of v.points) {
    parts.push(
      h('g', { class: `pt drag-${p.drag}` }, h('title', null, `point ${p.id} at ${p.x}, ${p.y}, drag ${p.drag}`), h('circle', { cx: sx(p.x), cy: sy(p.y), r: 6 }), h('text', { x: sx(p.x) + 9, y: sy(p.y) - 8 }, p.id.toUpperCase())),
    );
  }
  const paramText = (x: unknown): string => (typeof x === 'string' ? `"${x}"` : String(x));
  return h(
    'figure',
    { class: 'view view-scene' },
    h('figcaption', null, `Scene "${v.id}", preset ${v.preset}`, circlePreset ? null : h('small', null, ' (only the unit-circle preset is drawn; points are shown on plain axes)')),
    h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': `Unit circle with ${v.points.length} points; the details are listed below.`, class: 'scene' }, parts),
    h('dl', { class: 'params' }, Object.entries(v.params).map(([k, x]) => [h('dt', null, k), h('dd', null, visible(paramText(x)))])),
    h('p', null, h('strong', null, 'Points: '), v.points.map((p) => `${p.id.toUpperCase()} at (${p.x}, ${p.y}), drag ${p.drag}`).join('; ')),
    h('p', null, h('strong', null, 'Narration:')),
    h('ol', { class: 'narration' }, v.narration.map((s) => h('li', null, h('span', { class: 'time' }, `${s.time} s`), ' ', visible(s.text)))),
  );
}

export function renderView(v: View, prefix = 'v'): El {
  return v.view === 'table' ? renderTable(v) : v.view === 'graph' ? renderGraph(v, prefix) : renderScene(v);
}
