import type { View } from './tree.ts';

/** Every leaf of a view, keyed by ids rather than positions, so reordering alone does not count as a fault. */
export function flatten(v: View): Map<string, unknown> {
  const m = new Map<string, unknown>([['view', v.view], ['id', v.id]]);
  if (v.view === 'table') {
    m.set('title', v.title);
    m.set('columns', v.columns.map((c) => c.id).join(' '));
    for (const c of v.columns) {
      m.set(`col.${c.id}.title`, c.title);
      m.set(`col.${c.id}.kind`, c.kind);
    }
    m.set('rows', v.rows.map((r) => r.id).join(' '));
    for (const r of v.rows) for (const [k, x] of Object.entries(r.cells)) m.set(`row.${r.id}.${k}`, x);
    m.set('sort', v.options.sort ? `${v.options.sort.col}:${v.options.sort.dir}` : '');
    m.set('highlight', v.options.highlight ?? '');
    m.set('hidden', [...v.options.hidden].sort().join(' '));
    m.set('open', v.options.open?.row ?? '');
    v.options.open?.steps.forEach((s, i) => m.set(`open.step.${i + 1}`, s));
  } else if (v.view === 'graph') {
    m.set('title', v.title);
    m.set('nodes', v.nodes.map((n) => n.id).join(' '));
    for (const n of v.nodes) {
      m.set(`node.${n.id}.title`, n.title);
      m.set(`node.${n.id}.one_line`, n.one_line);
      m.set(`node.${n.id}.short`, n.short);
      if (n.svg !== undefined) m.set(`node.${n.id}.svg`, n.svg);
    }
    for (const e of v.edges) m.set(`edge.${e.from}>${e.to}`, e.kind);
    for (const t of v.tours) {
      m.set(`tour.${t.id}.title`, t.title);
      m.set(`tour.${t.id}.stops`, t.stops.join(' '));
    }
  } else {
    m.set('preset', v.preset);
    for (const [k, x] of Object.entries(v.params)) m.set(`param.${k}`, x);
    for (const s of v.narration) {
      m.set(`say.${s.id}.time`, s.time);
      m.set(`say.${s.id}.text`, s.text);
    }
    m.set('points', v.points.map((p) => p.id).join(' '));
    for (const p of v.points) {
      m.set(`point.${p.id}.x`, p.x);
      m.set(`point.${p.id}.y`, p.y);
      m.set(`point.${p.id}.drag`, p.drag);
    }
  }
  return m;
}

/** Share of leaves, over the union of both trees, that match exactly: 1 is perfect. */
export function fidelity(reference: View, output: View): number {
  if (reference.view !== output.view) return 0;
  const a = flatten(reference);
  const b = flatten(output);
  const keys = new Set([...a.keys(), ...b.keys()]);
  let same = 0;
  for (const k of keys) if (a.has(k) && b.has(k) && Object.is(a.get(k), b.get(k))) same++;
  return keys.size === 0 ? 1 : same / keys.size;
}

export type CorruptionKind = 'control-char' | 'double-escape';
export interface Corruption {
  key: string;
  kind: CorruptionKind;
}

// A JSON string "\frac" or "\tan" parses to a form feed or tab: text that passes every check yet is wrong.
const CONTROL = /[\x00-\x1f]/;

/** Text that passed the checker but is silently wrong: control characters, or backslashes doubled where the reference has one. */
export function findCorruptions(reference: View | null, output: View): Corruption[] {
  const ref = reference ? flatten(reference) : new Map<string, unknown>();
  const out: Corruption[] = [];
  for (const [key, value] of flatten(output)) {
    if (typeof value !== 'string') continue;
    if (CONTROL.test(value)) {
      out.push({ key, kind: 'control-char' });
      continue;
    }
    const want = ref.get(key);
    if (typeof want === 'string' && value !== want && value.includes('\\\\') && value.replaceAll('\\\\', '\\') === want) {
      out.push({ key, kind: 'double-escape' });
    }
  }
  return out;
}
