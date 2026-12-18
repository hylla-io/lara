import type { TrialRecord } from './runner.ts';

export interface SummaryRow {
  model: string;
  form: string;
  task: string;
  trials: number;
  firstTryPassRate: number;
  meanFidelity: number;
  silentCorruptions: number;
  meanOutputTokens: number;
  primerTokens: number;
  meanRepairRounds: number;
  /** Edits only: share whose result equals the expected tree; null for writes. */
  editLandingRate: number | null;
  /**
   * Writes only: every token of every write trial (input with the primer, output, repairs)
   * over the writes that passed. Infinity when none passed; null for edits.
   */
  tokensPerView: number | null;
  /** Edits only: every token of every edit trial over the edits that landed. Infinity when none landed; null for writes. */
  tokensPerEdit: number | null;
}

const total = (r: TrialRecord): number => r.inputTokens + r.allOutputTokens;

/** Tokens spent over successes; null when there are no trials, Infinity when none succeeded. */
function perSuccess(rs: readonly TrialRecord[], success: (r: TrialRecord) => boolean): number | null {
  if (rs.length === 0) return null;
  const wins = rs.filter(success).length;
  return wins === 0 ? Number.POSITIVE_INFINITY : rs.reduce((a, r) => a + total(r), 0) / wins;
}

const mean = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/** One row per model x form x task group, in first-seen order. */
export function summarise(records: readonly TrialRecord[]): SummaryRow[] {
  const groups = new Map<string, TrialRecord[]>();
  for (const r of records) {
    const k = JSON.stringify([r.model, r.form, r.group]);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((rs) => {
    const r0 = rs[0]!;
    const edits = rs.filter((r) => r.kind === 'edit');
    const writes = rs.filter((r) => r.kind === 'write');
    return {
      model: r0.model,
      form: r0.form,
      task: r0.group,
      trials: rs.length,
      firstTryPassRate: mean(rs.map((r) => (r.firstPass ? 1 : 0))),
      meanFidelity: mean(rs.map((r) => r.fidelity)),
      silentCorruptions: rs.filter((r) => r.finalPass && r.corruptions > 0).length,
      meanOutputTokens: mean(rs.map((r) => r.outputTokens)),
      primerTokens: r0.primerTokens,
      meanRepairRounds: mean(rs.map((r) => r.repairRounds)),
      editLandingRate: edits.length === 0 ? null : mean(edits.map((r) => (r.landed ? 1 : 0))),
      tokensPerView: perSuccess(writes, (r) => r.finalPass),
      tokensPerEdit: perSuccess(edits, (r) => r.landed === true),
    };
  });
}

const HEAD = ['model', 'form', 'task', 'n', 'first-try pass', 'fidelity', 'silent corrupt', 'out tokens', 'primer tokens', 'repair rounds', 'edit landing', 'tokens/view', 'tokens/edit'];
const perWin = (x: number | null): string => (x === null ? '-' : Number.isFinite(x) ? x.toFixed(0) : 'none passed');
const pct = (x: number): string => `${Math.round(x * 100)}%`;

/** The one table: form x task x model. */
export function formatSummary(rows: readonly SummaryRow[]): string {
  const cells = rows.map((r) => [
    r.model,
    r.form,
    r.task,
    String(r.trials),
    pct(r.firstTryPassRate),
    r.meanFidelity.toFixed(3),
    String(r.silentCorruptions),
    r.meanOutputTokens.toFixed(1),
    String(r.primerTokens),
    r.meanRepairRounds.toFixed(2),
    r.editLandingRate === null ? '-' : pct(r.editLandingRate),
    perWin(r.tokensPerView),
    perWin(r.tokensPerEdit),
  ]);
  const widths = HEAD.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i]!.length)));
  const line = (c: string[]): string => '| ' + c.map((x, i) => x.padEnd(widths[i]!)).join(' | ') + ' |';
  return [line(HEAD), '|' + widths.map((w) => '-'.repeat(w + 2)).join('|') + '|', ...cells.map(line)].join('\n');
}
