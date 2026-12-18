import { trialKey } from './plan.ts';
import { fail, ok, type Result } from './result.ts';
import type { TrialRecord } from './runner.ts';

const NUMBERS = ['trial', 'firstFidelity', 'repairRounds', 'fidelity', 'corruptions', 'outputChars', 'outputTokens', 'inputTokens', 'primerChars', 'primerTokens'] as const;
const STRINGS = ['model', 'form', 'task', 'group', 'kind'] as const;

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Reads a results file back; a line that is not a trial record is named by its number. */
export function readRecords(text: string): Result<TrialRecord[]> {
  const out: TrialRecord[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line === '') continue;
    let x: unknown;
    try {
      x = JSON.parse(line);
    } catch {
      return fail(`line ${i + 1}: not JSON`);
    }
    if (!isRecord(x)) return fail(`line ${i + 1}: not a trial record`);
    const bad =
      STRINGS.find((k) => typeof x[k] !== 'string') ??
      NUMBERS.find((k) => typeof x[k] !== 'number') ??
      (['firstPass', 'finalPass'] as const).find((k) => typeof x[k] !== 'boolean');
    if (bad !== undefined) return fail(`line ${i + 1}: field "${bad}" is missing or of the wrong type`);
    const allOutputTokens = typeof x.allOutputTokens === 'number' ? x.allOutputTokens : (x.outputTokens as number);
    out.push({ ...(x as unknown as TrialRecord), allOutputTokens });
  }
  return ok(out);
}

/** The keys of finished trials, for resuming. */
export const doneKeys = (records: readonly TrialRecord[]): Set<string> =>
  new Set(records.map((r) => trialKey(r.model, r.form, r.task, r.trial)));
