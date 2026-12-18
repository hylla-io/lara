import { describe, expect, test } from 'bun:test';
import { graphReference, referenceTasks, tableReference } from './content/index.ts';
import { applyIdOps } from './ops.ts';
import { sameView } from './tree.ts';

describe('form B: edits by id', () => {
  test('every reference answer gives the expected tree', () => {
    for (const t of referenceTasks()) {
      if (t.kind !== 'edit') continue;
      const r = applyIdOps(t.start, t.answers.b);
      expect({ id: t.id, ok: r.ok && sameView(r.value, t.expected) }).toEqual({ id: t.id, ok: true });
    }
  });

  test('an unknown id suggests the closest', () => {
    expect(applyIdOps(tableReference, [{ op: 'set', at: 'row:dlb', open: true }])).toEqual({
      ok: false,
      error: 'op 1: set row:dlb: no row "dlb"; did you mean "dbl"?',
    });
  });

  test('unknown ops, targets and fields are named', () => {
    expect(applyIdOps(tableReference, [{ op: 'sett', at: 'table' }])).toEqual({ ok: false, error: 'op 1: "op" must be "set", "add" or "remove", got "sett"; did you mean "set"?' });
    expect(applyIdOps(tableReference, [{ op: 'set', at: 'rows:pyth' }])).toEqual({ ok: false, error: 'op 1: target "rows:pyth" is unknown in a table; did you mean "row"?' });
    expect(applyIdOps(tableReference, [{ op: 'set', at: 'col:f', hiden: true }])).toEqual({ ok: false, error: 'op 1: set col:f: unknown field "hiden"; did you mean "hidden"?' });
    expect(applyIdOps(tableReference, [{ op: 'remove', at: 'table' }])).toEqual({ ok: false, error: 'op 1: cannot remove "table"; it takes set' });
    expect(applyIdOps(tableReference, { op: 'set' })).toEqual({ ok: false, error: 'the edit must be a JSON array of operations' });
  });

  test('a result that breaks the tree is refused by the checker', () => {
    const r = applyIdOps(tableReference, [{ op: 'add', at: 'row:new', cells: { name: 'x' } }]);
    expect(r).toEqual({ ok: false, error: 'row "new": no cell for column "use"\nrow "new": no cell for column "f"' });
  });

  test('removing a node removes its edges and tour stops', () => {
    const r = applyIdOps(graphReference, [{ op: 'remove', at: 'node:der' }]);
    expect(r.ok && r.value.view === 'graph' && r.value.edges.some((e) => e.from === 'der' || e.to === 'der')).toBe(false);
    expect(r.ok && r.value.view === 'graph' && r.value.tours[0]!.stops.includes('der')).toBe(false);
  });

  test('the input view is not changed', () => {
    applyIdOps(tableReference, [{ op: 'remove', at: 'row:pyth' }]);
    expect(tableReference.rows[0]!.id).toBe('pyth');
  });

  test('steps edit the open row', () => {
    const r = applyIdOps(tableReference, [
      { op: 'set', at: 'step:1', text: 'one' },
      { op: 'add', at: 'step', text: 'three' },
      { op: 'remove', at: 'step:2' },
    ]);
    expect(r.ok && r.value.view === 'table' && r.value.options.open).toEqual({ row: 'tanq', steps: ['one', 'three'] });
    expect(applyIdOps(tableReference, [{ op: 'remove', at: 'step:9' }])).toEqual({ ok: false, error: 'op 1: remove step:9: no step "9"; the open row has 2' });
  });
});
