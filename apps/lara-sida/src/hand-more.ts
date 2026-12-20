/**
 * Training after the walk: "Keep writing" asks for line after line from a longer pool (real
 * sentences, pangrams, numbers in sentences, maths lines and short paragraphs), and "Write my own
 * text" turns the person's own words into prompts. Every line written goes into the hand as the
 * walk's own do (writeLines); none is kept in the walk's record, so training can go on for ever.
 * Plain data and pure functions; hand-walk-view.ts shows them.
 */
import type { TrainerState } from "handstil/trainer";
import type { HandMetrics } from "handstil";
import { walkLines } from "./hand-walk-layout.ts";
import { type Prompt, type Role, type WalkPart, type WalkRecord, type WriteResult, writeLines, type WrittenLine } from "./hand-walk.ts";

/** Real sentences, plain and varied. */
export const SENTENCES: readonly string[] = [
  "Rain fell softly on the old tin roof.",
  "She packed two apples and a map.",
  "We walked home along the quiet river.",
  "The kettle sang while the bread cooled.",
  "Please write your name at the top.",
  "A small boat drifted past the harbour wall.",
  "He found the key under a flower pot.",
  "Bright stars filled the cold winter sky.",
  "Our class meets again on Thursday.",
  "Could you open the window a little?",
];

/** Sentences that hold every letter. */
export const PANGRAMS: readonly string[] = [
  "The five boxing wizards jump quickly.",
  "Sphinx of black quartz, judge my vow.",
  "Jackdaws love my big sphinx of quartz.",
  "Waltz, bad nymph, for quick jigs vex.",
  "Quick zephyrs blow, vexing daft Jim.",
  "Bright vixens jump; dozy fowl quack.",
];

/** Numbers as they come in sentences. */
export const NUMBER_SENTENCES: readonly string[] = [
  "The train leaves at 7:45 from platform 3.",
  "I bought 12 eggs and 2 loaves of bread.",
  "Room 214 is on the 2nd floor.",
  "A year has 365 days and 52 weeks.",
  "Add 15 grams of salt to 1.5 litres of water.",
  "The match ended 3 - 2 after 90 minutes.",
];

/** Maths lines, written as maths. */
export const MATH_LINES: readonly string[] = [
  "2x + 3 = 11",
  "f(x) = 3x − 4",
  "(a + b)(a − b)",
  "y = mx + c",
  "x ÷ 4 = 2.5",
  "√ 16 = 4",
  "∑ n < 100",
  "Δy / Δx",
  "μ ± σ",
  "∂f / ∂x",
  "γ δ λ",
  "a × b = b × a",
];

/** Short paragraphs: on an iPad's walk each wraps onto three or four ruled lines. */
export const PARAGRAPHS: readonly string[] = [
  "Every morning the baker shapes the loaves and slides them into the hot oven, long before the town wakes.",
  "We left early, crossed the bridge in the fog, and reached the lake just as the sun broke through the clouds.",
  "My grandmother kept her old letters in a blue tin box, tied with string and sorted by the year they came.",
  "The museum was quiet. A guard nodded at us, and we stood for a long time in front of the old map of the city.",
  "When the bell rang, the children ran out to the yard, and the teacher at last sat down with a cup of tea.",
];

export type MoreKind = "sentence" | "pangram" | "numbers" | "maths" | "paragraph";

const PART: Readonly<Record<MoreKind, WalkPart>> = { sentence: "lines", pangram: "lines", numbers: "digits", maths: "math", paragraph: "paragraph" };

const morePrompt = (kind: MoreKind, text: string): Prompt => ({ id: "more:" + kind + ":" + text, part: PART[kind], text, role: kind === "maths" ? "math" : "text" });

/** The whole pool, the kinds taken in turn, so lines, numbers, maths and paragraphs come mixed. */
export const MORE_POOL: readonly Prompt[] = (() => {
  const lists: [MoreKind, readonly string[]][] = [["sentence", SENTENCES], ["pangram", PANGRAMS], ["numbers", NUMBER_SENTENCES], ["maths", MATH_LINES], ["paragraph", PARAGRAPHS]];
  const out: Prompt[] = [];
  const longest = Math.max(...lists.map(([, l]) => l.length));
  for (let i = 0; i < longest; i++) for (const [kind, list] of lists) if (i < list.length) out.push(morePrompt(kind, list[i]!));
  return out;
})();

/** A paragraph is asked only where it fits on this many ruled lines (on a phone it would run on and on). */
export const PARAGRAPH_MAX_LINES = 4;

/** Whether a prompt fits the walk's lines at this width: a paragraph on PARAGRAPH_MAX_LINES at most, anything else always. */
export function fitsLines(p: Prompt, width: number, xHeight: number, metrics?: HandMetrics): boolean {
  return p.part !== "paragraph" || walkLines(p.text, width, xHeight, metrics).length <= PARAGRAPH_MAX_LINES;
}

/**
 * The next line to keep writing: the first in the pool not yet asked that fits, and the ids asked
 * with it. Nothing comes twice until every prompt that fits has been asked; then it starts over.
 */
export function nextMore(used: readonly string[], pool: readonly Prompt[] = MORE_POOL, fits: (p: Prompt) => boolean = () => true): { readonly prompt: Prompt; readonly used: readonly string[] } {
  const asked = new Set(used);
  const here = pool.filter(fits);
  const from = here.length > 0 ? here : pool;
  const next = from.find((p) => !asked.has(p.id));
  if (next !== undefined) return { prompt: next, used: [...used, next.id] };
  const first = from[0]!;
  return { prompt: first, used: [first.id] };
}

/** The most prompts made from one text, and the longest prompt, in characters. */
export const MAX_OWN_PROMPTS = 40;
export const MAX_OWN_CHARS = 120;

/**
 * The person's own text as prompts: one for each sentence or line, a sentence longer than
 * MAX_OWN_CHARS cut at its spaces. Spaces are made plain; empty pieces are dropped.
 */
export function ownPrompts(text: string, role: Role = "text"): Prompt[] {
  const pieces = text
    .split(/\n+|(?<=[.!?])\s+/u)
    .map((s) => s.replace(/\s+/gu, " ").trim())
    .filter((s) => s !== "");
  const out: string[] = [];
  for (const p of pieces) {
    let line = "";
    for (const w of p.split(" ")) {
      const word = Array.from(w).length > MAX_OWN_CHARS ? Array.from(w).slice(0, MAX_OWN_CHARS).join("") : w;
      const next = line === "" ? word : line + " " + word;
      if (line !== "" && Array.from(next).length > MAX_OWN_CHARS) {
        out.push(line);
        line = word;
      } else line = next;
    }
    if (line !== "") out.push(line);
  }
  return out.slice(0, MAX_OWN_PROMPTS).map((t, i) => ({ id: "own:" + i + ":" + t, part: "own", text: t, role }));
}

/** Whether a prompt is one of these, asked after the walk (and never kept in its record). */
export const isExtra = (p: Prompt): boolean => p.id.startsWith("more:") || p.id.startsWith("own:");

/**
 * A line written after the walk, into the hand as the walk's own are (writeLines: letters as
 * samples, spacing, letters it was unsure of asked again), without marking it done in the record.
 */
export function writeExtra(state: TrainerState, walk: WalkRecord, prompt: Prompt, lines: readonly WrittenLine[], scales?: ReadonlyMap<string, number>): WriteResult {
  const r = writeLines(state, walk, prompt, lines, scales);
  return { ...r, walk: { ...r.walk, done: r.walk.done.filter((id) => id !== prompt.id) } };
}
