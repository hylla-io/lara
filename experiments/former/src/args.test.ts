import { expect, test } from 'bun:test';
import { parseArgs } from './args.ts';

test('run takes its defaults: 10 trials, haiku and sonnet, all forms, seed 1, a $5 cap', () => {
  expect(parseArgs(['run', '--out', 'r.jsonl'])).toEqual({
    ok: true,
    value: { command: 'run', out: 'r.jsonl', trials: 10, models: 'haiku,sonnet', forms: ['a', 'b', 'c'], tasks: [], seed: 1, capUsd: 5, repairRounds: 2, jobs: 1, dryRun: false },
  });
});

test('run reads every flag', () => {
  const r = parseArgs(['run', '--out', 'o', '--trials', '3', '--models', 'm.json', '--forms', 'C,a', '--tasks', 't1,edit-table', '--seed', '7', '--cap-usd', '0.5', '--repair-rounds', '1', '--jobs', '2', '--dry-run']);
  expect(r).toEqual({ ok: true, value: { command: 'run', out: 'o', trials: 3, models: 'm.json', forms: ['c', 'a'], tasks: ['t1', 'edit-table'], seed: 7, capUsd: 0.5, repairRounds: 1, jobs: 2, dryRun: true } });
});

test('report takes --in', () => {
  expect(parseArgs(['report', '--in', 'r.jsonl'])).toEqual({ ok: true, value: { command: 'report', in: 'r.jsonl' } });
});

test('mistakes are named', () => {
  const err = (argv: string[]) => {
    const r = parseArgs(argv);
    return r.ok ? null : r.error;
  };
  expect(err([])).toBe('name a command: run or report');
  expect(err(['go'])).toBe('unknown command "go"');
  expect(err(['run'])).toBe('run needs --out FILE');
  expect(err(['run', '--out'])).toBe('--out needs a value');
  expect(err(['run', '--out', 'o', '--trials', '0'])).toBe('--trials must be a whole number from 1 to 1000, got "0"');
  expect(err(['run', '--out', 'o', '--cap-usd', '-1'])).toBe('--cap-usd must be a number above 0, got "-1"');
  expect(err(['run', '--out', 'o', '--forms', 'A,D'])).toBe('--forms takes A, B and C, got "A,D"');
  expect(err(['run', '--out', 'o', '--forms', 'A,a'])).toBe('--forms names a form twice');
  expect(err(['run', '--out', 'o', '--repair-rounds', '3'])).toBe('--repair-rounds must be a whole number from 0 to 2, got "3"');
  expect(err(['run', '--out', 'o', '--wat', '1'])).toBe('unknown argument "--wat"');
  expect(err(['run', '--out', 'o', '--out', 'p'])).toBe('--out is given twice');
  expect(err(['report'])).toBe('report needs --in FILE');
});
