import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from 'bun:test';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { referenceTasks } from './content/index.ts';
import { FORMS } from './forms.ts';
import { runExperiment, type Model, type TrialRecord } from './runner.ts';
import { appendLineToFile, parseJsonLines } from './sink.ts';
import { formatSummary, summarise } from './summary.ts';
import { mistakeModel, perfectModel } from './testing.ts';
import { trialKey } from './plan.ts';
import { doneKeys } from './records.ts';

afterAll(removeTempDirs);

const tasks = referenceTasks();

function memorySink(): { lines: Map<string, string[]>; appendLine: (path: string, line: string) => Promise<void> } {
  const lines = new Map<string, string[]>();
  return { lines, appendLine: async (path, line) => void lines.set(path, [...(lines.get(path) ?? []), line]) };
}

async function run(models: Model[], repairRounds: number, trials = 1) {
  const sink = memorySink();
  const records = await runExperiment({ models, forms: FORMS, tasks, trials, repairRounds, outPath: 'out.jsonl', appendLine: sink.appendLine });
  return { records, lines: sink.lines.get('out.jsonl') ?? [] };
}

const row = (records: TrialRecord[], model: string, form: string, group: string) =>
  summarise(records).find((r) => r.model === model && r.form === form && r.task === group)!;

test('a perfect model passes everything on the first try', async () => {
  const { records, lines } = await run([perfectModel(tasks)], 2, 2);
  expect(records).toHaveLength(3 * 33 * 2);
  expect(lines.map((l) => JSON.parse(l) as unknown)).toEqual(records);
  for (const r of summarise(records)) {
    expect(r).toMatchObject({ firstTryPassRate: 1, meanFidelity: 1, silentCorruptions: 0, meanRepairRounds: 0 });
    expect(r.editLandingRate).toBe(r.task.startsWith('edit') ? 1 : null);
  }
});

test('each kind of mistake shows in its own column', async () => {
  const { records } = await run([mistakeModel(tasks)], 2);
  const m = (form: string, group: string) => row(records, 'mistakes', form, group);
  // Control characters from single backslashes: first try passes, counted as silent.
  expect(m('a', 't1-table')).toMatchObject({ firstTryPassRate: 1, silentCorruptions: 1, meanRepairRounds: 0 });
  expect(m('a', 't1-table').meanFidelity).toBeLessThan(1);
  // Broken JSON: one repair round with the parser's message, then it passes.
  expect(m('a', 't2-graph')).toMatchObject({ firstTryPassRate: 0, meanRepairRounds: 1, meanFidelity: 1 });
  // A dropped sentence: passes, lower fidelity.
  expect(m('a', 't3-scene').firstTryPassRate).toBe(1);
  expect(m('a', 't3-scene').meanFidelity).toBeLessThan(1);
  // Doubled backslashes in line form: silent.
  expect(m('c', 't1-table')).toMatchObject({ firstTryPassRate: 1, silentCorruptions: 1 });
  // An unknown word in line form: repaired from the did-you-mean.
  expect(m('c', 't2-graph')).toMatchObject({ firstTryPassRate: 0, meanRepairRounds: 1, meanFidelity: 1 });
  // A stale index: applies, does not land; a misspelled id: refused, repaired, lands.
  expect(m('a', 'edit-table')).toMatchObject({ firstTryPassRate: 1, editLandingRate: 0.9 });
  expect(m('b', 'edit-table')).toMatchObject({ firstTryPassRate: 0.9, editLandingRate: 1, meanRepairRounds: 0.1 });
  const repaired = records.find((r) => r.form === 'b' && r.task === 'edit-table-1')!;
  expect(repaired.firstError).toBe('op 1: set row:dlb: no row "dlb"; did you mean "dbl"?');
});

test('with no repair rounds a refused answer stays refused', async () => {
  const { records } = await run([mistakeModel(tasks)], 0);
  expect(row(records, 'mistakes', 'c', 't2-graph')).toMatchObject({ firstTryPassRate: 0, meanRepairRounds: 0, meanFidelity: 0 });
  expect(row(records, 'mistakes', 'b', 'edit-table').editLandingRate).toBe(0.9);
});

test('a model that never gets it right stops after two repair rounds', async () => {
  let calls = 0;
  const stubborn: Model = { name: 'stubborn', call: async () => ((calls += 1), { text: 'nonsense', inputTokens: 1, outputTokens: 1 }) };
  const records = await runExperiment({ models: [stubborn], forms: [FORMS[2]!], tasks: [tasks[0]!], trials: 1, repairRounds: 2, outPath: 'x', appendLine: async () => {} });
  expect(calls).toBe(3);
  expect(records[0]).toMatchObject({ finalPass: false, repairRounds: 2, inputTokens: 3 });
});

test('bad trial and repair counts are refused', async () => {
  const base = { models: [], forms: FORMS, tasks, outPath: 'x', appendLine: async () => {} };
  expect(runExperiment({ ...base, trials: 0, repairRounds: 0 })).rejects.toThrow('trials must be');
  expect(runExperiment({ ...base, trials: 1, repairRounds: 3 })).rejects.toThrow('repairRounds must be');
});

test('the summary prints one table: form x task x model', async () => {
  const { records } = await run([perfectModel(tasks), mistakeModel(tasks)], 1);
  const table = formatSummary(summarise(records));
  const lines = table.split('\n');
  expect(lines[0]).toContain('first-try pass');
  expect(lines[0]).toContain('edit landing');
  expect(lines).toHaveLength(2 + 2 * 3 * 6);
  expect(lines.find((l) => l.includes('mistakes') && l.includes('| b ') && l.includes('edit-table'))).toContain('90%');
});

test('the file sink appends JSON lines that read back', async () => {
  const dir = await tempDir('former-');
  try {
    const path = join(dir, 'out.jsonl');
    await appendLineToFile(path, JSON.stringify({ a: 1 }));
    await appendLineToFile(path, JSON.stringify({ a: 2 }));
    expect(parseJsonLines(await readFile(path, 'utf8'))).toEqual([{ a: 1 }, { a: 2 }]);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a resumed run skips finished trials and runs only the rest', async () => {
  const first = await run([perfectModel(tasks)], 0, 2);
  const done = doneKeys(first.records.filter((r) => r.trial === 1));
  let calls = 0;
  const counting: Model = { name: 'perfect', call: async (p, parts) => ((calls += 1), perfectModel(tasks).call(p, parts)) };
  const sink = memorySink();
  const rest = await runExperiment({ models: [counting], forms: FORMS, tasks, trials: 2, repairRounds: 0, outPath: 'o', appendLine: sink.appendLine, done, seed: 4 });
  expect(calls).toBe(3 * 33);
  expect(rest.every((r) => r.trial === 2)).toBe(true);
  expect(done.has(trialKey('perfect', 'a', 't1', 1))).toBe(true);
});

test('a seed shuffles the order the trials run in, the same way each time', async () => {
  const order = async (seed: number) => (await runExperiment({ models: [perfectModel(tasks)], forms: FORMS, tasks, trials: 1, repairRounds: 0, outPath: 'o', appendLine: async () => {}, seed })).map((r) => `${r.form}/${r.task}`);
  const a = await order(1);
  expect(await order(1)).toEqual(a);
  expect(a).not.toEqual(await order(2));
  expect(new Set(a.slice(0, 9).map((k) => k[0]))).not.toEqual(new Set(['a']));
});

test('repairs count their output tokens in allOutputTokens; outputTokens is the first reply', async () => {
  const { records } = await run([mistakeModel(tasks)], 1);
  const r = records.find((x) => x.form === 'a' && x.task === 't2')!;
  expect(r.repairRounds).toBe(1);
  expect(r.allOutputTokens).toBeGreaterThan(r.outputTokens);
});

test('a failing call is skipped or stops the run, as onTrialError says; without it the error ends the run', async () => {
  const boom: Model = { name: 'boom', call: async () => { throw new Error('down'); } };
  const seen: string[] = [];
  const base = { models: [boom], forms: [FORMS[0]!], tasks: tasks.slice(0, 3), trials: 1, repairRounds: 0, outPath: 'o', appendLine: async () => {} };
  expect(await runExperiment({ ...base, onTrialError: (_e, j) => (seen.push(j.task), 'skip') })).toEqual([]);
  expect(seen).toEqual(['t1', 't2', 't3']);
  seen.length = 0;
  await runExperiment({ ...base, onTrialError: (_e, j) => (seen.push(j.task), 'stop') });
  expect(seen).toEqual(['t1']);
  expect(runExperiment(base)).rejects.toThrow('down');
});

test('several trials at once still write every record once', async () => {
  const sink = memorySink();
  const records = await runExperiment({ models: [perfectModel(tasks)], forms: FORMS, tasks, trials: 2, repairRounds: 0, outPath: 'o', appendLine: sink.appendLine, concurrency: 4, seed: 9 });
  expect(records).toHaveLength(3 * 33 * 2);
  expect(new Set(records.map((r) => trialKey(r.model, r.form, r.task, r.trial))).size).toBe(records.length);
  expect(sink.lines.get('o')).toHaveLength(records.length);
});

test('the summary gives tokens per successful view and per landed edit, primer and repairs included', () => {
  const rec = (o: Partial<TrialRecord>): TrialRecord => ({
    model: 'm', form: 'a', task: 'x', group: 'g', kind: 'write', trial: 1, firstPass: true, firstError: null, firstFidelity: 1,
    finalPass: true, repairRounds: 0, fidelity: 1, corruptions: 0, corruptionKeys: [], landed: null, outputChars: 0,
    outputTokens: 10, allOutputTokens: 10, inputTokens: 100, primerChars: 400, primerTokens: 100, ...o,
  });
  const writes = [rec({}), rec({ trial: 2, finalPass: false, allOutputTokens: 30, inputTokens: 260 })];
  const [w] = summarise(writes);
  expect(w).toMatchObject({ tokensPerView: (110 + 290) / 1, tokensPerEdit: null });
  const edits = [rec({ group: 'e', kind: 'edit', landed: true }), rec({ group: 'e', kind: 'edit', landed: false, trial: 2 })];
  expect(summarise(edits)[0]).toMatchObject({ tokensPerView: null, tokensPerEdit: 220 });
  const none = summarise([rec({ group: 'n', kind: 'edit', landed: false })])[0]!;
  expect(none.tokensPerEdit).toBe(Number.POSITIVE_INFINITY);
  const table = formatSummary([w!, none]);
  expect(table.split('\n')[0]).toContain('tokens/view');
  expect(table.split('\n')[0]).toContain('tokens/edit');
  expect(table).toContain('none passed');
  expect(table).toContain('| 400 ');
});
