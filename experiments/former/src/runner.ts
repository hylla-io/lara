import type { Form, FormId } from './forms.ts';
import { planJobs, trialKey, type Job } from './plan.ts';
import { joinParts, promptParts, repairParts, type PromptParts } from './prompt.ts';
import { scoreAnswer } from './score.ts';
import type { Task } from './tasks.ts';

export interface ModelReply {
  text: string;
  inputTokens: number;
  outputTokens: number;
}
/** Called with the whole prompt as one text and the same prompt in parts (primer and request). */
export type ModelCall = (prompt: string, parts: PromptParts) => Promise<ModelReply>;
export interface Model {
  name: string;
  call: ModelCall;
}

/** One trial: one model, one form, one task. */
export interface TrialRecord {
  model: string;
  form: FormId;
  task: string;
  group: string;
  kind: Task['kind'];
  trial: number;
  firstPass: boolean;
  firstError: string | null;
  firstFidelity: number;
  /** Passed after at most the allowed repair rounds. */
  finalPass: boolean;
  repairRounds: number;
  fidelity: number;
  corruptions: number;
  corruptionKeys: string[];
  landed: boolean | null;
  outputChars: number;
  /** Output tokens of the first reply. */
  outputTokens: number;
  /** Output tokens of every reply, repairs included. */
  allOutputTokens: number;
  /** Input tokens of every call, primer included. */
  inputTokens: number;
  primerChars: number;
  primerTokens: number;
}

/** What to do when a model call throws: leave the trial out and go on, or stop the run. */
export type TrialErrorChoice = 'skip' | 'stop';

export interface RunOptions {
  models: readonly Model[];
  forms: readonly Form[];
  tasks: readonly Task[];
  trials: number;
  /** Rounds of feeding the checker's message back; at most 2. */
  repairRounds: number;
  /** JSON lines are appended here, one per trial. */
  outPath: string;
  appendLine: (path: string, line: string) => Promise<void>;
  /** Primer size in tokens; defaults to characters / 4. */
  countTokens?: (text: string) => number;
  /** Shuffles the order of trials, so no model, form or task always goes first. */
  seed?: number;
  /** Keys (trialKey) of trials already finished; they are not run again. */
  done?: ReadonlySet<string>;
  /** Trials run at once; 1 by default. */
  concurrency?: number;
  /** Without it, a failing model call ends the run with that error. */
  onTrialError?: (error: unknown, job: { model: string; form: FormId; task: string; trial: number }) => TrialErrorChoice;
}

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/** Runs every model x form x task x trial not yet done and appends each record as it finishes. */
export async function runExperiment(options: RunOptions): Promise<TrialRecord[]> {
  const { models, forms, tasks, trials, outPath, appendLine } = options;
  if (!Number.isInteger(trials) || trials < 1) throw new Error('trials must be a whole number, 1 or more');
  if (!Number.isInteger(options.repairRounds) || options.repairRounds < 0 || options.repairRounds > 2) {
    throw new Error('repairRounds must be 0, 1 or 2');
  }
  const concurrency = options.concurrency ?? 1;
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('concurrency must be a whole number, 1 or more');
  const count = options.countTokens ?? estimateTokens;
  const plan = { models: models.length, forms, tasks, trials, ...(options.seed !== undefined ? { seed: options.seed } : {}) };
  const jobs = planJobs(plan).filter((j) => !options.done?.has(trialKey(models[j.model]!.name, forms[j.form]!.id, tasks[j.task]!.id, j.trial)));
  const out: TrialRecord[] = [];
  let next = 0;
  let stopped = false;
  let failure: { error: unknown } | null = null;
  async function worker(): Promise<void> {
    while (!stopped && next < jobs.length) {
      const job: Job = jobs[next++]!;
      const model = models[job.model]!;
      const form = forms[job.form]!;
      const task = tasks[job.task]!;
      let record: TrialRecord;
      try {
        record = await runTrial({ model, form, task, trial: job.trial, repairRounds: options.repairRounds, primerTokens: count(form.primer) });
      } catch (error) {
        const choice = options.onTrialError?.(error, { model: model.name, form: form.id, task: task.id, trial: job.trial });
        if (choice === 'skip') continue;
        stopped = true;
        if (choice === undefined) failure ??= { error };
        return;
      }
      await appendLine(outPath, JSON.stringify(record));
      out.push(record);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(jobs.length, 1)) }, worker));
  if (failure) throw (failure as { error: unknown }).error;
  return out;
}

async function runTrial(o: { model: Model; form: Form; task: Task; trial: number; repairRounds: number; primerTokens: number }): Promise<TrialRecord> {
  const parts = promptParts(o.form, o.task);
  const first = await o.model.call(joinParts(parts), parts);
  const firstScore = scoreAnswer({ form: o.form, task: o.task, raw: first.text });
  let score = firstScore;
  let reply = first;
  let rounds = 0;
  let inputTokens = first.inputTokens;
  let allOutputTokens = first.outputTokens;
  while (!score.pass && rounds < o.repairRounds) {
    rounds++;
    const repair = repairParts(parts, reply.text, score.error ?? '');
    reply = await o.model.call(joinParts(repair), repair);
    inputTokens += reply.inputTokens;
    allOutputTokens += reply.outputTokens;
    score = scoreAnswer({ form: o.form, task: o.task, raw: reply.text });
  }
  return {
    model: o.model.name,
    form: o.form.id,
    task: o.task.id,
    group: o.task.group,
    kind: o.task.kind,
    trial: o.trial,
    firstPass: firstScore.pass,
    firstError: firstScore.error ?? null,
    firstFidelity: firstScore.fidelity,
    finalPass: score.pass,
    repairRounds: rounds,
    fidelity: score.fidelity,
    corruptions: score.corruptions.length,
    corruptionKeys: score.corruptions.map((c) => `${c.kind}:${c.key}`),
    landed: score.landed,
    outputChars: first.text.length,
    outputTokens: first.outputTokens,
    allOutputTokens,
    inputTokens,
    primerChars: o.form.primer.length,
    primerTokens: o.primerTokens,
  };
}
