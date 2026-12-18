import { isModelError, totalByTag, type LedgerFile, type Model as UttagModel } from 'uttag';
import { parseArgs, USAGE, type RunArgs } from './args.ts';
import { referenceTasks } from './content/index.ts';
import { FORMS, type Form } from './forms.ts';
import { claudeModel, fileLedger, limitedModels, parseModelSpecs, type ModelSpec } from './models.ts';
import { doneKeys, readRecords } from './records.ts';
import { fail, ok, type Result } from './result.ts';
import { estimateTokens, runExperiment } from './runner.ts';
import { scriptedUttagModel } from './scripted.ts';
import { appendLineToFile } from './sink.ts';
import { formatSummary, summarise, type SummaryRow } from './summary.ts';
import type { Task } from './tasks.ts';

/** Every edge the command line touches, so tests pass fakes. */
export interface CliDeps {
  /** A file's text, or null when it does not exist. */
  readText(path: string): Promise<string | null>;
  appendLine(path: string, line: string): Promise<void>;
  print(text: string): void;
  printError(text: string): void;
  now(): number;
  /** A real model by Claude Code alias; never called in a dry run. */
  claude(model: string): UttagModel;
  ledgerFile?: LedgerFile;
}

/** Stops the run after this many failed calls in a row, so a broken login does not loop. */
const MAX_FAILURES_IN_A_ROW = 3;

const DRY_SPEC = (name: string): ModelSpec => ({ name, model: name, inputUsdPerMTok: 1, outputUsdPerMTok: 5 });

export function selectTasks(all: readonly Task[], names: readonly string[]): Result<Task[]> {
  if (names.length === 0) return ok([...all]);
  const unknown = names.find((n) => !all.some((t) => t.id === n || t.group === n));
  if (unknown !== undefined) return fail(`no task or task group "${unknown}"; groups: ${[...new Set(all.map((t) => t.group))].join(', ')}`);
  return ok(all.filter((t) => names.includes(t.id) || names.includes(t.group)));
}

export const primerSizes = (forms: readonly Form[] = FORMS): string =>
  'primer sizes, characters / 4: ' + forms.map((f) => `${f.id.toUpperCase()} ${estimateTokens(f.primer)}`).join(', ');

async function spendLines(path: string, deps: CliDeps): Promise<string[]> {
  const totals = totalByTag(await fileLedger(path, deps.ledgerFile).entries());
  return Object.entries(totals).map(
    ([tag, t]) => `spend ${tag || '(untagged)'}: ${t.calls} calls, ${t.inputTokens} in, ${t.outputTokens} out, $${t.costUsd.toFixed(4)}${t.unknownCostCalls > 0 ? ` (${t.unknownCostCalls} of unknown cost)` : ''}`,
  );
}

const GROUPS = [...new Set(referenceTasks().map((t) => t.group))];

/** Rows by model, then task group in reference order, then form; a shuffled run is read in that order. */
export const sortRows = (rows: readonly SummaryRow[]): SummaryRow[] =>
  [...rows].sort((a, b) => a.model.localeCompare(b.model) || GROUPS.indexOf(a.task) - GROUPS.indexOf(b.task) || a.form.localeCompare(b.form));

async function report(path: string, deps: CliDeps): Promise<number> {
  const text = await deps.readText(path);
  if (text === null) {
    deps.printError(`no results file at ${path}`);
    return 1;
  }
  const records = readRecords(text);
  if (!records.ok) {
    deps.printError(`${path}: ${records.error}`);
    return 1;
  }
  deps.print([formatSummary(sortRows(summarise(records.value))), '', primerSizes(), ...(await spendLines(path, deps))].join('\n'));
  return 0;
}

async function specsFor(a: RunArgs, deps: CliDeps): Promise<Result<ModelSpec[]>> {
  if (!a.models.endsWith('.json')) return parseModelSpecs(a.models, false);
  const text = await deps.readText(a.models);
  return text === null ? fail(`no models file at ${a.models}`) : parseModelSpecs(text, true);
}

async function run(a: RunArgs, deps: CliDeps): Promise<number> {
  const forms = a.forms.map((id) => FORMS.find((f) => f.id === id)!);
  const tasks = selectTasks(referenceTasks(), a.tasks);
  const specs = a.dryRun ? ok(['perfect', 'mistakes'].map(DRY_SPEC)) : await specsFor(a, deps);
  const before = readRecords((await deps.readText(a.out)) ?? '');
  for (const r of [tasks, specs, before]) {
    if (!r.ok) {
      deps.printError(r === before ? `${a.out}: ${r.error}` : r.error);
      return 2;
    }
  }
  if (!tasks.ok || !specs.ok || !before.ok) return 2;
  const bases = specs.value.map((spec) => ({
    spec,
    base: a.dryRun ? scriptedUttagModel(spec.name as 'perfect' | 'mistakes', tasks.value) : deps.claude(spec.model),
  }));
  const models = limitedModels(bases, {
    ledger: fileLedger(a.out, deps.ledgerFile),
    capUsd: a.capUsd,
    now: deps.now,
    onLedgerError: () => deps.printError('the ledger could not record a call'),
    provider: a.dryRun ? 'scripted' : 'claude-code',
  });
  let stopReason: string | null = null;
  let bug: { error: unknown } | null = null;
  let failuresInARow = 0;
  await runExperiment({
    models,
    forms,
    tasks: tasks.value,
    trials: a.trials,
    repairRounds: a.repairRounds,
    outPath: a.out,
    seed: a.seed,
    concurrency: a.jobs,
    done: doneKeys(before.value),
    appendLine: async (path, line) => {
      failuresInARow = 0;
      await deps.appendLine(path, line);
    },
    onTrialError: (error, job) => {
      if (isModelError(error, 'refused-by-limits')) {
        stopReason = `stopped: the cap of $${a.capUsd} would be passed`;
        return 'stop';
      }
      if (!isModelError(error)) {
        bug ??= { error };
        return 'stop';
      }
      deps.printError(`${job.model} form ${job.form} ${job.task} trial ${job.trial}: ${error.kind}: ${error.message}`);
      failuresInARow++;
      if (failuresInARow < MAX_FAILURES_IN_A_ROW) return 'skip';
      stopReason = `stopped: ${MAX_FAILURES_IN_A_ROW} calls failed in a row`;
      return 'stop';
    },
  });
  if (bug) throw (bug as { error: unknown }).error;
  const code = await report(a.out, deps);
  if (stopReason !== null) deps.printError(`${stopReason}; run the same command again to resume`);
  return stopReason !== null ? 3 : code;
}

/** The command line: run, or report. Returns the exit code. */
export async function main(argv: readonly string[], deps: CliDeps): Promise<number> {
  const a = parseArgs(argv);
  if (!a.ok) {
    deps.printError(`${a.error}\n${USAGE}`);
    return 2;
  }
  return a.value.command === 'report' ? report(a.value.in, deps) : run(a.value, deps);
}

if (import.meta.main) {
  const deps: CliDeps = {
    readText: async (path) => {
      const f = Bun.file(path);
      return (await f.exists()) ? f.text() : null;
    },
    appendLine: appendLineToFile,
    print: (text) => console.log(text),
    printError: (text) => console.error(text),
    now: () => Date.now(),
    claude: (model) => claudeModel(model),
  };
  process.exitCode = await main(Bun.argv.slice(2), deps);
}
