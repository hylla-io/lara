import { sortRows } from '../cli.ts';
import { flatten } from '../fidelity.ts';
import { readRecords } from '../records.ts';
import type { TrialRecord } from '../runner.ts';
import { summarise, type SummaryRow } from '../summary.ts';
import type { Task } from '../tasks.ts';

/** One trial, as the page shows it. */
export interface TrialNote {
  model: string;
  task: string;
  trial: number;
  outputChars: number;
  outputTokens: number;
  /** The reply's own text, only when the results file kept it. */
  raw: string | null;
}
export interface FailNote extends TrialNote {
  /** The checker's message, or what went silently wrong. */
  message: string;
  /** Rejected by the checker, or passed it while wrong. */
  how: 'rejected' | 'silent';
  fixedByRepair: boolean;
}
/** One form and one task group. */
export interface Cell {
  form: string;
  group: string;
  trials: number;
  passed: TrialNote | null;
  failed: FailNote | null;
}
/** A field that passed the checker but holds the wrong text. */
export interface CorruptNote {
  model: string;
  form: string;
  task: string;
  trial: number;
  field: string;
  kind: string;
  /** What the field should hold. */
  expected: string | null;
  /** What it held: the stored reply's text when kept, else rebuilt from the detector's rule. */
  got: string | null;
  rebuilt: boolean;
}
export type Digest =
  | { present: false; reason: string }
  | { present: true; trials: number; models: string[]; cells: Cell[]; corruptions: CorruptNote[]; summary: SummaryRow[]; keepsRaw: boolean };

const rawOf = (r: TrialRecord): string | null => {
  const x = (r as unknown as Record<string, unknown>).raw;
  return typeof x === 'string' ? x : null;
};
const note = (r: TrialRecord): TrialNote => ({ model: r.model, task: r.task, trial: r.trial, outputChars: r.outputChars, outputTokens: r.outputTokens, raw: rawOf(r) });

const ESCAPES: Record<string, string> = { t: '\t', f: '\f', b: '\b', n: '\n', r: '\r' };

/** The text a field holds when a JSON writer put one backslash where two were needed: \t becomes a tab, \f a form feed. */
export const singleEscaped = (s: string): string => s.replace(/\\([tfbnr])/g, (_m, c: string) => ESCAPES[c]!);

function failure(r: TrialRecord): FailNote | null {
  if (!r.firstPass) return { ...note(r), message: r.firstError ?? 'rejected', how: 'rejected', fixedByRepair: r.finalPass };
  if (r.corruptions > 0) return { ...note(r), message: `passed the checker, but these fields are wrong: ${r.corruptionKeys.join(', ')}`, how: 'silent', fixedByRepair: false };
  if (r.landed === false) return { ...note(r), message: 'applied cleanly, but the view after it is not the one asked for', how: 'silent', fixedByRepair: false };
  return null;
}

/** Everything the page shows about a run; pure, from the file's text. */
export function digest(text: string | null, tasks: readonly Task[]): Digest {
  if (text === null) return { present: false, reason: 'No results file was found, so this part has nothing to show.' };
  const read = readRecords(text);
  if (!read.ok) return { present: false, reason: `The results file could not be read: ${read.error}` };
  const rs = read.value;
  if (rs.length === 0) return { present: false, reason: 'The results file is empty.' };
  const groups = [...new Set(tasks.map((t) => t.group))];
  const forms = [...new Set(rs.map((r) => r.form))].sort();
  const cells: Cell[] = [];
  for (const group of groups) {
    for (const form of forms) {
      const here = rs.filter((r) => r.form === form && r.group === group);
      if (here.length === 0) continue;
      const clean = here.find((r) => r.firstPass && r.corruptions === 0 && r.landed !== false && r.fidelity === 1);
      const fails = here.map(failure).filter((f): f is FailNote => f !== null);
      const failed = fails.find((f) => f.how === 'rejected') ?? fails[0] ?? null;
      cells.push({ form, group, trials: here.length, passed: clean ? note(clean) : null, failed });
    }
  }
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const corruptions: CorruptNote[] = rs.flatMap((r) =>
    r.corruptionKeys.map((k) => {
      const [kind = '', field = ''] = k.split(/:(.*)/s);
      const t = byId.get(r.task);
      const want = t ? flatten(t.kind === 'write' ? t.reference : t.expected).get(field) : undefined;
      const expected = typeof want === 'string' ? want : null;
      const got = expected === null ? null : kind === 'double-escape' ? expected.replaceAll('\\', '\\\\') : kind === 'control-char' ? singleEscaped(expected) : null;
      return { model: r.model, form: r.form, task: r.task, trial: r.trial, field, kind, expected, got, rebuilt: true };
    }),
  );
  return {
    present: true,
    trials: rs.length,
    models: [...new Set(rs.map((r) => r.model))],
    cells,
    corruptions,
    summary: sortRows(summarise(rs)),
    keepsRaw: rs.some((r) => rawOf(r) !== null),
  };
}
