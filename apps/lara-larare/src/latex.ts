import { parse } from "kvot";
import type { TutorBlock } from "./blocks.ts";

/** True when kvot reads the LaTeX with no error. */
export function latexParses(latex: string): boolean {
  return parse(latex).ok;
}

/** The indexes of math blocks whose LaTeX kvot cannot read. */
export function badMath(blocks: readonly TutorBlock[]): number[] {
  return blocks.flatMap((b, i) => (b.kind === "math" && !latexParses(b.latex) ? [i] : []));
}

/** Math that still does not parse is shown as its text, marked, so nothing is lost or misdrawn. */
export function mathAsText(blocks: readonly TutorBlock[]): TutorBlock[] {
  return blocks.map((b) => (b.kind === "math" && !latexParses(b.latex) ? { kind: "text", text: b.latex, unparsedMath: true } : b));
}
