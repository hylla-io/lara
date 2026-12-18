/**
 * "Check my steps" as data: which readings are lines of mathematics, the request to the math
 * service, and its reply turned into one quiet mark per line. The marks say only whether a line
 * follows from the line above; the service's reasons and counterexamples are never kept, so the
 * page cannot show the right answer: the learner finds the mistake.
 */
import type { Block } from "blicka";

export const API_CHECK_STEPS = "/api/math/check-steps";

/** "first": the line the others follow from, so it has no mark of its own. */
export type StepMark = "first" | "follows" | "does-not-follow" | "unknown";

export interface StepsCheck {
  readonly marks: readonly StepMark[];
  /** Index of the first line that is not marked "follows", or null when every line follows. */
  readonly firstFailure: number | null;
}

/** The LaTeX lines of a reading whose blocks are all lines of mathematics (crossed-out ones aside); null otherwise. */
export function mathLines(blocks: readonly Block[]): string[] | null {
  const kept = blocks.filter((b) => b.kind !== "crossed-out");
  if (kept.length < 2) return null;
  const lines: string[] = [];
  for (const b of kept) {
    if (b.kind !== "math" || b.latex === undefined || b.latex.trim() === "") return null;
    lines.push(b.latex.trim());
  }
  return lines;
}

export function checkStepsBody(lines: readonly string[]): string {
  return JSON.stringify({ steps: [...lines], syntax: "latex" });
}

const VERDICTS: Readonly<Record<string, StepMark>> = { equal: "follows", "not-equal": "does-not-follow", unknown: "unknown" };

/**
 * The marks for `count` lines from the service's reply `{ pairs: [{ from, to, verdict }] }`. A line
 * without a readable pair from the line just above it is "unknown". Null when the reply is not that shape.
 */
export function stepMarks(reply: unknown, count: number): StepsCheck | null {
  if (typeof reply !== "object" || reply === null || !Array.isArray((reply as { pairs?: unknown }).pairs)) return null;
  const marks: StepMark[] = Array.from({ length: count }, (_, i) => (i === 0 ? "first" : "unknown"));
  for (const pair of (reply as { pairs: unknown[] }).pairs) {
    if (typeof pair !== "object" || pair === null) continue;
    const { from, to, verdict } = pair as { from?: unknown; to?: unknown; verdict?: unknown };
    if (typeof to !== "number" || !Number.isInteger(to) || to < 1 || to >= count || from !== to - 1) continue;
    marks[to] = (typeof verdict === "string" ? VERDICTS[verdict] : undefined) ?? "unknown";
  }
  const at = marks.findIndex((m, i) => i > 0 && m !== "follows");
  return { marks, firstFailure: at === -1 ? null : at };
}

/** The mark's words, shown beside the line and read by a screen reader. */
export function markText(mark: StepMark): string {
  switch (mark) {
    case "first":
      return "first line";
    case "follows":
      return "follows";
    case "does-not-follow":
      return "does not follow from the line above";
    case "unknown":
      return "could not tell";
  }
}

/**
 * The attributes of the mark beside a line: an image with a name, since a screen reader skips a
 * name on a plain span. Its symbol and words are drawn inside, hidden from the reader.
 */
export function stepMarkAttrs(mark: StepMark, line: number): Readonly<Record<string, string>> {
  return { role: "img", "aria-label": "Line " + line + ": " + markText(mark) };
}

/** The sentence announced when a check is done: where the first failing line is, never what it should be. */
export function stepsAnnouncement(check: StepsCheck): string {
  const n = check.marks.length;
  if (check.firstFailure === null) return "Checked " + n + " lines. Every line follows from the line above.";
  const line = check.firstFailure + 1;
  const mark = check.marks[check.firstFailure];
  if (mark === "does-not-follow") return "Checked. Line " + line + " does not follow from line " + (line - 1) + ". Look for the mistake there.";
  return "Checked. The service could not tell whether line " + line + " follows from line " + (line - 1) + ".";
}

/** A plain note for a check that did not come back; the service's own text is not shown. */
export function checkStepsFailure(status: number | null): string {
  switch (status) {
    case null:
      return "The server cannot be reached, so the steps cannot be checked right now.";
    case 404:
      return "This server cannot check steps yet.";
    case 503:
      return "The math service is not running, so the steps cannot be checked right now.";
    case 422:
      return "The math service could not read these lines as mathematics. Correct the reading, then check again.";
    case 504:
      return "The math service took too long on these lines. Try fewer lines.";
    default:
      return "The steps could not be checked (the server answered " + status + ").";
  }
}
