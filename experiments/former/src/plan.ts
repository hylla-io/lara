import type { Form } from './forms.ts';
import type { Task } from './tasks.ts';

/** One trial to run: indexes into the run's models, forms and tasks, and the trial number. */
export interface Job {
  model: number;
  form: number;
  task: number;
  trial: number;
}

/** The key that names one finished trial, so a resumed run can skip it. */
export const trialKey = (model: string, form: string, task: string, trial: number): string =>
  JSON.stringify([model, form, task, trial]);

/** A small seeded generator (mulberry32): the same seed gives the same numbers. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy (Fisher-Yates) in the order the seed gives. */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const next = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Every model x form x task x trial, in fixed order, or shuffled by the seed when one is given. */
export function planJobs(o: { models: number; forms: readonly Form[]; tasks: readonly Task[]; trials: number; seed?: number }): Job[] {
  const jobs: Job[] = [];
  for (let model = 0; model < o.models; model++) {
    for (let form = 0; form < o.forms.length; form++) {
      for (let task = 0; task < o.tasks.length; task++) {
        for (let trial = 1; trial <= o.trials; trial++) jobs.push({ model, form, task, trial });
      }
    }
  }
  return o.seed === undefined ? jobs : shuffled(jobs, o.seed);
}
