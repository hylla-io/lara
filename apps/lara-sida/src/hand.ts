/**
 * "In my hand": a read block written back as handwriting by handstil's built-in hand, with a
 * seed from the block's id so the same block always looks the same.
 */
import type { Block } from "blicka";
import { BUILTIN_HAND, write, type Written } from "handstil";
import { hashSeed } from "linje";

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

/** The seed of a block's handwriting. */
export function handSeed(blockId: string): number {
  return hashSeed("lara-hand", blockId);
}

/** The block written in the built-in hand at `size` units per em, its first baseline at `size`. */
export function inHand(options: { readonly block: Pick<Block, "text" | "latex">; readonly blockId: string; readonly size: number }): Written {
  const { size } = options;
  return write(handText(options.block).slice(0, 2000), BUILTIN_HAND, { seed: handSeed(options.blockId), x: 0, y: size, size, idPrefix: "hand-" });
}
