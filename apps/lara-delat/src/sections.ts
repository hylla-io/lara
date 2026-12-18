/**
 * Sections: a page is made of sections, each one kind (ink, typed text, or an explainer), in the
 * order of their order keys. The text is the truth: an ink section points at its strokes and at
 * the reading that turned them into text, and a text or explainer section holds its text and
 * LaTeX as blocks, so every section can be searched as text. How a section is shown (typed, or in
 * the person's own idealized hand) is a choice kept with it, never a second copy of the text.
 *
 * This module checks the parts the section kinds share; kinds.ts reads the entries.
 */
import { ContractError, exactKeys } from "./entry.ts";

export const SECTION_KINDS = ["ink", "text", "explainer"] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

/** How an explainer is written: the five ways the agent can explain. */
export const EXPLAINER_STYLES = ["learn", "atlas", "walk", "machine", "wild"] as const;
export type ExplainerStyle = (typeof EXPLAINER_STYLES)[number];

export const SHOW_AS = ["typed", "hand"] as const;
export type ShowAs = (typeof SHOW_AS)[number];
export const SPELLINGS = ["as-written", "corrected"] as const;
export type Spelling = (typeof SPELLINGS)[number];

/** A marked span of a block's text (a text block) or LaTeX (a math block), in UTF-16 code units, from inclusive, to exclusive. */
export interface Highlight {
  readonly from: number;
  readonly to: number;
  /** The mark's name, such as "key" or "question": 1 to 32 of a-z, 0-9 and -, starting with a letter. */
  readonly mark: string;
}

/** One block of a section's text: prose (text) or a formula (math, its LaTeX, with optional plain text beside it). */
export interface SectionBlock {
  readonly kind: "text" | "math";
  readonly text?: string;
  readonly latex?: string;
  readonly highlights?: readonly Highlight[];
}

export interface InkContent {
  /** The strokes the section holds, by id. */
  readonly strokeIds: readonly string[];
  /** The reading that is this ink's text, when it has been read. */
  readonly readingId?: string;
}

export interface TextContent {
  readonly blocks: readonly SectionBlock[];
}

export interface ExplainerContent {
  readonly style: ExplainerStyle;
  readonly blocks: readonly SectionBlock[];
}

/** A section's content, named by its kind. */
export type SectionContent =
  | { readonly kind: "ink"; readonly ink: InkContent }
  | { readonly kind: "text"; readonly text: TextContent }
  | { readonly kind: "explainer"; readonly explainer: ExplainerContent };

/** How the section is drawn in the person's hand. */
export interface HandShow {
  /** How much of the sloppiness is removed: 0 keeps it all, 1 removes it all. */
  readonly clean: number;
  readonly spelling: Spelling;
  /** The seed of the hand's jitter, so the same section looks the same each time: a whole number from 0 to 4294967295. */
  readonly seed: number;
}

export interface SectionShow {
  readonly as: ShowAs;
  readonly hand?: HandShow;
}

export const MAX_SECTION_BLOCKS = 200;
export const MAX_BLOCK_TEXT = 20_000;
export const MAX_HIGHLIGHTS = 200;
export const MAX_SECTION_STROKES = 10_000;
export const MAX_ORDER_KEY = 128;

const SECTION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MARK = /^[a-z][a-z0-9-]{0,31}$/;
/** Base-62 digits in their sort order (0-9, A-Z, a-z are in code-unit order). */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/** A key is the digits of a fraction after its point; a last 0 would let two keys mean one place. */
const ORDER_KEY = new RegExp("^[0-9A-Za-z]{0," + (MAX_ORDER_KEY - 1) + "}[1-9A-Za-z]$");

/** A section id: it is in URLs (/api/sections/<id>), so 1 to 128 of A-Z, a-z, 0-9, ".", "_" and "-", starting with a letter or digit. */
export const isSectionId = (v: unknown): v is string => typeof v === "string" && SECTION_ID.test(v);

/** An order key: 1 to 128 base-62 digits (0-9, A-Z, a-z), not ending in 0. Keys sort as plain strings. */
export const isOrderKey = (v: unknown): v is string => typeof v === "string" && ORDER_KEY.test(v);

/** Sections in their order: by order key as a plain string, then by id when two devices chose the same key. */
export function compareSections(a: { readonly order: string; readonly id: string }, b: { readonly order: string; readonly id: string }): number {
  if (a.order !== b.order) return a.order < b.order ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a === "" ? 0 : DIGITS.indexOf(a[0]!);
  const db = b === null ? DIGITS.length : DIGITS.indexOf(b[0]!);
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]!;
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da]! + midpoint(a.slice(1), null);
}

/**
 * An order key between two others (null: the start or the end), so a section is put in place
 * without renumbering the rest, and two devices can each insert on their own. Throws
 * ContractError when a key is malformed or before is not below after.
 */
export function orderBetween(before: string | null, after: string | null): string {
  if (before !== null && !isOrderKey(before)) throw new ContractError("before is not an order key");
  if (after !== null && !isOrderKey(after)) throw new ContractError("after is not an order key");
  if (before !== null && after !== null && !(before < after)) throw new ContractError("before must sort below after");
  const key = midpoint(before ?? "", after);
  if (key.length > MAX_ORDER_KEY) throw new ContractError("no room for a key between these; give the sections new keys");
  return key;
}

const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

function text(v: unknown, what: string): string {
  if (typeof v !== "string" || v.length > MAX_BLOCK_TEXT) throw new ContractError(what + " must be text of at most " + MAX_BLOCK_TEXT + " characters");
  return v;
}

function highlights(v: unknown, length: number, what: string): Highlight[] {
  if (!Array.isArray(v) || v.length > MAX_HIGHLIGHTS) throw new ContractError(what + " must be a list of at most " + MAX_HIGHLIGHTS);
  return v.map((h, i) => {
    const o = exactKeys(h, what + "[" + i + "]", ["from", "to", "mark"]);
    if (!isWhole(o.from) || !isWhole(o.to) || o.from < 0 || o.to <= o.from || o.to > length) {
      throw new ContractError(what + "[" + i + "] must have whole from and to with 0 <= from < to <= " + length);
    }
    if (typeof o.mark !== "string" || !MARK.test(o.mark)) throw new ContractError(what + "[" + i + "].mark must be 1 to 32 of a-z, 0-9 and -, starting with a letter");
    return { from: o.from, to: o.to, mark: o.mark };
  });
}

/** One block: a text block has text (no LaTeX); a math block has LaTeX and may have text beside it. Highlights mark the text of a text block, the LaTeX of a math block. */
export function readSectionBlock(value: unknown, what = "block"): SectionBlock {
  const o = exactKeys(value, what, ["kind"], ["text", "latex", "highlights"]);
  if (o.kind === "text") {
    if (o.latex !== undefined) throw new ContractError(what + ": a text block has no latex");
    const t = text(o.text, what + ".text");
    return { kind: "text", text: t, ...(o.highlights !== undefined ? { highlights: highlights(o.highlights, t.length, what + ".highlights") } : {}) };
  }
  if (o.kind === "math") {
    const latex = text(o.latex, what + ".latex");
    const t = o.text === undefined ? undefined : text(o.text, what + ".text");
    return {
      kind: "math",
      ...(t !== undefined ? { text: t } : {}),
      latex,
      ...(o.highlights !== undefined ? { highlights: highlights(o.highlights, latex.length, what + ".highlights") } : {}),
    };
  }
  throw new ContractError(what + '.kind must be "text" or "math"');
}

export function readSectionBlocks(value: unknown, what = "blocks"): SectionBlock[] {
  if (!Array.isArray(value) || value.length > MAX_SECTION_BLOCKS) throw new ContractError(what + " must be a list of at most " + MAX_SECTION_BLOCKS + " blocks");
  return value.map((b, i) => readSectionBlock(b, what + "[" + i + "]"));
}

export function readShow(value: unknown, what = "show"): SectionShow {
  const o = exactKeys(value, what, ["as"], ["hand"]);
  if (!(SHOW_AS as readonly unknown[]).includes(o.as)) throw new ContractError(what + '.as must be "typed" or "hand"');
  if (o.hand === undefined) return { as: o.as as ShowAs };
  const h = exactKeys(o.hand, what + ".hand", ["clean", "spelling", "seed"]);
  if (typeof h.clean !== "number" || !(h.clean >= 0 && h.clean <= 1)) throw new ContractError(what + ".hand.clean must be a number from 0 to 1");
  if (!(SPELLINGS as readonly unknown[]).includes(h.spelling)) throw new ContractError(what + '.hand.spelling must be "as-written" or "corrected"');
  if (!isWhole(h.seed) || h.seed < 0 || h.seed > 0xffffffff) throw new ContractError(what + ".hand.seed must be a whole number from 0 to 4294967295");
  return { as: o.as as ShowAs, hand: { clean: h.clean, spelling: h.spelling as Spelling, seed: h.seed } };
}

const isShortId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 128;

/** The content of the given kind, from its key in a payload: ink, text or explainer. */
export function readContent(kind: unknown, value: unknown, what = "section"): SectionContent {
  if (kind === "ink") {
    const o = exactKeys(value, what + ".ink", ["strokeIds"], ["readingId"]);
    if (!Array.isArray(o.strokeIds) || o.strokeIds.length > MAX_SECTION_STROKES || !o.strokeIds.every(isShortId)) {
      throw new ContractError(what + ".ink.strokeIds must be at most " + MAX_SECTION_STROKES + " ids of 1 to 128 characters");
    }
    if (o.readingId !== undefined && !isShortId(o.readingId)) throw new ContractError(what + ".ink.readingId must be an id of 1 to 128 characters");
    return { kind, ink: { strokeIds: [...(o.strokeIds as string[])], ...(o.readingId !== undefined ? { readingId: o.readingId as string } : {}) } };
  }
  if (kind === "text") {
    const o = exactKeys(value, what + ".text", ["blocks"]);
    return { kind, text: { blocks: readSectionBlocks(o.blocks, what + ".text.blocks") } };
  }
  if (kind === "explainer") {
    const o = exactKeys(value, what + ".explainer", ["style", "blocks"]);
    if (!(EXPLAINER_STYLES as readonly unknown[]).includes(o.style)) throw new ContractError(what + ".explainer.style must be one of " + EXPLAINER_STYLES.join(", "));
    return { kind, explainer: { style: o.style as ExplainerStyle, blocks: readSectionBlocks(o.blocks, what + ".explainer.blocks") } };
  }
  throw new ContractError(what + '.kind must be "ink", "text" or "explainer"');
}

/** The one content key a payload holds, or null when it holds none; more than one is refused. */
export function contentKeyOf(payload: Record<string, unknown>, what: string): SectionKind | null {
  const keys = SECTION_KINDS.filter((k) => payload[k] !== undefined);
  if (keys.length > 1) throw new ContractError(what + ": holds more than one of ink, text and explainer");
  return keys[0] ?? null;
}

/** The content as payload keys: { kind, ink } and so on, the form a section has in JSON. */
export function contentFields(content: SectionContent): { kind: SectionKind } & Partial<Record<SectionKind, unknown>> {
  switch (content.kind) {
    case "ink":
      return { kind: "ink", ink: content.ink };
    case "text":
      return { kind: "text", text: content.text };
    case "explainer":
      return { kind: "explainer", explainer: content.explainer };
  }
}
