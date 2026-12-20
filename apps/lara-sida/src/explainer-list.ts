/**
 * The Explainers place as plain data: a short list of the scenes, each with a short title and one
 * line of its own saying what it shows (written here: a scene's first spoken sentence spells its
 * mathematics out for the ear, and two scenes open with the same sentence), and which one the
 * address opens (#scene-<n>, counted from 1). Anything else is the list. A scene that tells what
 * another already tells is left off the list; its address still opens it.
 */
import type { Scene } from "@hylla-io/paj";
import { type InlinePart, splitInlineMath } from "kvot";
import type { TrailStep } from "./shell.ts";

export const LIST_HASH = "#all";

export interface ExplainerRow {
  readonly index: number;
  readonly title: string;
  /** One line: what the scene shows, or nothing when no line is written for it. */
  readonly gist: string;
  readonly href: string;
}

export const sceneHash = (index: number): string => "#scene-" + (index + 1);

/** The list's words for each scene, by the scene's title: a short title and one line. */
export const EXPLAINER_WORDS: Readonly<Record<string, { readonly title: string; readonly gist: string }>> = {
  "Sine from the unit circle": { title: "Sine from the unit circle", gist: "A point goes round a circle, and its height draws the sine wave." },
  "Completing the square": { title: "Completing the square", gist: "Solve x² + 6x = 7 by filling in the missing corner of a square." },
  "The derivative is a slope": { title: "The derivative is a slope", gist: "Secant lines close in on the tangent, and its slope is the derivative." },
  "A matrix moves the plane": { title: "A matrix moves the plane", gist: "Every point moves, and grid lines stay straight and evenly spaced." },
};

/** Scenes the list leaves off because another scene tells the same thing: the unit circle is told once. */
export const MERGED_INTO: Readonly<Record<string, string>> = {
  "The unit circle draws a sine wave": "Sine from the unit circle",
};

export function explainerRows(scenes: readonly Scene[]): readonly ExplainerRow[] {
  const titles = new Set(scenes.map((s) => s.title));
  return scenes
    .map((s, index) => ({ s, index }))
    .filter(({ s }) => !(MERGED_INTO[s.title] !== undefined && titles.has(MERGED_INTO[s.title]!)))
    .map(({ s, index }) => {
      const words = EXPLAINER_WORDS[s.title];
      return { index, title: words?.title ?? s.title, gist: words?.gist ?? "", href: sceneHash(index) };
    });
}

/** The scene the hash opens, or null for the list. */
export function sceneOfHash(hash: string, count: number): number | null {
  const m = /^#scene-(\d{1,4})$/.exec(hash);
  if (!m) return null;
  const n = Number(m[1]) - 1;
  return n >= 0 && n < count ? n : null;
}

export function explainerTrail(title: string | null): readonly TrailStep[] {
  return title === null ? [{ label: "Explainers" }] : [{ label: "Explainers", href: LIST_HASH }, { label: title }];
}

/** A step chip's words: its number and at most three words of its title, so the chips stay one short row. */
export function stepChipLabel(title: string, index: number): string {
  const words = title.replace(/[…]/g, " ").split(/\s+/).filter((w) => w !== "" && /[\p{L}\p{N}]/u.test(w));
  const short = words.slice(0, 3).join(" ").replace(/[.,:;!?]+$/, "");
  return String(index + 1) + (short === "" ? "" : " " + short);
}

/** Words a short title neither starts nor ends on: it would read as a cut sentence ("That limit is", "for an"). */
const LOOSE = new Set(["a", "an", "the", "of", "to", "by", "for", "is", "are", "was", "be", "as", "at", "in", "on", "and", "or", "but", "with", "its", "their", "from", "that", "this", "these", "those", "it", "they", "we", "you", "so", "then", "now", "can", "will", "has", "have", "when", "where", "which", "while", "any", "some", "every", "each", "all", "than", "into", "about", "not", "very"]);
/** Words a short title does not start on: an article or a joining word ("the", "so", "for an"). */
const LEAD = new Set(["a", "an", "the", "and", "but", "so", "then", "now", "that", "this", "for", "it"]);
/** Lead-ins a step opens with that say nothing of it: "By definition, …", "Example: …", "So …". */
const LEAD_IN = /^(by definition|for example|example|so|now|then|first|next|finally|here|recall|note|in short|in fact|that is)\s*[,:]?\s+/iu;
/** The longest chapter title on a chip, in characters (a formula counted at half its LaTeX). */
export const CHIP_CHARS = 32;

/**
 * A step's chapter on its chip: its number, and its short title: the step's own title when the explainer gives one,
 * else one made from the idea that never reads as a cut sentence: its first clause, a lead-in ("By definition,") and
 * loose words at either end left off, four words at most, a formula one word kept to be drawn. "Example: for an odd
 * $n$, the sum is even." is "Odd $n$"; "Watch the values of $2x$ as $x$ comes close to 3." is "Watch the values".
 */
export function stepChip(step: { readonly idea: string; readonly title?: string }, index: number): { readonly number: string; readonly parts: readonly InlinePart[] } {
  const number = String(index + 1);
  if (step.title !== undefined && step.title.trim() !== "") return { number, parts: splitInlineMath(step.title.trim()).filter((p) => p.text.trim() !== "") };
  // The first clause: up to a sentence's end, a colon or a semicolon outside the maths, or a comma after two words.
  const tokens: InlinePart[] = [];
  let ended = false;
  for (const part of splitInlineMath(step.idea.replace(LEAD_IN, ""))) {
    if (ended) break;
    if (part.math) {
      tokens.push(part);
      continue;
    }
    for (const raw of part.text.split(/\s+/)) {
      if (raw === "") continue;
      const stop = /[.!?;:]$/.test(raw) || (/,$/.test(raw) && tokens.length >= 2);
      const w = raw.replace(/[.,:;!?…]+$/u, "");
      if (w !== "" && /[\p{L}\p{N}]/u.test(w)) tokens.push({ math: false, text: w });
      if (stop) {
        ended = true;
        break;
      }
    }
  }
  const loose = (t: InlinePart | undefined): boolean => t !== undefined && !t.math && LOOSE.has(t.text.toLowerCase());
  while (tokens[0] !== undefined && !tokens[0].math && LEAD.has(tokens[0].text.toLowerCase())) tokens.shift();
  let kept = tokens.slice(0, 4);
  const size = (ts: readonly InlinePart[]): number => ts.reduce((n, t) => n + (t.math ? Math.ceil(t.text.length / 2) : t.text.length) + 1, -1);
  while (kept.length > 1 && (loose(kept.at(-1)) || size(kept) > CHIP_CHARS)) kept = kept.slice(0, -1);
  const first = kept[0];
  if (first !== undefined && !first.math) kept[0] = { math: false, text: first.text.charAt(0).toUpperCase() + first.text.slice(1) };
  // Words one space apart: the chip draws them in order.
  return { number, parts: kept.flatMap((t, i) => (i === 0 ? [t] : [{ math: false, text: " " } as InlinePart, t])) };
}
