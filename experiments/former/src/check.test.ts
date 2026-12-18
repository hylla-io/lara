import { describe, expect, test } from 'bun:test';
import { check } from './check.ts';
import { graphReference, sceneReference, tableReference } from './content/index.ts';
import { cloneView } from './tree.ts';

const errors = (v: unknown): string[] => {
  const r = check(v);
  return r.ok ? [] : r.errors;
};

describe('check', () => {
  test('the three reference trees pass', () => {
    for (const v of [tableReference, graphReference, sceneReference]) expect(errors(v)).toEqual([]);
  });

  test('a missing cell names the row and the column', () => {
    const t = cloneView(tableReference);
    delete t.rows[2]!.cells.f;
    expect(errors(t)).toEqual(['row "dbl": no cell for column "f"']);
  });

  test('a cell for no column suggests the closest column', () => {
    const t = cloneView(tableReference);
    t.rows[0]!.cells.uses = 'x';
    expect(errors(t)).toContain('row "pyth": cell "uses" names no column; did you mean "use"?');
  });

  test('options must point at real columns and rows', () => {
    const t = cloneView(tableReference);
    t.options.highlight = 'g';
    t.options.open = { row: 'tank', steps: [] };
    expect(errors(t)).toEqual(['table "trig" highlight: no column "g"', 'table "trig" open: no row "tank"; did you mean "tanq"?']);
  });

  test('a twice-used id and a bad kind are named', () => {
    const t = cloneView(tableReference);
    t.rows[2]!.id = 'pyth';
    (t.columns[2] as { kind: string }).kind = 'latex';
    expect(errors(t)).toEqual(['column "f": kind must be "text" or "tex", got "latex"; did you mean "tex"?', 'row "pyth": the id is used twice']);
  });

  test('an edge to an unknown node suggests the closest node', () => {
    const g = cloneView(graphReference);
    g.edges.push({ from: 'der', to: 'chian', kind: 'prereq' });
    expect(errors(g)).toEqual(['edge der>chian: no node "chian"; did you mean "chain"?']);
  });

  test('a tour stop must be a node, once', () => {
    const g = cloneView(graphReference);
    g.tours[0]!.stops.push('lim');
    expect(errors(g)).toEqual(['tour "main": a node is a stop twice']);
  });

  test('svg must be an svg element', () => {
    const g = cloneView(graphReference);
    g.nodes[0]!.svg = '<div></div>';
    expect(errors(g)).toEqual(['node "lim": svg must be text that starts with <svg and ends with </svg>']);
  });

  test('sentences go in time order and points have a known drag', () => {
    const s = cloneView(sceneReference);
    s.narration[2]!.time = 1;
    (s.points[0] as { drag: string }).drag = 'circel';
    expect(errors(s)).toEqual([
      'sentence "s3": time 1 is not after the sentence before it (4); sentences go in time order',
      'point "p": drag must be one of free, circle, x, y, fixed, got "circel"; did you mean "circle"?',
    ]);
  });

  test('unknown fields and kinds are named', () => {
    expect(errors({ ...sceneReference, colour: 'red' })).toEqual(['scene "circle": unknown field "colour"']);
    expect(errors({ view: 'chart' })).toEqual(['view kind "chart" is unknown; use "table", "graph" or "scene"']);
    expect(errors([])).toEqual(['the view must be an object']);
  });

  test('a control character in text passes: the scorer, not the checker, counts it', () => {
    const t = cloneView(tableReference);
    t.rows[1]!.cells.f = '\tan';
    expect(errors(t)).toEqual([]);
  });
});
