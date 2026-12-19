/**
 * A sentence cut into words and formulas: the one splitter of every page that shows text with mathematics in it
 * (the tutor, explainer captions, titles and gists, course text).
 *
 * A formula sits between $…$, $$…$$, \(…\) or \[…\], or is a display environment standing alone
 * (\begin{align*}…\end{align*}, gather, equation, multline, eqnarray and their kin), as LaTeX sets them with no
 * dollars. Inside a formula, a text argument may hold its own $…$ ("$\{k : \mbox{$k$ is odd}\}$"): those dollars
 * do not close the formula. A single $ is a dollar sign, not the start of a formula, only
 * when what follows it is a money amount and nothing more (moneyAt): "$5", "$5 and $7", "costs $3.50 today",
 * "$1,200." stay words. Every other $…$ pair is a formula: "$3$", "$x$", "$7x + 9$", "$2 \cdot 3$". An escaped "\$" is
 * a dollar sign.
 */

export interface InlinePart {
  readonly math: boolean;
  readonly text: string;
  /** A formula set apart on its own line ($$…$$, \[…\] or a display environment): drawn as a block that may scroll. */
  readonly display?: true;
}

/** A money amount after its sign, as old books also print it: "$5", "$1,200.50", "$ 3.50" (a space after the sign), "$ .50". */
const AMOUNT = /^ ?(?:\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(?:\.\d+)?/;

/**
 * Whether the $ at index i is a dollar sign before a money amount: digits (with optional thousands separators and
 * decimals), then the end of the text, or a space and a plain word that does not close a pair ("$5 and", "$3.50
 * today"), optionally after stops ("$5.", "$5, then"). "$3$" (the amount closes the pair at once), "$1, 1.4$" (a number
 * after the stop),
 * "$7x" (a letter right after the digits) and "$2 + 3$" / "$2 \cdot 3$" (an operator or command after the space) are
 * formulas.
 */
export function moneyAt(text: string, i: number): boolean {
  if (text[i] !== "$") return false;
  const rest = text.slice(i + 1);
  const amount = AMOUNT.exec(rest);
  if (amount === null) return false;
  // Stops right after the amount ("$5.", "$5, then", "$5)."), then what follows them.
  const after = rest.slice(amount[0].length).replace(/^ ?[.,;:!?)\]'"’”]+/, "");
  if (after === "") return true;
  if (!/^\s/.test(after)) return false;
  const next = after.trimStart();
  if (next === "") return true;
  const word = /^[A-Za-z]+/.exec(next);
  return word !== null && next[word[0].length] !== "$";
}

/** The display environments LaTeX sets on their own, with no dollars around them. */
const DISPLAY_ENVS = "align|gather|equation|multline|eqnarray|alignat|flalign";
/** Inside $…$: plain signs, a text argument (its own $…$ allowed inside), or any escaped sign. */
const INLINE_BODY = String.raw`(?:[^$\n\\]|\\(?:mbox|text|textrm|textit|textbf|hbox)\s*\{[^{}\n]*\}|\\[^\n])+`;
const MATH = new RegExp(
  String.raw`\\\$|\$\$([^$]+)\$\$|\$(` + INLINE_BODY + String.raw`)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|(\\begin\{(` + DISPLAY_ENVS + String.raw`)(\*?)\}[\s\S]*?\\end\{\6\7\})`,
  "g",
);

/** The sentence as words and formulas, in order; a formula's text is its LaTeX, trimmed. Text with none is one part. */
export function splitInlineMath(text: string): InlinePart[] {
  const out: InlinePart[] = [];
  let words = "";
  let at = 0;
  const flush = (): void => {
    if (words !== "") out.push({ math: false, text: words });
    words = "";
  };
  const re = new RegExp(MATH.source, "g");
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const index = m.index;
    words += text.slice(at, index);
    at = index + m[0].length;
    if (m[0] === "\\$") {
      words += "$";
      continue;
    }
    if (m[2] !== undefined && moneyAt(text, index)) {
      // Money: keep the sign as text and read on from just after it, so "$5 and $6" stays words.
      words += "$";
      at = index + 1;
      re.lastIndex = at;
      continue;
    }
    const latex = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? "").trim();
    if (latex === "") {
      words += m[0];
      continue;
    }
    flush();
    out.push(m[2] !== undefined || m[3] !== undefined ? { math: true, text: latex } : { math: true, text: latex, display: true });
  }
  words += text.slice(at);
  flush();
  return out;
}
