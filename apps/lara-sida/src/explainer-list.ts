/**
 * The Explainers place as plain data: a short list of the scenes, each with a short title and one
 * line of its own saying what it shows (written here: a scene's first spoken sentence spells its
 * mathematics out for the ear, and two scenes open with the same sentence), and which one the
 * address opens (#scene-<n>, counted from 1). Anything else is the list. A scene that tells what
 * another already tells is left off the list; its address still opens it.
 */
import type { Scene } from "@hylla-io/paj";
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
