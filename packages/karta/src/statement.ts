/**
 * A problem statement that names an exercise without posing it: "Evaluate the limit of a
 * polynomial algebraically." A reader cannot work it, as the expression it is about is missing.
 * Plain text work, no call: the course's statement repair asks the book again only for these.
 */

/** Shorter than this, with no mathematics, a statement names an exercise rather than poses it. */
export const THIN_STATEMENT_CHARS = 60;

/**
 * What a model wrote when the notes gave no statement: "(prompt not in notes)", "(Integrand
 * missing from the notes.)", "...; see the book."
 */
const NO_PROMPT = /\([^()]*\b(?:not in|missing from) (?:the )?notes\b[^()]*\)|;\s*see the book\.?\s*$/iu;

/** "Exercise 2.1: " or "Exercise Try It #2: ", the label stage B puts before every statement of a book. */
const LABEL = /^\s*Exercise\s+[^:\n]{1,40}:\s*/u;

/** TeX, a sign of Unicode mathematics, or an operator between a number or a single letter and another. */
const TEX = /\$|\\[([]|\\[A-Za-z]+/u;
const SIGNS = /[=<>^_|²³⁴ⁿ₀-₉√∛∜≤≥≠≈±∓·×÷∈∉⊂⊆⊃⊇∪∩∞ℕℤℚℝℂ∫∬∮∑∏∂∇→↦⇒⇔′″]/u;
const OPERATOR = /(?:\b\d+[A-Za-z]?\b|\b[A-Za-z]\b|\))\s*[-+*/]\s*(?:\d|\b[A-Za-z]\b|\()/u;
/** Letters of the Unicode block of mathematical alphanumerics: 𝐂, 𝐅, 𝑥. */
const MATH_LETTERS = /[\u{1D400}-\u{1D7FF}]/u;
/** f(x), g(2), P(n): a letter applied to an argument. */
const APPLIED = /\b[A-Za-z]\s?\(\s*[A-Za-z0-9]/u;

/** The statement without the "Exercise n: " label stage B puts before it. */
export function statementBody(text: string): string {
  return text.replace(LABEL, "").trim();
}

/** True when the text holds any mathematics: TeX, a mathematical sign or letter, an operation, or a function applied to an argument. */
export function hasMathematics(text: string): boolean {
  return TEX.test(text) || SIGNS.test(text) || MATH_LETTERS.test(text) || OPERATOR.test(text) || APPLIED.test(text);
}

/**
 * True when a statement only names its exercise: its body (without the "Exercise n:" label) is
 * under THIN_STATEMENT_CHARS characters and holds no mathematics, or a model marked it as having
 * no prompt in the notes.
 */
export function thinStatement(text: string, maxChars: number = THIN_STATEMENT_CHARS): boolean {
  if (NO_PROMPT.test(text)) return true;
  const body = statementBody(text);
  return body.length < maxChars && !hasMathematics(body);
}
