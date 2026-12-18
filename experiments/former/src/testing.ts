// Scripted fake models for tests and dry runs: no network, no real model.
import { toCompact } from './form-a.ts';
import { FORMS, type Form } from './forms.ts';
import { diffPatch } from './patch.ts';
import type { Model, ModelReply } from './runner.ts';
import type { Task } from './tasks.ts';

export const REPAIR_MARK = 'Your last reply was:';

/** The answer a perfect model gives. */
export function perfectAnswer(form: Form, task: Task): string {
  if (task.kind === 'write') return form.writeDoc(task.reference);
  if (form.id === 'a') return JSON.stringify(diffPatch(toCompact(task.start), toCompact(task.expected)));
  if (form.id === 'b') return JSON.stringify(task.answers.b);
  return task.answers.c;
}

/** Finds the form and task a prompt is about; the text may be the whole prompt or system and request together. */
export function identify(prompt: string, tasks: readonly Task[]): { form: Form; task: Task } {
  const form = FORMS.find((f) => prompt.includes(f.primer));
  const task = tasks.find((t) => prompt.includes(t.kind === 'write' ? t.spec : t.say));
  if (!form || !task) throw new Error('the fake model does not know this prompt');
  return { form, task };
}

const reply = (prompt: string, text: string): ModelReply => ({ text, inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.ceil(text.length / 4) });

export function perfectModel(tasks: readonly Task[]): Model {
  return {
    name: 'perfect',
    call: async (prompt) => {
      const { form, task } = identify(prompt, tasks);
      return reply(prompt, perfectAnswer(form, task));
    },
  };
}

/** One mistake of each kind on the first try, then perfect when the checker's message comes back. */
export function mistakeAnswer(form: Form, task: Task): string {
  const good = perfectAnswer(form, task);
  const key = `${form.id}/${task.id}`;
  switch (key) {
    // \t and \f written once in JSON: parses to a tab and a form feed, passes the checker.
    case 'a/t1':
      return good.replace('\\\\tan\\\\theta = \\\\frac', '\\tan\\\\theta = \\frac');
    // Broken JSON: a trailing comma.
    case 'a/t2':
      return good.replace(/\]\s*\}\s*$/, '],}');
    // A sentence left out: passes, loses fidelity.
    case 'a/t3':
      return good.replace(/\n {2}\["s2"[^\n]*/, '');
    // Backslashes doubled in line form: passes, silently wrong.
    case 'c/t1':
      return good.replace('\\frac{\\sin', '\\\\frac{\\\\sin');
    // An unknown word: rejected with a did-you-mean.
    case 'c/t2':
      return good.replace('edges prereq', 'edgez prereq');
    // A misspelled id: rejected with a did-you-mean.
    case 'b/edit-table-1':
      return good.replace('row:dbl', 'row:dlb');
    // An index from the order before the reorder: applies, but changes the wrong row.
    case 'a/edit-table-1':
      return good.replace(/"\/r\/(\d)\//, (_m, i: string) => `"/r/${(Number(i) + 1) % 5}/`);
    default:
      return good;
  }
}

/** The scripted answer to a prompt: perfect, or one mistake of each kind before a repair. */
export function scriptedAnswer(kind: 'perfect' | 'mistakes', prompt: string, tasks: readonly Task[]): string {
  const { form, task } = identify(prompt, tasks);
  return kind === 'perfect' || prompt.includes(REPAIR_MARK) ? perfectAnswer(form, task) : mistakeAnswer(form, task);
}

export function mistakeModel(tasks: readonly Task[]): Model {
  return { name: 'mistakes', call: async (prompt) => reply(prompt, scriptedAnswer('mistakes', prompt, tasks)) };
}
