import type { EditTask, Task, WriteTask } from '../tasks.ts';
import { cloneView, type View } from '../tree.ts';
import { describe } from './describe.ts';
import type { EditSpec } from './edit-spec.ts';
import { graphEdits, graphReference, reorderGraph } from './graph.ts';
import { reorderScene, sceneEdits, sceneReference } from './scene.ts';
import { reorderTable, tableEdits, tableReference } from './table.ts';

export { graphReference, sceneReference, tableReference, reorderGraph, reorderScene, reorderTable, describe };

function write(id: string, group: string, reference: View): WriteTask {
  return { kind: 'write', id, group, spec: describe(reference), reference };
}

function edits<V extends View>(family: string, start: V, specs: EditSpec<V>[]): EditTask[] {
  return specs.map((s, i) => {
    const expected = cloneView(start);
    s.change(expected);
    return { kind: 'edit', id: `edit-${family}-${i + 1}`, group: `edit-${family}`, say: s.say, start: cloneView(start), expected, answers: { b: s.b, c: s.c } };
  });
}

/** The fixed reference tasks: three writes and ten edits per view family. */
export function referenceTasks(): Task[] {
  return [
    write('t1', 't1-table', tableReference),
    write('t2', 't2-graph', graphReference),
    write('t3', 't3-scene', sceneReference),
    ...edits('table', reorderTable(tableReference), tableEdits),
    ...edits('graph', reorderGraph(graphReference), graphEdits),
    ...edits('scene', reorderScene(sceneReference), sceneEdits),
  ];
}
