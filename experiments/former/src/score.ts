import { fidelity, findCorruptions, type Corruption } from './fidelity.ts';
import type { Form } from './forms.ts';
import type { Task } from './tasks.ts';
import { sameView } from './tree.ts';

export interface Score {
  /** Parsed, applied (for an edit) and passed the checker. */
  pass: boolean;
  error?: string;
  /** Field-by-field match with the reference (writes) or the expected tree (edits), 0 to 1. */
  fidelity: number;
  /** Silent faults in output that passed. */
  corruptions: Corruption[];
  chars: number;
  /** Edits only: the result equals the expected tree. */
  landed: boolean | null;
}

/** Removes one fence around the whole reply, the same for every form. */
export function stripFence(raw: string): string {
  const t = raw.trim();
  const m = /^```[A-Za-z]*\n([\s\S]*?)\n?```$/.exec(t);
  return m ? m[1]! : t;
}

/** Scores one raw model reply; pure. */
export function scoreAnswer(options: { form: Form; task: Task; raw: string }): Score {
  const { form, task, raw } = options;
  const text = stripFence(raw);
  const chars = raw.length;
  const target = task.kind === 'write' ? task.reference : task.expected;
  const r = task.kind === 'write' ? form.parseDoc(text) : form.applyEdit(task.start, text);
  if (!r.ok) return { pass: false, error: r.error, fidelity: 0, corruptions: [], chars, landed: task.kind === 'edit' ? false : null };
  return {
    pass: true,
    fidelity: fidelity(target, r.value),
    corruptions: findCorruptions(target, r.value),
    chars,
    landed: task.kind === 'edit' ? sameView(r.value, task.expected) : null,
  };
}
