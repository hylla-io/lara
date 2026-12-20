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
  const words = title.replace(STEP_NUMBER, "").replace(/[…]/g, " ").split(/\s+/).filter((w) => w !== "" && /[\p{L}\p{N}]/u.test(w)).slice(0, 3);
  while (words.length > 1 && LOOSE.has(words.at(-1)!.replace(/[.,:;!?]+$/, "").toLowerCase())) words.pop();
  const short = words.join(" ").replace(/[.,:;!?]+$/, "");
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

/** A step number a heading or an idea may open with: "Step 4:", "4.", "4)", "(4)", "4 -". */
const STEP_NUMBER = /^\s*(?:step\s*\d+\s*[.:)\-–—]?|\(?\d+\s*[.:)\-–—])\s*/iu;

/** The size of a short title in characters, a formula counted at half its LaTeX. */
const sizeOf = (ts: readonly InlinePart[]): number => ts.reduce((n, t) => n + (t.math ? Math.ceil(t.text.length / 2) : t.text.length) + 1, -1);
const isLoose = (t: InlinePart | undefined, loose: ReadonlySet<string> = LOOSE): boolean => t !== undefined && !t.math && loose.has(t.text.toLowerCase());
/** A heading may end on a verb's particle, written so on purpose ("Two sides close in"); a cut sentence may not. */
const HEADING_LOOSE: ReadonlySet<string> = new Set([...LOOSE].filter((w) => !["in", "on"].includes(w)));

/** A run of words made a short title: no leading joining word, four words at most, no loose word at the end, the first capitalised. */
function shortened(tokens: readonly InlinePart[], loose: ReadonlySet<string> = LOOSE): InlinePart[] {
  let ts = [...tokens];
  while (ts[0] !== undefined && !ts[0].math && LEAD.has(ts[0].text.toLowerCase())) ts.shift();
  ts = ts.slice(0, 4);
  while (ts.length > 1 && (isLoose(ts.at(-1), loose) || sizeOf(ts) > CHIP_CHARS)) ts = ts.slice(0, -1);
  if (ts.length === 1 && isLoose(ts[0], loose)) ts = [];
  const first = ts[0];
  if (first !== undefined && !first.math) ts[0] = { math: false, text: first.text.charAt(0).toUpperCase() + first.text.slice(1) };
  return ts;
}

/**
 * The words of a text's first clause: up to a sentence's end, a colon or a semicolon outside the maths, or a comma
 * after two words; a formula is one word. label: the clause was one word ended by a colon ("Limit: …"), a heading
 * the rest of the text explains, which rest holds.
 */
function firstClause(text: string): { readonly tokens: InlinePart[]; readonly label: boolean; readonly rest: string } {
  const tokens: InlinePart[] = [];
  const parts = splitInlineMath(text.replace(STEP_NUMBER, "").replace(LEAD_IN, ""));
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p]!;
    if (part.math) {
      tokens.push(part);
      continue;
    }
    const raws = part.text.split(/(\s+)/);
    for (let i = 0; i < raws.length; i++) {
      const raw = raws[i]!;
      if (raw.trim() === "") continue;
      const stop = /[.!?;:]$/.test(raw) || (/,$/.test(raw) && tokens.length >= 2);
      const w = raw.replace(/[.,:;!?…]+$/u, "");
      if (w !== "" && /[\p{L}\p{N}]/u.test(w)) tokens.push({ math: false, text: w });
      if (stop) {
        const label = tokens.length === 1 && /:$/.test(raw);
        const rest = raws.slice(i + 1).join("") + parts.slice(p + 1).map((q) => (q.math ? "$" + q.text + "$" : q.text)).join("");
        return { tokens, label, rest };
      }
    }
  }
  return { tokens, label: false, rest: "" };
}

/** A short title made from an idea: its first clause; when that gives one word (a heading "Limit: …", or a thin clause), a later clause that says more. */
function ideaTitle(idea: string): InlinePart[] {
  const clause = firstClause(idea);
  const first = shortened(clause.tokens);
  if (first.length >= 2) return first;
  // One word is thin ("Limit" from "So a limit is about the near, never the at: …"): a later clause that says more,
  // within the idea's first few, is the title instead.
  let rest = clause.rest;
  for (let i = 0; i < 3 && rest.trim() !== ""; i++) {
    const next = firstClause(rest);
    const words = shortened(next.tokens);
    if (words.length >= 2) return words;
    rest = next.rest;
  }
  return first;
}

const spaced = (ts: readonly InlinePart[]): InlinePart[] => ts.flatMap((t, i) => (i === 0 ? [t] : [{ math: false, text: " " } as InlinePart, t]));
const wordsOf = (ts: readonly InlinePart[]): string[] => ts.filter((t) => !t.math).map((t) => t.text.toLowerCase());

/**
 * A step's chapter on its chip: its number, and a short title of four words at most that never reads as a cut
 * sentence: no step number at its start, no joining or filler word at either end ("the", "of", "is"), a formula one
 * word, kept to be drawn. It is the step's own heading when that says something; a one-word heading ("Limit") is
 * thin, and the idea's first clause is used when it says more and names the heading's word ("Limit of $2x$"). With
 * no heading, the idea's first clause, a lead-in ("By definition,") left off: "Example: for an odd $n$, the sum is
 * even." is "Odd $n$"; "Watch the values of $2x$ as $x$ comes close to 3." is "Watch the values".
 */
export function stepChip(step: { readonly idea: string; readonly title?: string }, index: number): { readonly number: string; readonly parts: readonly InlinePart[] } {
  const number = String(index + 1);
  const fromIdea = ideaTitle(step.idea);
  const heading = step.title === undefined ? [] : shortened(splitInlineMath(step.title.replace(STEP_NUMBER, "")).flatMap((p) => (p.math ? [p] : p.text.split(/\s+/).map((w) => w.replace(/[.,:;!?…]+$/u, "")).filter((w) => w !== "" && /[\p{L}\p{N}]/u.test(w)).map((w) => ({ math: false, text: w }) as InlinePart))), HEADING_LOOSE);
  if (heading.length >= 2 || (heading.length === 1 && heading[0]!.math)) return { number, parts: spaced(heading) };
  if (heading.length === 1) {
    const word = heading[0]!.text.toLowerCase();
    const richer = fromIdea.length >= 2 && wordsOf(fromIdea).some((w) => w === word || w === word + "s" || w + "s" === word);
    return { number, parts: spaced(richer ? fromIdea : heading) };
  }
  return { number, parts: spaced(fromIdea) };
}
