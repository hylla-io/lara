/** What blicka has learnt about how one person writes, as plain data. */
import { hunks, widen } from "./diff.ts";
import { normaliseLatex, normaliseText } from "./normalise.ts";
import { type Block, blockContent, type Reading } from "./reading.ts";

export const STYLE_VERSION = 1;

/** Marks this person writes alike, and how they tell them apart. */
export interface Confusable {
  /** The characters or short strings that look alike, for example ["1", "7"]. */
  readonly marks: readonly string[];
  /** How this person writes them, for example "his 1 has a flag, his 7 has a bar". */
  readonly how: string;
}

/** A reading that was wrong: `read` was put where the person wrote `was`. */
export interface Correction {
  readonly read: string;
  readonly was: string;
  /** A few characters around the place, as corrected. */
  readonly context?: string;
  /** How many times it was seen. */
  readonly count: number;
}

export interface StyleSheet {
  readonly version: typeof STYLE_VERSION;
  readonly confusables: readonly Confusable[];
  readonly corrections: readonly Correction[];
  /** Free notes, for example "writes x as two back-to-back curves". */
  readonly notes?: readonly string[];
}

export function emptyStyle(): StyleSheet {
  return { version: STYLE_VERSION, confusables: [], corrections: [] };
}

/** The default size of the prompt section, in characters. */
export const STYLE_SECTION_LIMIT = 1200;

/**
 * The style sheet as a short prompt section: notes, then confusables, then corrections most
 * seen first. Whole lines only, stopping before `maxChars`; empty when there is nothing to say.
 */
export function styleSection(options: { style: StyleSheet; maxChars?: number }): string {
  const max = options.maxChars ?? STYLE_SECTION_LIMIT;
  const { style } = options;
  const lines: string[] = [
    ...(style.notes ?? []).map((n) => `- ${n}`),
    ...style.confusables.map((c) => `- ${c.marks.map((m) => JSON.stringify(m)).join(" / ")}: ${c.how}`),
    ...[...style.corrections]
      .sort((a, b) => b.count - a.count)
      .map((c) => {
        const where = c.context ? ` (in ${JSON.stringify(c.context)})` : "";
        return `- once read as ${JSON.stringify(c.read)} but written ${JSON.stringify(c.was)}${where}${c.count > 1 ? `, ${c.count} times` : ""}`;
      }),
  ];
  let out = "";
  for (const line of lines) {
    const next = out.length === 0 ? line : `${out}\n${line}`;
    if (next.length > max) break;
    out = next;
  }
  return out;
}

/** The longest change kept as a correction; longer changes are rewrites, not misreadings. */
export const MAX_CORRECTION_LENGTH = 4;
export const MAX_CORRECTIONS = 60;
const CONTEXT = 3;

/** The misreadings between one reading's content and its corrected form. */
export function corrections(options: { read: string; corrected: string }): Correction[] {
  const a = options.read;
  const b = options.corrected;
  const out: Correction[] = [];
  for (const raw of hunks(a, b)) {
    const h = widen(raw, a, b);
    const read = a.slice(h.aStart, h.aEnd);
    const was = b.slice(h.bStart, h.bEnd);
    if (read.length > MAX_CORRECTION_LENGTH || was.length > MAX_CORRECTION_LENGTH) continue;
    if (read.trim() === "" || was.trim() === "") continue;
    const context = b.slice(Math.max(0, h.bStart - CONTEXT), Math.min(b.length, h.bEnd + CONTEXT));
    out.push({ read, was, context, count: 1 });
  }
  return out;
}

const comparable = (block: Pick<Block, "text" | "latex">): string =>
  block.latex !== undefined ? normaliseLatex(block.latex) : normaliseText(blockContent(block));

/**
 * The style sheet updated with what a correction taught: blocks are paired by position, and
 * each short change between the reading and the corrected blocks adds or counts a correction.
 * Content is compared after normalisation, so spacing edits teach nothing. Pure.
 */
export function learnFrom(options: {
  style: StyleSheet;
  reading: Pick<Reading, "blocks">;
  corrected: { readonly blocks: readonly Pick<Block, "text" | "latex">[] };
  maxCorrections?: number;
}): StyleSheet {
  const merged = new Map<string, Correction>();
  const key = (c: Pick<Correction, "read" | "was">) => JSON.stringify([c.read, c.was]);
  for (const c of options.style.corrections) merged.set(key(c), c);
  const n = Math.min(options.reading.blocks.length, options.corrected.blocks.length);
  for (let i = 0; i < n; i++) {
    const read = comparable(options.reading.blocks[i]!);
    const corrected = comparable(options.corrected.blocks[i]!);
    for (const c of corrections({ read, corrected })) {
      const old = merged.get(key(c));
      merged.delete(key(c)); // re-inserted last, so the newest sorts after older ties
      merged.set(key(c), old ? { ...c, count: old.count + 1 } : c);
    }
  }
  const limit = options.maxCorrections ?? MAX_CORRECTIONS;
  const all = [...merged.values()];
  const kept = all
    .map((c, i) => ({ c, i }))
    .sort((x, y) => y.c.count - x.c.count || y.i - x.i)
    .slice(0, limit)
    .sort((x, y) => x.i - y.i)
    .map((x) => x.c);
  return { ...options.style, corrections: kept };
}
