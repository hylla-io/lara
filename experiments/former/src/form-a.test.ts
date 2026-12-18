import { describe, expect, test } from 'bun:test';
import { graphReference, sceneReference, tableReference } from './content/index.ts';
import { formatCompact, fromCompact, parseCompact, toCompact } from './form-a.ts';
import { sameView } from './tree.ts';

describe('form A: compact JSON', () => {
  test('each reference tree round-trips through the written form', () => {
    for (const v of [tableReference, graphReference, sceneReference]) {
      const r = parseCompact(formatCompact(toCompact(v)));
      expect(r.ok && sameView(r.value, v)).toBe(true);
    }
  });

  test('rows are positional and options short', () => {
    const d = toCompact(tableReference);
    expect((d.r as unknown[][])[0]).toEqual(['pyth', 'Pythagorean identity', 'Swap a sine square for a cosine square', String.raw`\sin^2\theta + \cos^2\theta = 1`]);
    expect(d.o).toEqual({ h: 'f', open: ['tanq', tableReference.options.open!.steps] });
  });

  test('a single backslash before s is invalid JSON', () => {
    const r = parseCompact(String.raw`{"v":"table","id":"x","t":"X","c":[["f","F","tex"]],"r":[["a","\sin"]]}`);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.startsWith('the reply is not valid JSON')).toBe(true);
  });

  test('a single backslash before f parses to a form feed and passes', () => {
    const r = parseCompact(String.raw`{"v":"table","id":"x","t":"X","c":[["f","F","tex"]],"r":[["a","\frac12"]]}`);
    expect(r.ok && r.value.view === 'table' && r.value.rows[0]!.cells.f).toBe('\frac12');
  });

  test('a short row names its id and the counts', () => {
    const r = fromCompact({ v: 'table', id: 'x', t: 'X', c: [['f', 'F', 'tex'], ['g', 'G', 'text']], r: [['a', 'only one']] });
    expect(r).toEqual({ ok: false, error: 'row "a": has 1 cells; "c" names 2 columns' });
  });

  test('an unknown key suggests the closest', () => {
    const r = fromCompact({ v: 'scene', id: 's', p: 'unit-circle', a: {}, say: [], pts: [] });
    expect(!r.ok && r.error).toContain('scene: unknown key "pts"; did you mean "pt"?');
  });

  test('checker messages come through', () => {
    const r = fromCompact({ v: 'graph', id: 'g', t: 'G', n: [['a', 'A', 'a', 'a']], e: [['a', 'b', 'prereq']], tr: [] });
    expect(r).toEqual({ ok: false, error: 'edge a>b: no node "b"' });
  });
});
