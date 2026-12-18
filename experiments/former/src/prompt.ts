import type { Form, FormId } from './forms.ts';
import type { Task } from './tasks.ts';

/** A prompt in two parts: what a cold model is taught (the primer) and what it is asked. */
export interface PromptParts {
  form: FormId;
  task: string;
  system: string;
  user: string;
}

function body(form: Form, task: Task): string {
  return task.kind === 'write'
    ? `Write this view in the form above.\n${task.spec}\n\nReply with the document only.`
    : `Here is the current document:\n${form.writeDoc(task.start)}\nMake this change:\n${task.say}\n\nReply with the edit only.`;
}

/** The first prompt for a task in a form, split into primer and request. */
export function promptParts(form: Form, task: Task): PromptParts {
  return { form: form.id, task: task.id, system: form.primer, user: body(form, task) };
}

/** The two parts as one text, for a model that takes a single prompt. */
export function joinParts(parts: PromptParts): string {
  return `${parts.system}\n\n---\n${parts.user}`;
}

/** The first prompt for a task in a form: the primer, then the task. */
export function buildPrompt(form: Form, task: Task): string {
  return joinParts(promptParts(form, task));
}

const repairText = (reply: string, error: string): string =>
  `\n\nYour last reply was:\n${reply}\n\nIt was rejected:\n${error}\n\nReply again with the whole corrected answer only.`;

/** A repair round: the first prompt, the rejected reply and the checker's message. */
export function buildRepairPrompt(prompt: string, reply: string, error: string): string {
  return prompt + repairText(reply, error);
}

/** A repair round in parts: the primer stays the system text. */
export function repairParts(parts: PromptParts, reply: string, error: string): PromptParts {
  return { ...parts, user: parts.user + repairText(reply, error) };
}
