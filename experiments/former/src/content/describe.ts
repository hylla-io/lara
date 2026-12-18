import type { View } from '../tree.ts';

const value = (v: unknown): string =>
  typeof v === 'number' ? `the number ${v}` : typeof v === 'boolean' ? `${v} (a yes/no value)` : `the text ${String(v)}`;

/** Plain-language spec of a view, form-neutral: after each label, the rest of the line is the exact value. */
export function describe(v: View): string {
  const out = ['After each label, the rest of the line is the exact value to use, character for character.', `view id: ${v.id}`];
  if (v.view === 'table') {
    out.unshift('Make a table view.');
    out.push(`title: ${v.title}`, 'Columns, in this order:');
    v.columns.forEach((c, i) => out.push(`column ${i + 1} id: ${c.id}`, `column ${i + 1} title: ${c.title}`, `column ${i + 1} kind: ${c.kind === 'tex' ? 'tex (LaTeX)' : 'text'}`));
    out.push('Rows, in this order:');
    v.rows.forEach((r, i) => {
      out.push(`row ${i + 1} id: ${r.id}`);
      for (const c of v.columns) out.push(`row ${i + 1} ${c.id}: ${r.cells[c.id] ?? ''}`);
    });
    const o = v.options;
    out.push(`sorted: ${o.sort ? `by column ${o.sort.col}, ${o.sort.dir === 'asc' ? 'ascending' : 'descending'}` : 'no'}`);
    out.push(`highlighted column: ${o.highlight ?? 'none'}`);
    out.push(`hidden columns: ${o.hidden.length > 0 ? o.hidden.join(' ') : 'none'}`);
    out.push(`open row: ${o.open?.row ?? 'none'}`);
    o.open?.steps.forEach((s, i) => out.push(`step ${i + 1} of the open row: ${s}`));
  } else if (v.view === 'graph') {
    out.unshift('Make a concept graph view.');
    out.push(`title: ${v.title}`, 'Nodes, in this order:');
    for (const n of v.nodes) {
      out.push(`node id: ${n.id}`, `node ${n.id} title: ${n.title}`, `node ${n.id} one_line: ${n.one_line}`, `node ${n.id} short: ${n.short}`);
      if (n.svg !== undefined) out.push(`node ${n.id} svg: ${n.svg}`);
    }
    out.push('Edges:');
    for (const e of v.edges) out.push(`edge: from ${e.from} to ${e.to}, kind ${e.kind}`);
    for (const t of v.tours) out.push(`tour id: ${t.id}`, `tour ${t.id} title: ${t.title}`, `tour ${t.id} stops, in order: ${t.stops.join(' ')}`);
  } else {
    out.unshift('Make a scene call.');
    out.push(`preset: ${v.preset}`);
    for (const [k, x] of Object.entries(v.params)) out.push(`param ${k}: ${value(x)}`);
    out.push('Narration, in time order:');
    for (const s of v.narration) out.push(`sentence ${s.id} at ${s.time} seconds: ${s.text}`);
    out.push('Draggable points:');
    for (const p of v.points) out.push(`point ${p.id}: x ${p.x}, y ${p.y}, drag ${p.drag}`);
  }
  return out.join('\n');
}
