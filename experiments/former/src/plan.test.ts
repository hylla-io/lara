import { expect, test } from 'bun:test';
import { referenceTasks } from './content/index.ts';
import { FORMS } from './forms.ts';
import { planJobs, seededRandom, shuffled } from './plan.ts';

const tasks = referenceTasks();

test('the same seed gives the same numbers, another seed others', () => {
  const take = (seed: number) => Array.from({ length: 5 }, seededRandom(seed));
  expect(take(1)).toEqual(take(1));
  expect(take(1)).not.toEqual(take(2));
  for (const x of take(7)) expect(x >= 0 && x < 1).toBe(true);
});

test('a shuffle keeps every item once', () => {
  const xs = Array.from({ length: 50 }, (_, i) => i);
  const s = shuffled(xs, 3);
  expect(s).not.toEqual(xs);
  expect([...s].sort((a, b) => a - b)).toEqual(xs);
  expect(shuffled(xs, 3)).toEqual(s);
});

test('without a seed the plan is in fixed order; with one, no form always goes first', () => {
  const fixed = planJobs({ models: 2, forms: FORMS, tasks, trials: 2 });
  expect(fixed).toHaveLength(2 * 3 * 33 * 2);
  expect(fixed[0]).toEqual({ model: 0, form: 0, task: 0, trial: 1 });
  const jobs = planJobs({ models: 2, forms: FORMS, tasks, trials: 2, seed: 1 });
  expect(new Set(jobs.map((j) => JSON.stringify(j))).size).toBe(fixed.length);
  // For each model, task and trial: which form ran first?
  const firstForm = new Map<string, number>();
  for (const j of jobs) {
    const k = `${j.model}/${j.task}/${j.trial}`;
    if (!firstForm.has(k)) firstForm.set(k, j.form);
  }
  const counts = [0, 1, 2].map((f) => [...firstForm.values()].filter((x) => x === f).length);
  for (const c of counts) expect(c).toBeGreaterThan(firstForm.size / 6);
});
