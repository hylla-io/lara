import { expect, test } from 'bun:test';
import { referenceTasks } from './content/index.ts';
import { formC } from './forms.ts';
import { buildPrompt, buildRepairPrompt, joinParts, promptParts, repairParts } from './prompt.ts';

const task = referenceTasks()[3]!;

test('the parts are the primer and the request; joined they are the whole prompt', () => {
  const parts = promptParts(formC, task);
  expect(parts).toMatchObject({ form: 'c', task: task.id, system: formC.primer });
  expect(parts.user).not.toContain(formC.primer);
  expect(joinParts(parts)).toBe(buildPrompt(formC, task));
});

test('a repair in parts keeps the primer as system and equals the repair prompt when joined', () => {
  const parts = promptParts(formC, task);
  const repair = repairParts(parts, 'bad reply', 'line 1: bad');
  expect(repair.system).toBe(formC.primer);
  expect(joinParts(repair)).toBe(buildRepairPrompt(buildPrompt(formC, task), 'bad reply', 'line 1: bad'));
});
