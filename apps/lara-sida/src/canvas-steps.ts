/**
 * "Check my steps" on the canvas, as data: the route for a section converted to LaTeX, its reply,
 * the pairs kept on the region read back after a reload, and the quiet mark between two lines.
 * Only whether a line follows is ever shown: the service gives no reason and the page makes none,
 * so the person finds the mistake.
 */
import { stepLines } from "lara-delat";
import { API_CANVAS_REGION, type Region, type RegionResult } from "./canvas-api.ts";
import { checkStepsFailure, type StepMark, type StepsCheck, stepMarks } from "./steps-check.ts";

export const checkStepsPath = (id: string): string => API_CANVAS_REGION + "/" + encodeURIComponent(id) + "/check-steps";
export const checkStepsBody = (page: string): string => JSON.stringify({ page });

/** The lines of a region's LaTeX and the mark of each, as the check left them. */
export interface CanvasSteps {
  readonly lines: readonly string[];
  readonly check: StepsCheck;
}

/** The lines a check would send: the server's own rule, so the page offers it only where the server takes it. */
export function linesOf(result: RegionResult | undefined): string[] {
  return result?.latex !== undefined ? stepLines(result.latex) : [];
}

/** Whether "Check my steps" is offered: a converted region whose LaTeX has two or more lines. */
export function canCheckSteps(region: Pick<Region, "state" | "result">): boolean {
  return region.state === "converted" && linesOf(region.result).length >= 2;
}

/** The lines and marks of POST …/check-steps's answer, `{ pairs, lines, region }` (its region is read as any region reply); null when they do not read. */
export function readCheckReply(body: unknown): { readonly steps: CanvasSteps } | null {
  if (typeof body !== "object" || body === null) return null;
  const { lines } = body as { lines?: unknown };
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > 200 || !lines.every((l) => typeof l === "string")) return null;
  const check = stepMarks(body, lines.length);
  return check ? { steps: { lines: lines as string[], check } } : null;
}

/** The check kept on the region (`result.steps`), read against its LaTeX's lines; null when there is none. */
export function keptSteps(result: RegionResult | undefined): CanvasSteps | null {
  if (!result?.steps || result.steps.length === 0) return null;
  const lines = linesOf(result);
  if (lines.length < 2) return null;
  const check = stepMarks({ pairs: result.steps }, lines.length);
  return check ? { lines, check } : null;
}

/** The mark between line `line - 1` and line `line` (1-based): a symbol, and the words a screen reader says. */
export interface BetweenMark {
  readonly line: number;
  readonly mark: Exclude<StepMark, "first">;
  readonly symbol: string;
  readonly words: string;
}

export function betweenMarks(check: StepsCheck): BetweenMark[] {
  const out: BetweenMark[] = [];
  check.marks.forEach((m, i) => {
    if (i === 0 || m === "first") return;
    const line = i + 1;
    if (m === "follows") out.push({ line, mark: m, symbol: "=", words: "Line " + line + " follows from line " + i });
    else if (m === "does-not-follow") out.push({ line, mark: m, symbol: "≠", words: "Line " + line + " does not follow from line " + i });
    else out.push({ line, mark: m, symbol: "?", words: "Could not tell whether line " + line + " follows from line " + i });
  });
  return out;
}

/** A plain sentence for a check that did not come back, the canvas route's own refusals first. */
export function canvasStepsFailure(status: number | null, code: string | undefined): string {
  if (status === 409 && code === "no-latex") return "Check my steps needs two or more lines of LaTeX in this section.";
  if (status === 409 && code === "busy") return "This section is busy. Try again when its conversion is done.";
  if (status === 503 && code === "no-math") return checkStepsFailure(503);
  return checkStepsFailure(status);
}
