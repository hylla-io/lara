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
import { splitMended } from "./math-repair.ts";

export { type InlinePart, splitInlineMath };

/** Punctuation that belongs to the formula before it: a lone "." or "," never wraps onto a line of its own. */
const TRAILING = /^[.,;:!?)\]’”'"]+/u;

/**
 * A formula's picture sized in the font's own unit: drawn at em pixels, then set em-relative, so it is as large as the
 * words around it wherever it stands (a heading, a chip, a caption, a row), never the size it was drawn at.
 */
export function emSized(svg: SVGSVGElement, em: number): SVGSVGElement {
  const w = Number(svg.getAttribute("width"));
  const h = Number(svg.getAttribute("height"));
  if (Number.isFinite(w) && w > 0) svg.style.width = (w / em).toFixed(3) + "em";
  if (Number.isFinite(h) && h > 0) svg.style.height = (h / em).toFixed(3) + "em";
  const drop = Number.parseFloat(svg.style.verticalAlign);
  if (Number.isFinite(drop)) svg.style.verticalAlign = (drop / em).toFixed(3) + "em";
  return svg;
}

/**
 * The sentence as nodes: words as text, each formula drawn at em pixels and sized to the words around it (emSized), or
 * kept as its LaTeX text when it cannot be. Punctuation right after a formula is joined to it in one span that does
 * not break (trailingJoin).
 */
export function inlineMathNodes(text: string, em = 17): Node[] {
  // A formula cut through its brackets is mended from its neighbours; one that does not read is words (math-repair.ts).
  const parts = splitMended(text);
  const out: Node[] = [];
  for (const { piece, glued } of trailingJoin(parts)) {
    if (!piece.math) {
      out.push(document.createTextNode(piece.text));
      continue;
    }
    if (piece.display === true) {
      // A display formula is a block of its own that scrolls sideways when wider than its box.
      const bigEm = Math.round(em * 1.15);
      const drawnBig = mathSvg({ latex: piece.text, em: bigEm });
      const big = drawnBig === null ? null : emSized(drawnBig, em);
      out.push(Object.assign(document.createElement("span"), { className: "bmath" }));
      (out.at(-1) as HTMLElement).append(big ?? document.createTextNode(piece.text));
      continue;
    }
    const svg = mathSvg({ latex: piece.text, em, inline: true });
    // The blank on its right is measured while the picture is still in pixels.
    const pull = svg === null ? 0 : Math.max(0, trailingBlank(svg) - 2);
    if (svg !== null) emSized(svg, em);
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
    if (pull > 0) {
      const tail = document.createElement("span");
      tail.className = "glued";
      tail.style.marginLeft = (-pull / em).toFixed(3) + "em";
      tail.textContent = glued;
      keep.append(drawn, tail);
    } else keep.append(drawn, glued);
    out.push(keep);
  }
  return out;
}

/**
 * Display formulas a little wider than their box are set to its width, so a sheet shows the whole line; one that would
 * have to shrink below 70 % to fit keeps its size and scrolls sideways (with its edge shade) instead. Call once the
 * formulas are in the page.
 */
export function fitDisplayMath(root: ParentNode): void {
  for (const box of root.querySelectorAll<HTMLElement>(".bmath")) {
    const svg = box.querySelector("svg");
    if (svg === null) continue;
    const room = box.clientWidth;
    const r = svg.getBoundingClientRect();
    if (room <= 0 || r.width <= room) continue;
    const k = room / r.width;
    if (k < 0.7) continue;
    svg.style.width = (r.width * k).toFixed(1) + "px";
    svg.style.height = (r.height * k).toFixed(1) + "px";
  }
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

/**
 * A line's formulas all set inline: "$$P \\Rightarrow Q$$" and "\\[…\\]" become "$…$", so a one-line place (a list row,
 * a chip) draws them in the line instead of as a block that breaks it.
 */
export function inlineOnly(text: string): string {
  return text.replace(/\$\$([\s\S]+?)\$\$/g, (_, m: string) => "$" + m.trim() + "$").replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => "\\(" + m.trim() + "\\)");
}

/** A title as plain words for a place that takes text only (document.title, an aria-label): formulas keep their LaTeX without the dollar signs. */
export function plainTitle(text: string): string {
  return splitInlineMath(text).map((p) => p.text).join("").replace(/\s+/g, " ").trim();
}

/** A title as words a screen reader says, for an accessible name: its formulas in kvot's spoken form ("x squared minus 5 x…"), never raw LaTeX. */
export function spokenTitle(text: string): string {
  return textToSpeech(text, { locale: "en", style: "teacher" });
}
