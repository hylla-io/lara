import { describe as group, expect, test } from 'bun:test';
import { flatten } from '../fidelity.ts';
import { FORMS } from '../forms.ts';
import { sameView } from '../tree.ts';
import { graphReference, referenceTasks, sceneReference, tableReference } from './index.ts';

const tasks = referenceTasks();

group('reference content', () => {
  test('T1: five identities with \\frac, \\tan and an absolute value in | bars', () => {
    expect(tableReference.rows).toHaveLength(5);
    const tex = tableReference.rows.map((r) => r.cells.f).join(' ');
    for (const needle of ['\\frac', '\\tan', '\\left|', '\\right|']) expect(tex).toContain(needle);
  });

  test('T2: eight concepts, nine prerequisite links, a tour', () => {
    expect(graphReference.nodes).toHaveLength(8);
    expect(graphReference.edges.filter((e) => e.kind === 'prereq')).toHaveLength(9);
    expect(graphReference.tours[0]!.stops[0]).toBe('lim');
    expect(graphReference.tours[0]!.stops.at(-1)).toBe('chain');
  });

  test('T3: a unit-circle scene with three sentences', () => {
    expect(sceneReference.preset).toBe('unit-circle');
    expect(sceneReference.narration).toHaveLength(3);
  });

  test('three writes and ten edits per family', () => {
    expect(tasks.filter((t) => t.kind === 'write').map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    for (const g of ['edit-table', 'edit-graph', 'edit-scene']) expect(tasks.filter((t) => t.group === g)).toHaveLength(10);
  });

  test('every spec states every value of its reference', () => {
    for (const t of tasks) {
      if (t.kind !== 'write') continue;
      for (const [k, v] of flatten(t.reference)) {
        if (k === 'view' || typeof v !== 'string') continue;
        for (const word of v.split(' ').filter(Boolean)) expect({ k, has: t.spec.includes(word) }).toEqual({ k, has: true });
      }
    }
  });

  test('each edit starts from a reordered view and changes it', () => {
    const refs = { 'edit-table': tableReference, 'edit-graph': graphReference, 'edit-scene': sceneReference };
    for (const t of tasks) {
      if (t.kind !== 'edit') continue;
      expect(sameView(t.start, refs[t.group as keyof typeof refs])).toBe(false);
      expect(sameView(t.start, t.expected)).toBe(false);
    }
  });

  test('every form writes every reference so it reads back the same', () => {
    for (const f of FORMS) {
      for (const t of tasks) {
        const v = t.kind === 'write' ? t.reference : t.start;
        const r = f.parseDoc(f.writeDoc(v));
        expect({ form: f.id, task: t.id, same: r.ok && sameView(r.value, v) }).toEqual({ form: f.id, task: t.id, same: true });
      }
    }
  });
});
