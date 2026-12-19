/**
 * Mathematics inside a sentence, drawn through the shared renderer (math-view.ts) and set in the line: the words stay
 * text nodes, never HTML, and each formula between $…$, $$…$$, \(…\) or \[…\] becomes a small picture named by its
 * spoken form. Used wherever model text, narration, a title or a gist shows in the page: the tutor's replies, the
 * explainer captions, and explainer titles and gists in lists, the trail and headings (inlineTitle).
 *
 * The split itself is kvot's one splitter (splitInlineMath): a $…$ pair is maths unless what follows its first sign is
 * only a money amount ("$5 and $7", "costs $3.50 today"); "$7x + 9$", "$3$" and "$2 \cdot 3$" are formulas.
 */
import { type InlinePart, splitInlineMath } from "kvot";
import { mathSvg } from "./math-view.ts";

export { type InlinePart, splitInlineMath };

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
