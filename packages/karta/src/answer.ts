import type { Answer } from "./types.ts";

export type Verdict = "correct" | "wrong" | "needs-checker";

/**
 * Grades what karta can grade as plain data: a number within its tolerance, or a choice
 * as an exact set. An expression, a proof or free text needs a checker outside karta
 * (a computer algebra system, a person or a rubric), so it returns "needs-checker".
 */
export function gradeAnswer(answer: Answer, response: number | readonly string[] | string): Verdict {
  switch (answer.kind) {
    case "number": {
      if (typeof response !== "number" || !Number.isFinite(response)) return "wrong";
      const diff = Math.abs(response - answer.value);
      const abs = answer.check.absolute ?? 0;
      const rel = (answer.check.relative ?? 0) * Math.abs(answer.value);
      return diff <= Math.max(abs, rel) ? "correct" : "wrong";
    }
    case "choice": {
      if (!Array.isArray(response)) return "wrong";
      const want = new Set(answer.value);
      const got = new Set(response as readonly string[]);
      return want.size === got.size && [...want].every((v) => got.has(v)) ? "correct" : "wrong";
    }
    default:
      return "needs-checker";
  }
}
