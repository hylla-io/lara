import { expect, test } from 'bun:test';
import { ModelError, type LedgerFile, type Model as UttagModel } from 'uttag';
import { main, selectTasks, type CliDeps } from './cli.ts';
import { referenceTasks } from './content/index.ts';
import { requestText } from './scripted.ts';
import { scriptedAnswer } from './testing.ts';

/** Files in memory, a fixed clock and captured output: no disk, no model, no process. */
function fakeDeps(claude: (model: string) => UttagModel = () => { throw new Error('no real model in this test'); }) {
  const files = new Map<string, string>();
  const out: string[] = [];
  const err: string[] = [];
  const claudeCalls: string[] = [];
  const ledgerFile: LedgerFile = {
    append: async (path, text) => void files.set(path, (files.get(path) ?? '') + text),
    read: async (path) => files.get(path) ?? null,
  };
  const deps: CliDeps = {
    readText: async (path) => files.get(path) ?? null,
    appendLine: async (path, line) => void files.set(path, (files.get(path) ?? '') + line + '\n'),
    print: (t) => void out.push(t),
    printError: (t) => void err.push(t),
    now: () => 1_000,
    claude: (m) => (claudeCalls.push(m), claude(m)),
    ledgerFile,
  };
  const lines = (path: string) => (files.get(path) ?? '').split('\n').filter(Boolean);
  return { deps, files, out, err, claudeCalls, lines };
}

const tasks = referenceTasks();

test('a dry run goes the whole path with the scripted models: limits, ledger, records, summary', async () => {
  const f = fakeDeps();
  const code = await main(['run', '--out', 'r.jsonl', '--trials', '2', '--dry-run', '--seed', '5'], f.deps);
  expect({ code, err: f.err }).toEqual({ code: 0, err: [] });
  expect(f.claudeCalls).toEqual([]);
  expect(f.lines('r.jsonl')).toHaveLength(2 * 3 * 33 * 2);
  const ledger = f.lines('r.jsonl.ledger.jsonl').map((l) => JSON.parse(l) as { tag: string; outcome: string });
  expect(ledger.every((e) => e.outcome === 'ok' && e.tag.startsWith('former:'))).toBe(true);
  expect(ledger.length).toBeGreaterThan(2 * 3 * 33 * 2);
  const printed = f.out.join('\n');
  expect(printed).toContain('tokens/view');
  expect(printed).toMatch(/\| mistakes \| b +\| edit-table/);
  expect(printed).toContain('primer sizes, characters / 4: A ');
  expect(printed).toContain('spend former:c:');
  const rows = printed.split('\n').filter((l) => l.startsWith('| mistakes')).map((l) => l.split('|').slice(2, 4).map((s) => s.trim()).join(' '));
  expect(rows.slice(0, 4)).toEqual(['a t1-table', 'b t1-table', 'c t1-table', 'a t2-graph']);
});

test('a stopped run resumes without repeating finished trials', async () => {
  const f = fakeDeps();
  await main(['run', '--out', 'r', '--trials', '1', '--dry-run', '--tasks', 't1,edit-scene'], f.deps);
  const all = f.lines('r');
  expect(all).toHaveLength(2 * 3 * 11);
  f.files.set('r', all.slice(0, 20).join('\n') + '\n');
  const ledgerBefore = f.lines('r.ledger.jsonl').length;
  expect(await main(['run', '--out', 'r', '--trials', '1', '--dry-run', '--tasks', 't1,edit-scene'], f.deps)).toBe(0);
  const after = f.lines('r');
  expect(after).toHaveLength(all.length);
  expect(after.slice(0, 20)).toEqual(all.slice(0, 20));
  expect(new Set(after.map((l) => { const r = JSON.parse(l) as { model: string; form: string; task: string }; return `${r.model}/${r.form}/${r.task}`; })).size).toBe(all.length);
  expect(f.lines('r.ledger.jsonl').length - ledgerBefore).toBeLessThan(ledgerBefore);
});

test('the cap stops the run before a call that would pass it', async () => {
  const f = fakeDeps();
  expect(await main(['run', '--out', 'r', '--dry-run', '--cap-usd', '0.001'], f.deps)).toBe(3);
  expect(f.lines('r')).toEqual([]);
  expect(f.err.join('\n')).toContain('stopped: the cap of $0.001 would be passed; run the same command again to resume');
});

test('a real run builds haiku and sonnet from Claude Code by default', async () => {
  const real = (model: string): UttagModel => ({
    id: `claude-code:${model}`,
    async complete(request) {
      const text = scriptedAnswer('perfect', requestText(request), tasks);
      return { text, usage: { inputTokens: 500, outputTokens: 50, costUsd: 0.0001 }, model, provider: 'claude-code' };
    },
  });
  const f = fakeDeps(real);
  expect(await main(['run', '--out', 'r', '--trials', '1', '--tasks', 't2', '--forms', 'C'], f.deps)).toBe(0);
  expect(f.claudeCalls).toEqual(['haiku', 'sonnet']);
  expect(f.lines('r').map((l) => (JSON.parse(l) as { model: string; inputTokens: number }).model).sort()).toEqual(['haiku', 'sonnet']);
  expect(f.out.join('\n')).toContain('| 550 ');
});

test('calls that keep failing stop the run after three in a row; the error kind is shown, not its detail', async () => {
  const broken = (model: string): UttagModel => ({
    id: `claude-code:${model}`,
    complete: async () => { throw new ModelError({ kind: 'provider-error', message: 'claude ended with an error', detail: 'SECRET DETAIL' }); },
  });
  const f = fakeDeps(broken);
  expect(await main(['run', '--out', 'r', '--models', 'haiku'], f.deps)).toBe(3);
  const errors = f.err.join('\n');
  expect(errors.match(/provider-error/g)).toHaveLength(3);
  expect(errors).toContain('stopped: 3 calls failed in a row');
  expect(errors).not.toContain('SECRET');
});

test('report prints the table of a results file, and says when there is none', async () => {
  const f = fakeDeps();
  await main(['run', '--out', 'r', '--trials', '1', '--dry-run', '--tasks', 't3'], f.deps);
  f.out.length = 0;
  expect(await main(['report', '--in', 'r'], f.deps)).toBe(0);
  expect(f.out.join('\n')).toContain('t3-scene');
  expect(await main(['report', '--in', 'nope'], f.deps)).toBe(1);
  expect(f.err).toEqual(['no results file at nope']);
});

test('bad arguments print the usage', async () => {
  const f = fakeDeps();
  expect(await main(['run'], f.deps)).toBe(2);
  expect(f.err[0]).toStartWith('run needs --out FILE\nUsage:');
  expect(await main(['run', '--out', 'r', '--tasks', 'nope'], f.deps)).toBe(2);
  expect(f.err[1]).toStartWith('no task or task group "nope"');
});

test('tasks are chosen by id or group', () => {
  const r = selectTasks(tasks, ['t1', 'edit-graph']);
  expect(r.ok && r.value.map((t) => t.id)).toEqual(['t1', ...Array.from({ length: 10 }, (_, i) => `edit-graph-${i + 1}`)]);
});
