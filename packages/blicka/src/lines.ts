/**
 * A block's content cut into written lines, each with its list number ("2.", "3)", "(4)") apart
 * from its body, so a reading and a truth that file the number differently still compare. Pure.
 */
import type { Block } from "./reading.ts";

/** One written line of a block. */
export interface LineUnit {
  /** The block it came from, by index in the list given. */
  readonly block: number;
  readonly field: "text" | "latex";
  /** Where the body sits in the field, as UTF-16 offsets, end exclusive. */
  readonly start: number;
  readonly end: number;
  /** The line without its label. Empty for a label written alone. */
  readonly body: string;
  /** The list number, as written ("2.", "(3)"), when the line has one. */
  readonly label?: string;
}

const NUMBER = String.raw`\(\d{1,3}\)|\d{1,3}[.)]`;
/** A list number then a space then more: "2. Solve". */
const TEXT_LABEL = new RegExp(`^[ \\t]*(${NUMBER})[ \\t]+(?=\\S)`);
/** A list number alone on its line. */
const LONE_LABEL = new RegExp(`^\\s*(${NUMBER})\\s*$`);
const LATEX_SPACE = String.raw`[ \t]|\\[,;:! ]|\\q?quad(?![a-zA-Z])|~`;
/**
 * A list number at the start of LaTeX, then any spacing: in \text{}, or "2." not followed by a
 * digit (2.5 is a decimal), or "(2)" or "2)" followed by spacing ("(2)(3)" is a product).
 */
const LATEX_LABEL = new RegExp(
  String.raw`^[ \t]*(?:\\text\{[ \t]*(${NUMBER})[ \t]*\}|(\d{1,3}\.)(?!\d)|(\(\d{1,3}\)|\d{1,3}\))(?=${LATEX_SPACE}))(?:${LATEX_SPACE})*`,
);

/** The label and the offset where the body starts, for one line of a field. */
export function splitLabel(line: string, field: "text" | "latex"): { label?: string; bodyStart: number } {
  const lone = LONE_LABEL.exec(line);
  if (lone) return { label: lone[1]!, bodyStart: line.length };
  const m = (field === "latex" ? LATEX_LABEL : TEXT_LABEL).exec(line);
  if (!m) return { bodyStart: 0 };
  return { label: (m[1] ?? m[2] ?? m[3])!, bodyStart: m[0].length };
}

/** Line breaks of a field: a newline in text; in LaTeX outside an environment, a newline or \\. */
function breaks(raw: string, field: "text" | "latex"): RegExp {
  if (field === "text" || /\\begin\{/.test(raw)) return /\r?\n/g;
  return /\r?\n|\\\\/g;
}

/**
 * The written lines of one block, blank ones dropped. The block's own label field, when it has
 * one, labels its first line, ahead of a number written in the body.
 */
export function blockLines(block: Pick<Block, "text" | "latex" | "label">, index = 0): LineUnit[] {
  const field = block.latex !== undefined ? "latex" : "text";
  const raw = block.latex ?? block.text ?? "";
  const out: LineUnit[] = [];
  let from = 0;
  const cut = (to: number): void => {
    const line = raw.slice(from, to);
    const { label, bodyStart } = splitLabel(line, field);
    const body = line.slice(bodyStart);
    if (body.trim() !== "" || label !== undefined) {
      out.push({ block: index, field, start: from + bodyStart, end: to, body, ...(label !== undefined ? { label } : {}) });
    }
  };
  for (const m of raw.matchAll(breaks(raw, field))) {
    cut(m.index);
    from = m.index + m[0].length;
  }
  cut(raw.length);
  const own = block.label?.trim();
  if (own) {
    const first = out[0];
    if (first) out[0] = { ...first, label: own };
    else out.push({ block: index, field, start: 0, end: 0, body: "", label: own });
  }
  return out;
}

/**
 * The written lines of a page. A label written alone (its own block or line) labels the next
 * line that has none; one with no such line after it is dropped.
 */
export function pageLines(blocks: readonly Pick<Block, "text" | "latex" | "label">[]): LineUnit[] {
  const out: LineUnit[] = [];
  let pending: string | undefined;
  blocks.forEach((b, i) => {
    for (const u of blockLines(b, i)) {
      if (u.body.trim() === "") {
        pending = u.label;
        continue;
      }
      if (pending !== undefined && u.label === undefined) out.push({ ...u, label: pending });
      else out.push(u);
      pending = undefined;
    }
  });
  return out;
}

/** Two labels name the same item when their numbers are equal: "2." is "(2)". */
export function sameLabel(a: string | undefined, b: string | undefined): boolean {
  const n = (s: string | undefined): string => (s ?? "").replace(/\D/g, "");
  return n(a) === n(b);
}
