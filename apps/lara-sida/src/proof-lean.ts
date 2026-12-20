/**
 * "Check my claim" in proof practice: the claim the learner typed beside a problem whose answer is a proof goes to
 * POST /api/course/lean, which turns it into a Lean statement and has Lean check it and try to decide it (the path a
 * section converted to Lean takes). The answer is said in plain words, one line; the checker's own sentence (what Lean
 * said, or why it did not run) waits behind Details. It needs the Mac: Lean runs there.
 */
import { parseResult } from "./canvas-api.ts";
import { leanWords } from "./canvas-regions.ts";

export const API_COURSE_LEAN = "/api/course/lean";
export const CHECK_WITH_LEAN = "Check my claim";
export const CLAIM_LABEL = "Your claim";
/** The one line under the box, before anything is checked. */
export const CLAIM_HINT = "Write one claim from your proof. Lära checks whether it, or its opposite, can be proved.";
export const NOT_READ = "This could not be read as a claim. Try other words.";
export const NOT_READY = "Checking is not ready yet. Try again in a minute.";
export const NO_LEAN = "Checking is not set up yet.";

export const leanBody = (problem: string, statement: string): string => JSON.stringify({ problem, statement });

/** What a check says: one plain line, and the checker's own words for Details (null when there is nothing more). */
export interface ClaimResult {
  readonly line: string;
  readonly why: string | null;
}

/** The plain line for each of Lean's own sentences; a sentence not here is shown as it is. */
const PLAIN: Readonly<Record<string, string>> = {
  "Lean proved this.": "True: your claim was proved.",
  "Lean shows this is false.": "False: its opposite was proved.",
};

/** The answer to a check: one of the verdicts, or why there is none. away: inside Zephium with the Mac not answering. */
export function claimResult(status: number | null, body: unknown, needsMac: string, away: boolean): ClaimResult {
  if (status === null) return away ? { line: needsMac, why: null } : { line: "Checking could not be reached. Try again in a minute.", why: null };
  if (status === 200) {
    const b = (typeof body === "object" && body !== null ? body : {}) as { lean?: unknown; note?: unknown };
    const result = parseResult({ kind: "lean", lean: b.lean, ...(typeof b.note === "string" ? { note: b.note } : {}) });
    const lean = result?.lean;
    if (lean === undefined) return { line: NOT_READY, why: "Not checked by Lean." };
    const words = leanWords(lean, result?.note);
    if (lean.checked === "not-run") return { line: NOT_READY, why: words };
    if (lean.checked === "no") return { line: NOT_READ, why: words };
    if (lean.truth?.verdict === "unknown") return { line: "Not decided: neither your claim nor its opposite could be proved.", why: words };
    if (lean.truth === undefined) return { line: "Your claim was read, but not decided.", why: words };
    return { line: PLAIN[words] ?? words, why: words };
  }
  if (status === 422) return { line: NOT_READ, why: null };
  if (status === 503) return { line: NO_LEAN, why: "Lean is not set up on your Mac." };
  return { line: "Checking did not work just now. Try again in a minute.", why: "Lean's service answered " + status + "." };
}
