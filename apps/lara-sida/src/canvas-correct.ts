/**
 * Corrections that teach: when the person fixes a section's text or LaTeX, the page asks once,
 * beside the editor and without blocking, whether the reader erred or the work changed. Only an
 * answer is sent; no answer sends no reason, so nothing is guessed for the person.
 */
import type { Region, RegionResult } from "./canvas-api.ts";

export type CorrectionReason = "misread" | "my-change";

export const REASON_CHOICES: readonly { readonly reason: CorrectionReason; readonly label: string }[] = [
  { reason: "misread", label: "The reader erred" },
  { reason: "my-change", label: "My work changed" },
];

/**
 * Whether the question is asked: the region was read from ink (a typed text block has no reader to
 * teach) and the correction changes its text or its LaTeX, as the server counts a correction.
 */
export function asksWhy(region: Pick<Region, "strokeIds">, before: RegionResult, after: RegionResult): boolean {
  if (region.strokeIds.length === 0) return false;
  return before.text !== after.text || before.latex !== after.latex;
}

/** A press on one of the two answers: it is chosen, or a second press on the chosen one takes it back. */
export function pickReason(current: CorrectionReason | null, pressed: CorrectionReason): CorrectionReason | null {
  return current === pressed ? null : pressed;
}

/** POST …/result's body: the reason only when the person gave one. */
export function correctionBody(page: string, result: RegionResult, reason: CorrectionReason | null): string {
  return JSON.stringify(reason === null ? { page, result } : { page, result, reason });
}
