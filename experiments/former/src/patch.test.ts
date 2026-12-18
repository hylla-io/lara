import { describe, expect, test } from 'bun:test';
import { referenceTasks } from './content/index.ts';
import { toCompact } from './form-a.ts';
import { applyPatch, diffPatch } from './patch.ts';
import { stableStringify } from './tree.ts';

const doc = { a: [1, 2, 3], 'b/c': { 'd~e': 1 }, s: 'x' };

describe('applyPatch', () => {
  test('add, remove, replace, move, copy and test', () => {
    const r = applyPatch(doc, [
      { op: 'add', path: '/a/1', value: 9 },
      { op: 'add', path: '/a/-', value: 4 },
      { op: 'remove', path: '/a/0' },
      { op: 'replace', path: '/b~1c/d~0e', value: 2 },
      { op: 'copy', from: '/s', path: '/t' },
      { op: 'move', from: '/s', path: '/u' },
      { op: 'test', path: '/u', value: 'x' },
    ]);
    expect(r).toEqual({ ok: true, value: { a: [9, 2, 3, 4], 'b/c': { 'd~e': 2 }, t: 'x', u: 'x' } });
  });

  test('the input is not changed', () => {
    applyPatch(doc, [{ op: 'remove', path: '/a/0' }]);
    expect(doc.a).toEqual([1, 2, 3]);
  });

  test('errors name the op and the fault', () => {
    expect(applyPatch(doc, [{ op: 'replace', path: '/a/7', value: 1 }])).toEqual({ ok: false, error: 'op 1 (replace /a/7): no item 7 in an array of 3' });
    expect(applyPatch(doc, [{ op: 'add', path: '/a/5', value: 1 }])).toEqual({ ok: false, error: 'op 1 (add /a/5): index 5 is past the end of an array of 3' });
    expect(applyPatch(doc, [{ op: 'test', path: '/s', value: 'y' }])).toEqual({ ok: false, error: 'op 1 (test /s): the value differs' });
    expect(applyPatch(doc, [{ op: 'remove', path: '/q/1' }])).toEqual({ ok: false, error: 'op 1 (remove /q/1): nothing at "q"' });
    expect(applyPatch(doc, [{ op: 'swap', path: '/s' }])).toEqual({ ok: false, error: 'op 1 (swap /s): op must be add, remove, replace, move, copy or test' });
    expect(applyPatch(doc, {})).toEqual({ ok: false, error: 'a JSON Patch must be a JSON array of operations' });
  });

  test('an empty path replaces the whole document', () => {
    expect(applyPatch(doc, [{ op: 'replace', path: '', value: 1 }])).toEqual({ ok: true, value: 1 });
  });
});

describe('diffPatch', () => {
  test('applying the diff of every edit task gives the expected document', () => {
    for (const t of referenceTasks()) {
      if (t.kind !== 'edit') continue;
      const a = toCompact(t.start);
      const b = toCompact(t.expected);
      const r = applyPatch(a, diffPatch(a, b));
      expect(r.ok && stableStringify(r.value)).toBe(stableStringify(b));
    }
  });

  test('one changed cell is one replace', () => {
    expect(diffPatch({ r: [['x', '1'], ['y', '2']] }, { r: [['x', '1'], ['y', '3']] })).toEqual([{ op: 'replace', path: '/r/1/1', value: '3' }]);
  });
});
