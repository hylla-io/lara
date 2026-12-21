/**
 * Course text whose formulas were cut in the wrong place when it was written: "C(n, $k)=n!/(k!(n−k)!)$" has its
 * opening bracket in the words before it. At render time, a formula that does not read is mended from its
 * neighbours when they complete its brackets (the words before give the opener it lacks, the words after the closer);
 * a formula that still does not read is shown as plain text, never drawn with error marks. Pure: the check that a
 * formula reads is passed in (math-view.ts mathReads).
 */
import { type InlinePart, parseTolerant, splitInlineMath } from "kvot";
import { mathSource } from "./math-svg.ts";

/** Whether a formula reads with no fault, as the renderer would lay it out. */
export const mathReads = (latex: string, inline: boolean): boolean => parseTolerant(mathSource(latex, inline)).errors.length === 0;

/** A sentence as words and formulas, each formula mended or made words (mendInline): what every page draws. */
export const splitMended = (text: string): InlinePart[] => mendInline(splitInlineMath(text), mathReads);

/** The most words taken from either side to complete a formula's brackets. */
export const MAX_MEND_WORDS = 6;

/** A word of three letters or more, not a command: "choose", not "\\cos" or "ln". */
const PLAIN_WORD = /(?<![\\A-Za-z])[A-Za-z]{3,}/u;
const OPENS = "([{";
const CLOSES = ")]}";

/** Brackets a formula leaves open and closes it has no opener for; an escaped one (\{, \}) is the formula's own. */
export function unmatched(latex: string): { open: number; close: number } {
  const stack: string[] = [];
  let close = 0;
  for (let i = 0; i < latex.length; i++) {
    const ch = latex[i]!;
    if (ch === "\\") {
      i++;
      continue;
    }
    if (OPENS.includes(ch)) stack.push(ch);
    else if (CLOSES.includes(ch)) {
      if (stack.length > 0 && stack.at(-1) === OPENS[CLOSES.indexOf(ch)]) stack.pop();
      else close++;
    }
  }
  return { open: stack.length, close };
}

/** The last n words of a text (with the space after them), and what is left before them. */
function lastWords(text: string, n: number): { rest: string; taken: string } | null {
  const m = new RegExp("(\\S+\\s*){" + n + "}$", "u").exec(text);
  return m === null ? null : { rest: text.slice(0, m.index), taken: m[0] };
}
/** The first n words of a text, up to the end of the nth word, and what is left after them (its punctuation stays in the words). */
function firstWords(text: string, n: number): { taken: string; rest: string } | null {
  const m = new RegExp("^(\\s*[^\\s.,;:!?]+){" + n + "}", "u").exec(text);
  return m === null ? null : { taken: m[0], rest: text.slice(m[0].length) };
}

/**
 * The parts with each inline formula that does not read either mended from the words around it (when its brackets
 * then balance and it reads), or turned into words. Display formulas that do not read become words too.
 */
export function mendInline(parts: readonly InlinePart[], reads: (latex: string, inline: boolean) => boolean): InlinePart[] {
  const out: InlinePart[] = parts.map((p) => ({ ...p }));
  for (let i = 0; i < out.length; i++) {
    const p = out[i]!;
    if (!p.math || reads(p.text, p.display !== true)) continue;
    let mended: { latex: string; before: string | null; after: string | null } | null = null;
    // Only a formula cut through its brackets is mended: the words that complete them are taken in, and no others.
    const need = unmatched(p.text);
    if (p.display !== true && (need.open > 0 || need.close > 0)) {
      const prev = out[i - 1];
      const next = out[i + 1];
      const before = prev !== undefined && !prev.math ? prev.text : null;
      const after = next !== undefined && !next.math ? next.text : null;
      const backMax = need.close > 0 && before !== null ? MAX_MEND_WORDS : 0;
      const fwdMax = need.open > 0 && after !== null ? MAX_MEND_WORDS : 0;
      for (let b = 0; b <= backMax && mended === null; b++) {
        const back = b === 0 ? { rest: before, taken: "" } : lastWords(before!, b);
        if (back === null) break;
        for (let a = 0; a <= fwdMax; a++) {
          const fwd = a === 0 ? { taken: "", rest: after } : firstWords(after!, a);
          if (fwd === null) break;
          const latex = (back.taken + p.text + fwd.taken).trim();
          const u = unmatched(latex);
          // A plain word ("choose", "for") is not mathematics: words that hold one are never taken in.
          if (u.open === 0 && u.close === 0 && !PLAIN_WORD.test(back.taken + " " + fwd.taken) && reads(latex, true)) {
            mended = { latex, before: back.rest, after: fwd.rest };
            break;
          }
        }
      }
    }
    if (mended === null) {
      // Shown as its words: never a formula with error marks.
      out[i] = { math: false, text: p.text };
      continue;
    }
    out[i] = { math: true, text: mended.latex };
    if (mended.before !== null) out[i - 1] = { math: false, text: mended.before };
    if (mended.after !== null) out[i + 1] = { math: false, text: mended.after };
  }
  // Words next to words are one part; an empty one is none.
  const joined: InlinePart[] = [];
  for (const p of out) {
    const last = joined.at(-1);
    if (!p.math && p.text === "") continue;
    if (!p.math && last !== undefined && !last.math) joined[joined.length - 1] = { math: false, text: last.text + p.text };
    else joined.push(p);
  }
  return joined;
}
