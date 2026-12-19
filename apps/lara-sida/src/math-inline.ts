/**
 * Mathematics inside a sentence, drawn through the shared renderer (math-view.ts) and set in the line: the words stay
 * text nodes, never HTML, and each formula between $…$, $$…$$, \(…\) or \[…\] becomes a small picture named by its
 * spoken form. Used where model text and narration show in the page: the tutor's replies and the explainer captions.
 */
import { mathSvg } from "./math-view.ts";

export interface InlinePart {
  readonly math: boolean;
  readonly text: string;
}

/**
 * Whether what lies between two $ signs holds a sign only mathematics uses: a LaTeX command
 * ("\cdot", "\frac"), a relation or script sign (= < > ^ _ { }), or an operator between two
 * numbers ("2 + 3"). Such a pair is always a formula, never money: "$2 \cdot 3$" is maths.
 */
export function hasMathSign(inner: string): boolean {
  return /\\[a-zA-Z]+|[=<>^_{}]|\d\s*[-+*/×·−]\s*\(?\d/.test(inner);
}

const MATH = /\\\$|\$\$([^$]+)\$\$|\$([^$\n]+)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;

/**
 * A sentence cut into words and formulas. "$2$" and "$ x^2 $" are formulas; "$5 and $6" is money, since what lies
 * between its signs starts with a number and runs on past a space, with no sign only mathematics
 * uses (hasMathSign: "$2 \cdot 3$" is a formula); an escaped "\\$" is a dollar sign.
 */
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
    const inline = m[2];
    if (inline !== undefined && !hasMathSign(inline) && /^\s*[0-9]/.test(inline) && /\S\s+\S|\s$/.test(inline)) {
      // Money: keep the first sign as text and read on from just after it, so "$5 and $6" stays words.
      words += "$";
      at = index + 1;
      re.lastIndex = at;
      continue;
    }
    const latex = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").trim();
    if (latex === "") {
      words += m[0];
      continue;
    }
    flush();
    out.push({ math: true, text: latex });
  }
  words += text.slice(at);
  flush();
  return out;
}

/** The sentence as nodes: words as text, each formula drawn at em pixels, or kept as its LaTeX text when it cannot be. */
export function inlineMathNodes(text: string, em = 17): Node[] {
  return splitInlineMath(text).map((part) => {
    if (!part.math) return document.createTextNode(part.text);
    const svg = mathSvg({ latex: part.text, em, inline: true });
    if (svg === null) return document.createTextNode(part.text);
    const span = document.createElement("span");
    span.className = "imath inl";
    span.append(svg);
    return span;
  });
}
