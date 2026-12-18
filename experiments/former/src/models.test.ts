import { expect, test } from 'bun:test';
import { fakeModel, isModelError, memoryLedger, totalByTag } from 'uttag';
import { referenceTasks } from './content/index.ts';
import { formA } from './forms.ts';
import { BUILT_IN_MODELS, estimateCostUsd, GUESSED_OUTPUT_TOKENS, ledgerPathFor, limitedModels, parseModelSpecs } from './models.ts';
import { joinParts, promptParts } from './prompt.ts';

const parts = promptParts(formA, referenceTasks()[0]!);

test('models come from a comma list of built-in names or a JSON file', () => {
  expect(parseModelSpecs('haiku, sonnet', false)).toEqual({ ok: true, value: [BUILT_IN_MODELS.haiku!, BUILT_IN_MODELS.sonnet!] });
  const json = JSON.stringify(['haiku', { name: 'opus-x', model: 'opus', inputUsdPerMTok: 5, outputUsdPerMTok: 25 }]);
  expect(parseModelSpecs(json, true)).toEqual({ ok: true, value: [BUILT_IN_MODELS.haiku!, { name: 'opus-x', model: 'opus', inputUsdPerMTok: 5, outputUsdPerMTok: 25 }] });
  expect(parseModelSpecs('gpt', false)).toEqual({ ok: false, error: 'model 1: no built-in model "gpt"; built in: haiku, sonnet' });
  expect(parseModelSpecs('haiku,haiku', false)).toEqual({ ok: false, error: 'model "haiku" is named twice' });
  expect(parseModelSpecs('{', true)).toEqual({ ok: false, error: 'the models file is not JSON' });
  expect(parseModelSpecs('[{"name":"x","model":"y","inputUsdPerMTok":0,"outputUsdPerMTok":1}]', true)).toEqual({ ok: false, error: 'model 1: "inputUsdPerMTok" must be a number above 0' });
  expect(parseModelSpecs('', false)).toEqual({ ok: false, error: 'name at least one model' });
});

test('the cost guess counts the whole request at the input price and a fixed output', () => {
  const spec = BUILT_IN_MODELS.sonnet!;
  const usd = estimateCostUsd(spec, { system: 'x'.repeat(4000), messages: [{ role: 'user', parts: [{ type: 'text', text: 'y'.repeat(400) }] }] });
  expect(usd).toBeCloseTo((1100 * 3 + GUESSED_OUTPUT_TOKENS * 15) / 1e6, 12);
});

test('the ledger sits beside the results file', () => {
  expect(ledgerPathFor('/tmp/x/run.jsonl')).toBe('/tmp/x/run.jsonl.ledger.jsonl');
});

test('every call is recorded with its form tag, and a call past the cap is refused before it is sent', async () => {
  const ledger = memoryLedger();
  const fake = fakeModel([{ text: 'a', provider: 'claude-code', usage: { inputTokens: 10, outputTokens: 2, costUsd: 0.01 } }], { id: 'claude-code:haiku' });
  const [m] = limitedModels([{ spec: BUILT_IN_MODELS.haiku!, base: fake }], { ledger, capUsd: 0.015, now: () => 1, onLedgerError: () => {}, provider: 'claude-code' });
  expect(await m!.call(joinParts(parts), parts)).toEqual({ text: 'a', inputTokens: 10, outputTokens: 2 });
  const refused = await m!.call(joinParts(parts), parts).catch((e: unknown) => e);
  expect(isModelError(refused, 'refused-by-limits')).toBe(true);
  expect(fake.requests).toHaveLength(1);
  expect(totalByTag(await ledger.entries())['former:a']).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 2, costUsd: 0.01 });
});

test('a reply from another provider is refused', async () => {
  const fake = fakeModel([{ text: 'a', provider: 'elsewhere' }], { id: 'claude-code:haiku' });
  const [m] = limitedModels([{ spec: BUILT_IN_MODELS.haiku!, base: fake }], { ledger: memoryLedger(), capUsd: 1, now: () => 1, onLedgerError: () => {}, provider: 'claude-code' });
  const e = await m!.call(joinParts(parts), parts).catch((x: unknown) => x);
  expect(isModelError(e, 'provider-not-allowed')).toBe(true);
});
