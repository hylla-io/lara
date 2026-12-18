import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { referenceTasks } from './content/index.ts';
import { FORMS } from './forms.ts';
import { runExperiment, type Model, type TrialRecord } from './runner.ts';
import { appendLineToFile, parseJsonLines } from './sink.ts';
import { formatSummary, summarise } from './summary.ts';
import { mistakeModel, perfectModel } from './testing.ts';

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
  const dir = await mkdtemp(join(tmpdir(), 'former-'));
  try {
    const path = join(dir, 'out.jsonl');
    await appendLineToFile(path, JSON.stringify({ a: 1 }));
    await appendLineToFile(path, JSON.stringify({ a: 2 }));
    expect(parseJsonLines(await readFile(path, 'utf8'))).toEqual([{ a: 1 }, { a: 2 }]);
  } finally {
    await rm(dir, { recursive: true });
  }
});
