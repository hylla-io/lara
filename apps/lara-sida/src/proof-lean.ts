/**
 * "Check with Lean" in proof practice: the claim the learner typed beside a problem whose answer is a proof goes to
 * POST /api/course/lean, which turns it into a Lean statement and has Lean check it and try to decide it (the path a
 * section converted to Lean takes). The answer is said in the same sentences a section's Lean card says. It needs the
 * Mac: Lean runs there.
 */
import { parseResult } from "./canvas-api.ts";
import { leanWords } from "./canvas-regions.ts";

export const API_COURSE_LEAN = "/api/course/lean";
export const CHECK_WITH_LEAN = "Check with Lean";
export const CLAIM_LABEL = "Your claim";
/** The one line under the box, before anything is checked. */
export const CLAIM_HINT = "Write a claim from your proof. Lean on your Mac says whether it can prove it, or its opposite.";
export const NOT_READ = "This could not be read as a claim. Try other words.";
export const NO_LEAN = "Lean is not set up on your Mac.";

export const leanBody = (problem: string, statement: string): string => JSON.stringify({ problem, statement });

/** The sentence for an answer: one of the four Lean verdicts, or why there is none. away: inside Zephium with the Mac not answering. */
export function claimLine(status: number | null, body: unknown, needsMac: string, away: boolean): string {
  if (status === null) return away ? needsMac : "Lean could not be reached. Try again in a moment.";
  if (status === 200) {
    const b = (typeof body === "object" && body !== null ? body : {}) as { lean?: unknown; note?: unknown };
    const result = parseResult({ kind: "lean", lean: b.lean, ...(typeof b.note === "string" ? { note: b.note } : {}) });
    return result?.lean ? leanWords(result.lean, result.note) : "Not checked by Lean.";
  }
  if (status === 422) return NOT_READ;
  if (status === 503) return NO_LEAN;
  return "Lean could not check this just now (" + status + "). Try again in a moment.";
}
