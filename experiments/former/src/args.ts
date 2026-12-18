import { fail, ok, type Result } from './result.ts';

export interface RunArgs {
  command: 'run';
  out: string;
  trials: number;
  /** A JSON file path or a comma list of built-in names. */
  models: string;
  forms: string[];
  /** Task ids or group names; empty means every task. */
  tasks: string[];
  seed: number;
  capUsd: number;
  repairRounds: number;
  jobs: number;
  dryRun: boolean;
}
export interface ReportArgs {
  command: 'report';
  in: string;
}
export type Args = RunArgs | ReportArgs;

export const USAGE = `Usage:
  bun experiments/former/src/cli.ts run --out FILE [--trials 10] [--models haiku,sonnet | FILE.json]
      [--forms A,B,C] [--tasks t1,edit-table,...] [--seed 1] [--cap-usd 5] [--repair-rounds 2] [--jobs 1] [--dry-run]
  bun experiments/former/src/cli.ts report --in FILE`;

const RUN_FLAGS = ['--out', '--trials', '--models', '--forms', '--tasks', '--seed', '--cap-usd', '--repair-rounds', '--jobs'];

function whole(v: string, name: string, min: number, max: number): Result<number> {
  const n = Number(v);
  return /^-?\d+$/.test(v) && n >= min && n <= max ? ok(n) : fail(`${name} must be a whole number from ${min} to ${max}, got "${v}"`);
}

function flags(argv: readonly string[], known: readonly string[], bare: readonly string[]): Result<Map<string, string>> {
  const m = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (bare.includes(a)) {
      m.set(a, 'true');
      continue;
    }
    if (!known.includes(a)) return fail(`unknown argument "${a}"`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) return fail(`${a} needs a value`);
    if (m.has(a)) return fail(`${a} is given twice`);
    m.set(a, v);
    i++;
  }
  return ok(m);
}

const list = (v: string | undefined): string[] => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Reads the command line into plain data; every mistake comes back as a message. */
export function parseArgs(argv: readonly string[]): Result<Args> {
  const [command, ...rest] = argv;
  if (command === 'report') {
    const f = flags(rest, ['--in'], []);
    if (!f.ok) return f;
    const input = f.value.get('--in');
    return input ? ok({ command: 'report', in: input }) : fail('report needs --in FILE');
  }
  if (command !== 'run') return fail(command === undefined ? 'name a command: run or report' : `unknown command "${command}"`);
  const f = flags(rest, RUN_FLAGS, ['--dry-run']);
  if (!f.ok) return f;
  const g = (k: string): string | undefined => f.value.get(k);
  const out = g('--out');
  if (!out) return fail('run needs --out FILE');
  const trials = whole(g('--trials') ?? '10', '--trials', 1, 1000);
  const seed = whole(g('--seed') ?? '1', '--seed', 0, 2 ** 32 - 1);
  const rounds = whole(g('--repair-rounds') ?? '2', '--repair-rounds', 0, 2);
  const jobs = whole(g('--jobs') ?? '1', '--jobs', 1, 8);
  if (!trials.ok) return trials;
  if (!seed.ok) return seed;
  if (!rounds.ok) return rounds;
  if (!jobs.ok) return jobs;
  const capText = g('--cap-usd') ?? '5';
  const capUsd = Number(capText);
  if (!/^\d+(\.\d+)?$/.test(capText) || !(capUsd > 0)) return fail(`--cap-usd must be a number above 0, got "${capText}"`);
  const forms = list(g('--forms') ?? 'A,B,C').map((s) => s.toLowerCase());
  const badForm = forms.find((x) => !['a', 'b', 'c'].includes(x));
  if (badForm !== undefined || forms.length === 0) return fail(`--forms takes A, B and C, got "${g('--forms')}"`);
  if (new Set(forms).size !== forms.length) return fail('--forms names a form twice');
  return ok({
    command: 'run',
    out,
    trials: trials.value,
    models: g('--models') ?? 'haiku,sonnet',
    forms,
    tasks: list(g('--tasks')),
    seed: seed.value,
    capUsd,
    repairRounds: rounds.value,
    jobs: jobs.value,
    dryRun: f.value.has('--dry-run'),
  });
}
