/**
 * "In my hand": a read block written back as handwriting, in the person's stored hand when there
 * is one and handstil's built-in hand otherwise. Text is written line by line; math is laid out
 * by kvot over the hand's glyphs. The seed comes from the block's id and a variation number, so
 * the same block always looks the same until the person asks for a new variation.
 */
import type { Block } from "blicka";
import { BUILTIN_HAND, type Hand, write, type Written } from "handstil";
import { hashSeed } from "linje";
import { type HandMath, mathInHand } from "./hand-math.ts";

const SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π",
  sigma: "σ", phi: "φ", omega: "ω", cdot: "·", times: "×", div: "÷", pm: "±", le: "≤", leq: "≤", ge: "≥",
  geq: "≥", ne: "≠", neq: "≠", approx: "≈", infty: "∞", to: "→", rightarrow: "→", Rightarrow: "⇒", int: "∫",
  sum: "∑", prod: "∏", partial: "∂", sqrt: "√", in: "∈",
};

/** The block as plain characters a hand can write: text as it is, LaTeX in its plain reading. */
export function handText(block: Pick<Block, "text" | "latex">): string {
  if (block.latex === undefined) return block.text ?? "";
  let s = block.latex;
  // Innermost groups first, so nested fractions, roots and scripts unfold.
  for (let i = 0; i < 20; i++) {
    const next = s
      .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)")
      .replace(/\\sqrt\{([^{}]*)\}/g, (_, x: string) => (x.length === 1 ? "√" + x : "√(" + x + ")"))
      .replace(/([\^_])\{([^{}]*)\}/g, (_, op: string, x: string) => op + (x.length === 1 ? x : "(" + x + ")"));
    if (next === s) break;
    s = next;
  }
  s = s
    .replace(/\\(left|right|big|Big|bigg|Bigg)\b/g, "")
    .replace(/\\begin\{[a-z*]+\}|\\end\{[a-z*]+\}/g, "")
    .replace(/\\\\/g, "\n")
    .replace(/&/g, "")
    .replace(/\\([A-Za-z]+)/g, (_, name: string) => SYMBOLS[name] ?? name)
    .replace(/\\[,;:! ]/g, " ")
    .replace(/[{}]/g, "");
  return s.replace(/[ \t]+/g, " ").trim();
}

/** The seed of a block's handwriting; variation 0 is the block's own look. */
export function handSeed(blockId: string, variation = 0): number {
  return variation === 0 ? hashSeed("lara-hand", blockId) : hashSeed("lara-hand", blockId, variation);
}

/** The block written in `hand` (the built-in one by default) at `size` units per em, its first baseline at `size`. */
export function inHand(options: {
  readonly block: Pick<Block, "text" | "latex">;
  readonly blockId: string;
  readonly size: number;
  readonly hand?: Hand;
  readonly variation?: number;
}): Written {
  const { size } = options;
  return write(handText(options.block).slice(0, 2000), options.hand ?? BUILTIN_HAND, {
    seed: handSeed(options.blockId, options.variation ?? 0), x: 0, y: size, size, idPrefix: "hand-",
  });
}

export type HandPicture = { readonly kind: "text"; readonly written: Written } | { readonly kind: "math"; readonly math: HandMath };

/** A math block is laid out by kvot over the hand's glyphs; every other block is written as text. */
export function handPicture(options: {
  readonly block: Pick<Block, "kind" | "text" | "latex">;
  readonly blockId: string;
  readonly size: number;
  readonly hand?: Hand;
  readonly variation?: number;
}): HandPicture {
  const { block } = options;
  if (block.kind === "math" && block.latex !== undefined && block.latex.trim() !== "") {
    const math = mathInHand({ latex: block.latex.slice(0, 2000), hand: options.hand ?? BUILTIN_HAND, seed: handSeed(options.blockId, options.variation ?? 0), em: options.size });
    return { kind: "math", math };
  }
  return { kind: "text", written: inHand(options) };
}
