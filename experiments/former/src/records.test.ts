import { expect, test } from 'bun:test';
import { doneKeys, readRecords } from './records.ts';
import { trialKey } from './plan.ts';

const good = { model: 'm', form: 'a', task: 't1', group: 'g', kind: 'write', trial: 1, firstPass: true, firstError: null, firstFidelity: 1, finalPass: true, repairRounds: 0, fidelity: 1, corruptions: 0, corruptionKeys: [], landed: null, outputChars: 3, outputTokens: 1, inputTokens: 9, primerChars: 4, primerTokens: 1 };

test('records read back, and a record from before allOutputTokens takes its first-reply count', () => {
  const r = readRecords(JSON.stringify(good) + '\n\n' + JSON.stringify({ ...good, trial: 2, allOutputTokens: 5 }) + '\n');
  expect(r.ok && r.value.map((x) => x.allOutputTokens)).toEqual([1, 5]);
  expect(r.ok && [...doneKeys(r.value)]).toEqual([trialKey('m', 'a', 't1', 1), trialKey('m', 'a', 't1', 2)]);
});

test('a bad line is named by its number', () => {
  expect(readRecords(JSON.stringify(good) + '\n{oops')).toEqual({ ok: false, error: 'line 2: not JSON' });
  expect(readRecords('[1]')).toEqual({ ok: false, error: 'line 1: not a trial record' });
  expect(readRecords(JSON.stringify({ ...good, trial: '1' }))).toEqual({ ok: false, error: 'line 1: field "trial" is missing or of the wrong type' });
  expect(readRecords('')).toEqual({ ok: true, value: [] });
});
