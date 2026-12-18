import { describe, expect, test } from 'bun:test';
import { graphReference, referenceTasks, sceneReference, tableReference } from './content/index.ts';
import { applyLineEdits, compileLines, writeLines } from './form-c.ts';
import { sameView, type TableView } from './tree.ts';

const table = (src: string): TableView => {
  const r = compileLines(src);
  if (!r.ok) throw new Error(r.error);
  if (r.value.view !== 'table') throw new Error('not a table');
  return r.value;
};

describe('form C: line form', () => {
  test('each reference tree round-trips', () => {
    for (const v of [tableReference, graphReference, sceneReference]) {
      const r = compileLines(writeLines(v));
      expect(r.ok && sameView(r.value, v)).toBe(true);
    }
  });

  test('the last cell runs to the end of the line, so LaTeX and | need no escaping', () => {
    const t = table(['table d "D"', 'cols name "Name" | f:tex "F"', String.raw`a | Abs | \left|x\right| = |x|`].join('\n'));
    expect(t.rows[0]!.cells).toEqual({ name: 'Abs', f: String.raw`\left|x\right| = |x|` });
    expect(t.columns[1]!.kind).toBe('tex');
  });

  test('blank lines, comments and a closing carriage return are skipped', () => {
    const t = table('# note\r\ntable d "D"\r\n\r\ncols a "A"\r\nx | 1\r\n');
    expect(t.rows).toEqual([{ id: 'x', cells: { a: '1' } }]);
  });

  test('an unknown word names its line and the closest word', () => {
    expect(compileLines('table d "D"\ncolz a "A"')).toEqual({ ok: false, error: 'line 2: unknown word "colz"; did you mean "cols"?' });
    expect(compileLines('tabel d "D"')).toEqual({
      ok: false,
      error: 'line 1: unknown word "tabel"; did you mean "table"?; the first line names the view: table, graph or scene',
    });
    expect(compileLines('table d "D"\ncols a "A"\nx | 1\n~ col:a hiden')).toEqual({ ok: false, error: 'line 4: unknown word "hiden"; did you mean "hidden"?' });
  });

  test('a short row and an unknown id are reported by line', () => {
    expect(compileLines('table d "D"\ncols a "A" | b "B"\nx | 1')).toEqual({ ok: false, error: 'line 3: row "x" has 1 cells; it needs 2' });
    expect(compileLines('table d "D"\ncols a "A"\nx | 1\n~ row:y open')).toEqual({ ok: false, error: 'line 4: set row:y: no row "y"' });
  });

  test('every error line is reported, up to eight', () => {
    const r = compileLines('table d "D"\ncols a "A"\nfoo\nbar\nx | 1');
    expect(r).toEqual({ ok: false, error: 'line 3: unknown word "foo"; a row is written ID | cell | cell\nline 4: unknown word "bar"; a row is written ID | cell | cell' });
  });

  test('checker faults come through after compiling', () => {
    expect(compileLines('graph g "G"\na | A | a | a\nedges prereq: a>b')).toEqual({ ok: false, error: 'edge a>b: no node "b"' });
  });

  test('every reference edit answer gives the expected tree', () => {
    for (const t of referenceTasks()) {
      if (t.kind !== 'edit') continue;
      const r = applyLineEdits(t.start, t.answers.c);
      if (!r.ok) throw new Error(`${t.id}: ${r.error}`);
      expect({ id: t.id, same: sameView(r.value, t.expected) }).toEqual({ id: t.id, same: true });
    }
  });

  test('edits take only selector lines', () => {
    expect(applyLineEdits(tableReference, 'x | 1 | 2 | 3')).toEqual({ ok: false, error: 'line 1: an edit line starts with "~ ", "+ " or "- "' });
    expect(applyLineEdits(tableReference, '- cell:pyth.f')).toEqual({ ok: false, error: 'line 1: cannot remove cell:pyth.f; set it instead' });
    expect(applyLineEdits(tableReference, '~ cell:pyth.g x')).toEqual({ ok: false, error: 'line 1: no column "g"' });
  });

  test('param values keep their type: number, true/false, quoted text', () => {
    const r = compileLines('scene s unit-circle\nparams a=1.5 b=true c="2" d=deg');
    expect(r.ok && r.value.view === 'scene' && r.value.params).toEqual({ a: 1.5, b: true, c: '2', d: 'deg' });
  });
});
