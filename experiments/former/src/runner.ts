import type { Form, FormId } from './forms.ts';
import { buildPrompt, buildRepairPrompt } from './prompt.ts';
import { scoreAnswer } from './score.ts';
import type { Task } from './tasks.ts';

export interface ModelReply {
  text: string;
  inputTokens: number;
  outputTokens: number;
}
export type ModelCall = (prompt: string) => Promise<ModelReply>;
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
  outputTokens: number;
  inputTokens: number;
  primerChars: number;
  primerTokens: number;
}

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
}

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/** Runs every model x form x task x trial in a fixed order and appends each record. */
export async function runExperiment(options: RunOptions): Promise<TrialRecord[]> {
  const { models, forms, tasks, trials, outPath, appendLine } = options;
  if (!Number.isInteger(trials) || trials < 1) throw new Error('trials must be a whole number, 1 or more');
  if (!Number.isInteger(options.repairRounds) || options.repairRounds < 0 || options.repairRounds > 2) {
    throw new Error('repairRounds must be 0, 1 or 2');
  }
  const count = options.countTokens ?? estimateTokens;
  const out: TrialRecord[] = [];
  for (const model of models) {
    for (const form of forms) {
      for (const task of tasks) {
        for (let trial = 1; trial <= trials; trial++) {
          const record = await runTrial({ model, form, task, trial, repairRounds: options.repairRounds, primerTokens: count(form.primer) });
          await appendLine(outPath, JSON.stringify(record));
          out.push(record);
        }
      }
    }
  }
  return out;
}

async function runTrial(o: { model: Model; form: Form; task: Task; trial: number; repairRounds: number; primerTokens: number }): Promise<TrialRecord> {
  const prompt = buildPrompt(o.form, o.task);
  const first = await o.model.call(prompt);
  const firstScore = scoreAnswer({ form: o.form, task: o.task, raw: first.text });
  let score = firstScore;
  let reply = first;
  let rounds = 0;
  let inputTokens = first.inputTokens;
  while (!score.pass && rounds < o.repairRounds) {
    rounds++;
    reply = await o.model.call(buildRepairPrompt(prompt, reply.text, score.error ?? ''));
    inputTokens += reply.inputTokens;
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
    inputTokens,
    primerChars: o.form.primer.length,
    primerTokens: o.primerTokens,
  };
}
