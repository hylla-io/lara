/**
 * "Let it think": whether a chat job's model may think before it answers (OpenRouter's reasoning field, uttag's
 * Request.reasoning). Off for reading and fixing, where a thinking model can spend its whole allowance thinking
 * and write nothing; on for the tutor, the agent and explainers. The words of what thinking costs come from the
 * owner's two real measurements of one reading, not from a guess. Pure; no dependency.
 */

/** The jobs a chat model does, which take "Let it think". */
export const THINK_JOBS: readonly string[] = ["read", "tutor", "explainer", "agent", "fix"];

/** Each job's default when the person has not chosen. */
export const THINK_DEFAULT: Readonly<Record<string, boolean>> = { read: false, fix: false, tutor: true, explainer: true, agent: true };

/** Whether the job thinks: the person's choice, else its default (false for a job that takes no choice). */
export function thinks(job: string, choice: { readonly think?: boolean } | undefined): boolean {
  if (!THINK_JOBS.includes(job)) return false;
  return choice?.think ?? THINK_DEFAULT[job] ?? false;
}

/**
 * One page read once by deepseek/deepseek-v4.1-flash through Wafer (2026-12): thinking off answered in 221 tokens
 * for $0.00016 in about 2 s; thinking on spent 4000 tokens thinking and wrote nothing for $0.0019, and with room for
 * 16,000 it answered after 7,032 thinking tokens for $0.0035.
 */
export const THINK_MEASURED = { offUsd: 0.00016, onUsd: [0.0019, 0.0035] } as const;

/** How many times more a reading cost with thinking on, low and high, from THINK_MEASURED. */
export function thinkFactor(m: { readonly offUsd: number; readonly onUsd: readonly number[] } = THINK_MEASURED): { low: number; high: number } {
  const factors = m.onUsd.map((u) => Math.round(u / m.offUsd));
  return { low: Math.min(...factors), high: Math.max(...factors) };
}

/** What thinking does to cost and time, as a row's price line says it when thinking is on. */
export function thinkWords(): string {
  const f = thinkFactor();
  return "Thinking is on: slower, and it can cost " + f.low + " to " + f.high + " times more for a reading (measured once on one page).";
}
