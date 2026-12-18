import type { Form } from './forms.ts';
import type { Task } from './tasks.ts';

/** The first prompt for a task in a form: the primer, then the task. */
export function buildPrompt(form: Form, task: Task): string {
  const body =
    task.kind === 'write'
      ? `Write this view in the form above.\n${task.spec}\n\nReply with the document only.`
      : `Here is the current document:\n${form.writeDoc(task.start)}\nMake this change:\n${task.say}\n\nReply with the edit only.`;
  return `${form.primer}\n\n---\n${body}`;
}

/** A repair round: the first prompt, the rejected reply and the checker's message. */
export function buildRepairPrompt(prompt: string, reply: string, error: string): string {
  return `${prompt}\n\nYour last reply was:\n${reply}\n\nIt was rejected:\n${error}\n\nReply again with the whole corrected answer only.`;
}
