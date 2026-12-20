/**
 * Mathematics inside a sentence, drawn through the shared renderer (math-view.ts) and set in the line: the words stay
 * text nodes, never HTML, and each formula between $…$, $$…$$, \(…\) or \[…\] becomes a small picture named by its
 * spoken form. Used wherever model text, narration, a title or a gist shows in the page: the tutor's replies, the
 * explainer captions, and explainer titles and gists in lists, the trail and headings (inlineTitle).
 *
 * The split itself is kvot's one splitter (splitInlineMath): a $…$ pair is maths unless what follows its first sign is
 * only a money amount ("$5 and $7", "costs $3.50 today"); "$7x + 9$", "$3$" and "$2 \cdot 3$" are formulas.
 */
import { type InlinePart, splitInlineMath, textToSpeech } from "kvot";
import { mathSvg, trailingBlank } from "./math-view.ts";

export { type InlinePart, splitInlineMath };

/** Punctuation that belongs to the formula before it: a lone "." or "," never wraps onto a line of its own. */
const TRAILING = /^[.,;:!?)\]’”'"]+/u;

/**
 * The sentence as nodes: words as text, each formula drawn at em pixels, or kept as its LaTeX text when it cannot be.
 * Punctuation right after a formula is joined to it in one span that does not break (trailingJoin).
 */
export function inlineMathNodes(text: string, em = 17): Node[] {
  const parts = splitInlineMath(text);
  const out: Node[] = [];
  for (const { piece, glued } of trailingJoin(parts)) {
    if (!piece.math) {
      out.push(document.createTextNode(piece.text));
      continue;
    }
    if (piece.display === true) {
      // A display formula is a block of its own that scrolls sideways when wider than its box.
      const big = mathSvg({ latex: piece.text, em: Math.round(em * 1.15) });
      out.push(Object.assign(document.createElement("span"), { className: "bmath" }));
      (out.at(-1) as HTMLElement).append(big ?? document.createTextNode(piece.text));
      continue;
    }
    const svg = mathSvg({ latex: piece.text, em, inline: true });
    const drawn: Node = svg === null ? document.createTextNode(piece.text) : Object.assign(document.createElement("span"), { className: "imath inl" });
    if (svg !== null) (drawn as HTMLElement).append(svg);
    if (glued === "") {
      out.push(drawn);
      continue;
    }
    const keep = document.createElement("span");
    keep.className = "nobr";
    // The punctuation sits against the formula's ink, as after a word: the picture's blank on its right is taken
    // back, less the hair a letter leaves before a full stop (and the 1 px .imath.inl's margin already takes).
    const pull = svg === null ? 0 : Math.max(0, trailingBlank(svg) - 2);
    if (pull > 0) {
      const tail = document.createElement("span");
      tail.className = "glued";
      tail.style.marginLeft = (-pull).toFixed(2) + "px";
      tail.textContent = glued;
      keep.append(drawn, tail);
    } else keep.append(drawn, glued);
    out.push(keep);
  }
  return out;
}

/** The parts with the punctuation that follows each formula taken off the next words and glued to the formula. */
export function trailingJoin(parts: readonly InlinePart[]): { piece: InlinePart; glued: string }[] {
  const out: { piece: InlinePart; glued: string }[] = [];
  let carry = 0;
  for (const [i, p] of parts.entries()) {
    if (p.math) {
      const next = parts[i + 1];
      const glued = next !== undefined && !next.math ? (TRAILING.exec(next.text)?.[0] ?? "") : "";
      out.push({ piece: p, glued });
      carry = glued.length;
      continue;
    }
    const rest = p.text.slice(carry);
    carry = 0;
    if (rest !== "") out.push({ piece: { math: false, text: rest }, glued: "" });
  }
  return out;
}

/**
 * A title or gist set in an element as words and drawn formulas (inlineMathNodes). The one function every place that
 * shows an explainer's title or gist uses: list rows, the trail, the Read heading, the player.
 */
export function setInlineText<T extends HTMLElement>(target: T, text: string, em = 17): T {
  target.replaceChildren(...inlineMathNodes(text, em));
  return target;
}

/** A title as plain words for a place that takes text only (document.title, an aria-label): formulas keep their LaTeX without the dollar signs. */
export function plainTitle(text: string): string {
  return splitInlineMath(text).map((p) => p.text).join("").replace(/\s+/g, " ").trim();
}

/** A title as words a screen reader says, for an accessible name: its formulas in kvot's spoken form ("x squared minus 5 x…"), never raw LaTeX. */
export function spokenTitle(text: string): string {
  return textToSpeech(text, { locale: "en", style: "teacher" });
}
