// Is a model's answer to a problem one the book gave? An answer enters the graph only when it is
// tied to a place in the book (answer_where) and found in the text read for that place.

/** The mark on a problem whose answer was not kept: the book's notes do not give it. */
export const ANSWER_NOT_IN_BOOK = "answer not in the book";

/** Lower case, accents off, every run of spacing one space, trimmed; trailing full stops off. */
export function normaliseText(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ").trim().replace(/[.;,:!]+$/u, "").trim();
}

/** Trivial LaTeX differences away: math delimiters, spacing commands, \left and \right, sizes, braces, and spacing but between two letters or digits. */
export function normaliseMath(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\\(?:left|right|big|bigg|big[lr]|bigg[lr]|displaystyle|textstyle)(?![a-z])/gu, "")
    .replace(/\\(?:[,;:!]|quad|qquad)(?![a-z])/gu, "")
    .replace(/\\ /gu, "")
    .replace(/\\[dt]frac(?![a-z])/gu, "\\frac")
    .replace(/\\(?:le)(?![a-z])/gu, "\\leq")
    .replace(/\\(?:ge)(?![a-z])/gu, "\\geq")
    .replace(/\\cdot(?![a-z])|\u{b7}|\u{22c5}/gu, "*")
    .replace(/\\\(|\\\)|\\\[|\\\]|\$/gu, "")
    // Spacing goes, except one space between two letters or digits, so a formula is not glued to the prose around it.
    .replace(/\s+/gu, " ")
    .replace(/ (?![\p{L}\p{N}])|(?<![\p{L}\p{N}]) /gu, "")
    .replace(/[{}]/gu, "")
    .replace(/[.;,:!]+$/u, "");
}

const ALNUM = /[\p{L}\p{N}]/u;

/** Is needle in hay with no letter or digit joined to it on either side (and not inside a decimal)? */
function standsAlone(hay: string, needle: string): boolean {
  if (needle === "") return false;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    const before = hay[i - 1] ?? " ";
    const after = hay[i + needle.length] ?? " ";
    const decimalBefore = before === "." && ALNUM.test(hay[i - 2] ?? " ");
    const decimalAfter = after === "." && ALNUM.test(hay[i + needle.length + 1] ?? " ");
    if (!ALNUM.test(before) && !ALNUM.test(after) && !decimalAfter && !decimalBefore) return true;
  }
  return false;
}

/** Is the answer in the notes, as words (case, accents, spacing aside) or as mathematics (spacing and trivial LaTeX aside)? */
export function answerInNotes(answer: string, notes: string): boolean {
  const text = normaliseText(answer);
  if (text === "") return false;
  return standsAlone(normaliseText(notes), text) || standsAlone(normaliseMath(notes), normaliseMath(answer));
}

/**
 * The answer to store, or null. Kept only when the model says where the book gives it AND the
 * answer is found in the notes read for that place.
 */
export function bookAnswer(answer: string | null, answerWhere: string | null, notes: string): string | null {
  if (answer === null || answer.trim() === "") return null;
  if (answerWhere === null || answerWhere.trim() === "") return null;
  return answerInNotes(answer, notes) ? answer.trim() : null;
}
