import { expect, test } from 'bun:test';
import { fakeModel, type PrivateFiles, type Spawn, type SpawnRequest } from 'uttag';
import { fromUttag, ROLE_LINE, systemFor } from './adapter.ts';
import { referenceTasks } from './content/index.ts';
import { formB } from './forms.ts';
import { claudeModel } from './models.ts';
import { joinParts, promptParts } from './prompt.ts';

const parts = promptParts(formB, referenceTasks()[0]!);

test('a call is cold: system is the role line and the primer only, the request is one user message', async () => {
  const fake = fakeModel([{ text: 'answer', usage: { inputTokens: 700, outputTokens: 42 } }]);
  const reply = await fromUttag('m', fake).call(joinParts(parts), parts);
  expect(reply).toEqual({ text: 'answer', inputTokens: 700, outputTokens: 42 });
  expect(fake.requests).toHaveLength(1);
  const r = fake.requests[0]!;
  expect(r.system).toBe(`${ROLE_LINE}\n\n${formB.primer}`);
  expect(r.messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: parts.user }] }]);
  expect(r.tag).toBe('former:b');
  expect(ROLE_LINE).not.toContain('\n');
});

test('the real model runs Claude Code in safe mode, with no tools, and its system file holds only role and primer', async () => {
  const calls: SpawnRequest[] = [];
  const written: string[] = [];
  const spawn: Spawn = async (req) => {
    calls.push(req);
    const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.001, usage: { input_tokens: 900, cache_read_input_tokens: 100, output_tokens: 30 } };
    return { exitCode: 0, stdout: JSON.stringify(result) + '\n', stderr: '' };
  };
  const files: PrivateFiles = { write: async (text) => (written.push(text), { path: '/private/p.txt', remove: async () => {} }) };
  const reply = await fromUttag('haiku', claudeModel('haiku', { spawn, files })).call(joinParts(parts), parts);
  expect(reply).toEqual({ text: 'ok', inputTokens: 1000, outputTokens: 30 });
  expect(written).toEqual([systemFor(formB.primer)]);
  const args = calls[0]!.args;
  expect(args).toContain('--safe-mode');
  expect(args[args.indexOf('--tools') + 1]).toBe('');
  expect(args[args.indexOf('--model') + 1]).toBe('haiku');
  expect(args.join(' ')).not.toContain(parts.user.slice(0, 20));
  expect(calls[0]!.stdin).toContain(JSON.stringify(parts.user).slice(1, 30));
});
