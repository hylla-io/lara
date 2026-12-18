/**
 * A notebook page as a column of sections, as plain data, in lara-server's form (sections.ts and
 * sections-api.ts there, lara-delat's sections.ts for the parts): GET /api/sections?page= lists
 * them in order; POST /api/sections adds one ({ page, section }); POST /api/sections/<id> changes
 * one ({ page, patch }: order, show, or its content); DELETE /api/sections/<id>?page= removes one.
 * A section keeps its kind, so changing the kind adds a new section in its place and removes the
 * old one. Order keys come from lara-delat's orderBetween, so nothing is renumbered.
 *
 * An ink section holds strokes of the page by id and the reading of them; a text section holds
 * text and math blocks with highlights; an explainer holds blocks under one of the agent's styles.
 * Every endpoint here may be missing on an older server: then the page is one ink section.
 */
import type { Block } from "blicka";
import type { HandSettings } from "handstil";
import { EXPLAINER_STYLES, type ExplainerStyle, isSectionId, orderBetween, type SectionBlock, type SectionShow } from "lara-delat";
import { type ReadingRecord, shownBlocks } from "./api.ts";
import { isPageId as isPageText } from "./wire.ts";

export const API_SECTIONS = "/api/sections";
export const API_SEARCH = "/api/search";

export const SECTION_KINDS = ["ink", "text", "explainer"] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];
export const SECTION_KIND_NAMES: Readonly<Record<SectionKind, string>> = { ink: "Ink", text: "Typed text", explainer: "Explainer" };

/** The explainer styles by the names a person reads. */
export const STYLE_NAMES: Readonly<Record<ExplainerStyle, string>> = { learn: "Learn", atlas: "The atlas", walk: "The walk", machine: "The machine", wild: "Wild" };

/**
 * How a section is shown. "typed" and "hand" are kept on the server (show.as); "ink", the ink
 * alone with no reading beside it, is this page's own choice for an ink section, kept on the device.
 */
export const SHOW_AS = ["ink", "typed", "hand"] as const;
export type ShowAs = (typeof SHOW_AS)[number];
export const SHOW_AS_NAMES: Readonly<Record<ShowAs, string>> = { ink: "My ink", typed: "Typed", hand: "In my hand" };

export type Spelling = "as-written" | "corrected";

export interface Section {
  readonly id: string;
  readonly order: string;
  readonly kind: SectionKind;
  /** The page's own ink section of a page made before sections; it becomes real on its first change. */
  readonly implicit: boolean;
  /** An ink section's strokes, by id, and the reading of them. */
  readonly strokeIds: readonly string[];
  readonly readingId?: string;
  /** A text or explainer section's blocks. */
  readonly blocks: readonly SectionBlock[];
  readonly style?: ExplainerStyle;
  readonly show: SectionShow;
}

export const DEFAULT_SHOW: SectionShow = { as: "typed" };
export const MAX_SECTIONS = 500;
const MAX_TEXT = 20_000;
/** The mark a highlight made with the Highlight button carries. */
export const HIGHLIGHT_MARK = "key";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isPageId = (v: unknown): v is string => typeof v === "string" && isPageText(v);
const str = (v: unknown, max = MAX_TEXT): string | undefined => (typeof v === "string" ? v.slice(0, max) : undefined);

function parseBlocks(v: unknown): SectionBlock[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 200).flatMap((b): SectionBlock[] => {
    if (!isObj(b)) return [];
    const highlights = Array.isArray(b.highlights)
      ? b.highlights.flatMap((h) => (isObj(h) && Number.isSafeInteger(h.from) && Number.isSafeInteger(h.to) && typeof h.mark === "string" ? [{ from: h.from as number, to: h.to as number, mark: h.mark }] : []))
      : [];
    const hl = highlights.length > 0 ? { highlights } : {};
    if (b.kind === "text" && typeof b.text === "string") return [{ kind: "text", text: str(b.text)!, ...hl }];
    if (b.kind === "math" && typeof b.latex === "string") return [{ kind: "math", latex: str(b.latex)!, ...(typeof b.text === "string" ? { text: str(b.text)! } : {}), ...hl }];
    return [];
  });
}

function parseShow(v: unknown): SectionShow {
  if (!isObj(v) || (v.as !== "typed" && v.as !== "hand")) return DEFAULT_SHOW;
  const h = v.hand;
  const hand =
    isObj(h) && typeof h.clean === "number" && h.clean >= 0 && h.clean <= 1 && (h.spelling === "as-written" || h.spelling === "corrected") && Number.isSafeInteger(h.seed) && (h.seed as number) >= 0
      ? { hand: { clean: h.clean, spelling: h.spelling as Spelling, seed: h.seed as number } }
      : {};
  return { as: v.as, ...hand };
}

/** One section of GET /api/sections, or undefined when it does not read. */
export function parseSection(v: unknown): Section | undefined {
  if (!isObj(v) || !isSectionId(v.id) || typeof v.order !== "string" || !(SECTION_KINDS as readonly unknown[]).includes(v.kind)) return undefined;
  const kind = v.kind as SectionKind;
  const ink = isObj(v.ink) ? v.ink : {};
  const content = isObj(v[kind]) ? (v[kind] as Obj) : {};
  const style = (EXPLAINER_STYLES as readonly unknown[]).includes(content.style) ? { style: content.style as ExplainerStyle } : {};
  return {
    id: v.id,
    order: v.order,
    kind,
    implicit: v.implicit === true,
    strokeIds: kind === "ink" && Array.isArray(ink.strokeIds) ? ink.strokeIds.filter((x): x is string => typeof x === "string") : [],
    ...(kind === "ink" && typeof ink.readingId === "string" ? { readingId: ink.readingId } : {}),
    blocks: kind === "ink" ? [] : parseBlocks(content.blocks),
    ...(kind === "explainer" ? style : {}),
    show: parseShow(v.show),
  };
}

/** GET /api/sections?page=<id>: { page, sections } in page order; undefined when the reply does not read. */
export function parseSections(value: unknown): Section[] | undefined {
  if (!isObj(value) || !Array.isArray(value.sections)) return undefined;
  const seen = new Set<string>();
  const out: Section[] = [];
  for (const raw of value.sections.slice(0, MAX_SECTIONS)) {
    const s = parseSection(raw);
    if (s === undefined || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

/** The section of a POST reply ({ section }). */
export const parseSectionReply = (value: unknown): Section | undefined => (isObj(value) ? parseSection(value.section) : undefined);

export const sectionsPath = (page: string): string => API_SECTIONS + "?page=" + encodeURIComponent(page);
export const sectionPath = (id: string): string => API_SECTIONS + "/" + encodeURIComponent(id);
export const removePath = (page: string, id: string): string => sectionPath(id) + "?page=" + encodeURIComponent(page);

/** A section's content as the server takes it: { kind, ink | text | explainer }. */
function contentOf(s: Section): Obj {
  if (s.kind === "ink") return { kind: "ink", ink: { strokeIds: s.strokeIds, ...(s.readingId === undefined ? {} : { readingId: s.readingId }) } };
  if (s.kind === "text") return { kind: "text", text: { blocks: s.blocks } };
  return { kind: "explainer", explainer: { style: s.style ?? "learn", blocks: s.blocks } };
}

/** POST /api/sections: { page, section: { id, order, kind, <content>, show } }. */
export function addBody(page: string, s: Section): string {
  return JSON.stringify({ page, section: { id: s.id, order: s.order, ...contentOf(s), show: s.show } });
}

/** POST /api/sections/<id>: { page, patch }, the patch one of order, show or the content. */
export type Patch = { readonly order: string } | { readonly show: SectionShow } | { readonly content: Section };
export function patchBody(page: string, patch: Patch): string {
  const p = "content" in patch ? (({ kind: _k, ...rest }) => rest)(contentOf(patch.content)) : patch;
  return JSON.stringify({ page, patch: p });
}

/** The page as one ink section: what an older server, or no server, gives. */
export function oneInkSection(): Section[] {
  return [{ ...blankSection("all-ink", "ink", "V"), implicit: true }];
}

export function blankSection(id: string, kind: SectionKind, order: string): Section {
  return { id, order, kind, implicit: false, strokeIds: [], blocks: [], ...(kind === "explainer" ? { style: "learn" as const } : {}), show: DEFAULT_SHOW };
}

/** The order key for a new section above or below the one at `index` (at the end when index is out of range). */
export function orderAt(list: readonly Section[], index: number, where: "above" | "below"): string {
  if (index < 0 || index >= list.length) return orderBetween(list.at(-1)?.order ?? null, null);
  const before = where === "above" ? (list[index - 1]?.order ?? null) : list[index]!.order;
  const after = where === "above" ? list[index]!.order : (list[index + 1]?.order ?? null);
  return orderBetween(before, after);
}

/** The order key that moves a section `by` places (−1 up, +1 down), or undefined when it cannot move. */
export function moveOrder(list: readonly Section[], id: string, by: -1 | 1): string | undefined {
  const i = list.findIndex((s) => s.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return undefined;
  const rest = list.filter((s) => s.id !== id);
  // In the list without it, place j lies between the neighbour it passes and the one beyond.
  return orderBetween(rest[j - 1]?.order ?? null, rest[j]?.order ?? null);
}

/** The list in order: by order key, then id, as lara-delat's compareSections. */
export function sorted(list: readonly Section[]): Section[] {
  return [...list].sort((a, b) => (a.order !== b.order ? (a.order < b.order ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The section that takes the place of one whose kind changes: a new id, an order just after the
 * old one's, and what content carries over: blocks between text and explainer, an ink section's
 * reading as typed text, and nothing into ink. The old section is then removed.
 */
export function replacementFor(list: readonly Section[], id: string, kind: SectionKind, newId: string, readingBlocks: readonly SectionBlock[] = []): Section | undefined {
  const i = list.findIndex((s) => s.id === id);
  const old = list[i];
  if (old === undefined || old.kind === kind) return undefined;
  const order = orderBetween(old.order, list[i + 1]?.order ?? null);
  const blocks = kind === "ink" ? [] : old.kind === "ink" ? readingBlocks : old.blocks;
  return { ...blankSection(newId, kind, order), blocks, show: old.show };
}

// ---- text: blocks and the one string a person edits -------------------------------------------

/** A highlighted span of the edited text, in UTF-16 offsets, start before end. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** Spans inside the text, sorted, overlaps joined; empty and out-of-range ones dropped. */
export function normaliseSpans(list: readonly Span[], length: number): Span[] {
  const spans = list
    .map((h) => ({ start: Math.max(0, Math.min(length, Math.floor(h.start))), end: Math.max(0, Math.min(length, Math.floor(h.end))) }))
    .filter((h) => Number.isFinite(h.start) && Number.isFinite(h.end) && h.end > h.start)
    .sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const h of spans) {
    const last = out[out.length - 1];
    if (last && h.start <= last.end) out[out.length - 1] = { start: last.start, end: Math.max(last.end, h.end) };
    else out.push(h);
  }
  return out;
}

/** A section's blocks as the one string a person edits (math between $ signs) and its highlights in that string. */
export function sourceOf(blocks: readonly SectionBlock[]): { readonly text: string; readonly spans: Span[] } {
  let text = "";
  const spans: Span[] = [];
  for (const b of blocks) {
    const body = b.kind === "math" ? (b.latex ?? "") : (b.text ?? "");
    const at = text.length + (b.kind === "math" ? 1 : 0);
    for (const h of b.highlights ?? []) spans.push({ start: at + h.from, end: at + h.to });
    text += b.kind === "math" ? "$" + body + "$" : body;
  }
  return { text, spans: normaliseSpans(spans, text.length) };
}

const MATH = /\$([^$\n]+)\$/g;

/** The edited string back as blocks: text, and math for each $…$; each highlight goes to the blocks it covers. */
export function blocksOf(text: string, spans: readonly Span[]): SectionBlock[] {
  const parts: { kind: "text" | "math"; start: number; end: number }[] = [];
  let last = 0;
  for (const m of text.matchAll(MATH)) {
    if (m.index > last) parts.push({ kind: "text", start: last, end: m.index });
    parts.push({ kind: "math", start: m.index + 1, end: m.index + m[0].length - 1 });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", start: last, end: text.length });
  return parts.map((p): SectionBlock => {
    const body = text.slice(p.start, p.end);
    const highlights = normaliseSpans(spans, text.length)
      .map((s) => ({ from: Math.max(0, s.start - p.start), to: Math.min(body.length, s.end - p.start), mark: HIGHLIGHT_MARK }))
      .filter((h) => h.to > h.from);
    const hl = highlights.length > 0 ? { highlights } : {};
    return p.kind === "math" ? { kind: "math", latex: body, ...hl } : { kind: "text", text: body, ...hl };
  });
}

/** A piece of a text section as it is shown: plain or math, highlighted or not. */
export interface Run {
  readonly text: string;
  readonly math: boolean;
  readonly highlight: boolean;
}

/** The blocks as runs to show: each block cut where its highlights start and end; math is one run. */
export function blockRuns(blocks: readonly SectionBlock[]): Run[] {
  const runs: Run[] = [];
  for (const b of blocks) {
    const hs = b.highlights ?? [];
    if (b.kind === "math") {
      runs.push({ text: b.latex ?? "", math: true, highlight: hs.length > 0 });
      continue;
    }
    const t = b.text ?? "";
    const cuts = [...new Set([0, t.length, ...hs.flatMap((h) => [Math.max(0, Math.min(t.length, h.from)), Math.max(0, Math.min(t.length, h.to))])])].sort((x, y) => x - y);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i]!;
      const z = cuts[i + 1]!;
      const highlight = hs.some((h) => h.from <= a && z <= h.to);
      const prev = runs[runs.length - 1];
      if (prev && !prev.math && prev.highlight === highlight) runs[runs.length - 1] = { ...prev, text: prev.text + t.slice(a, z) };
      else runs.push({ text: t.slice(a, z), math: false, highlight });
    }
  }
  return runs.filter((r) => r.text !== "");
}

/** Section blocks from a reading's blocks: text as text, math as math, figures and crossed-out ink left out. */
export function blocksFromReading(blocks: readonly Block[]): SectionBlock[] {
  return blocks.flatMap((b): SectionBlock[] => {
    if (b.kind === "math" && b.latex) return [{ kind: "math", latex: b.latex.slice(0, MAX_TEXT) }];
    if (b.kind === "text" && b.text) return [{ kind: "text", text: b.text.slice(0, MAX_TEXT) }];
    return [];
  });
}

// ---- ink sections and their readings ----------------------------------------------------------

/** The readings of an ink section: the one it names, and any that read its strokes; every one for the page's implicit section. */
export function sectionReadings(section: Section, records: readonly ReadingRecord[]): ReadingRecord[] {
  if (section.implicit) return [...records];
  const held = new Set(section.strokeIds);
  return records.filter((r) => r.id === section.readingId || r.strokeIds.some((id) => held.has(id)));
}

/**
 * The strokes the surface's ink section holds after a change of ink: every visible stroke no other
 * ink section holds, in page order. New strokes join it; erased ones leave it.
 */
export function surfaceStrokeIds(list: readonly Section[], activeId: string, visible: readonly string[]): string[] {
  const others = new Set(list.filter((s) => s.kind === "ink" && s.id !== activeId).flatMap((s) => s.strokeIds));
  return visible.filter((id) => !others.has(id));
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
export { sameIds };

// ---- in my hand -------------------------------------------------------------------------------

const blockText = (b: Block): string => (b.text ?? b.latex ?? "").trim();

/** The text of readings, to write back in the person's hand: as read, or with their corrections (else as read), a block a line. */
export function readingText(records: readonly ReadingRecord[], spelling: Spelling): string {
  return records
    .flatMap((r) => (spelling === "corrected" ? shownBlocks(r) : r.reading.blocks))
    .filter((b) => b.kind !== "figure" && b.kind !== "crossed-out")
    .map(blockText)
    .filter((t) => t !== "")
    .join("\n");
}

/**
 * How clean the hand writes: 0 is as loose as the person's own samples (the hand as fitted), 1 is
 * the ideal letters with no jitter, and between the two the jitter shrinks evenly.
 */
export function cleanSettings(settings: Pick<HandSettings, "jitterScale">, clean: number): { readonly jitterScale: number } {
  const c = Number.isFinite(clean) ? Math.max(0, Math.min(1, clean)) : 0;
  return { jitterScale: Math.max(0, settings.jitterScale * (1 - c)) };
}

export const cleanWords = (clean: number): string => Math.round(Math.max(0, Math.min(1, clean)) * 100) + "% of the way to your ideal letters";

// ---- search -----------------------------------------------------------------------------------

export interface SearchHit {
  readonly page: string;
  readonly section?: string;
  readonly snippet: string;
}

/** GET /api/search?q=: { hits: [{ page, section | null, reading?, snippet, score }] }, best first; at most 50 kept. */
export function parseSearch(value: unknown): SearchHit[] {
  const list = isObj(value) && Array.isArray(value.hits) ? value.hits : [];
  return list.slice(0, 50).flatMap((h): SearchHit[] => {
    if (!isObj(h) || !isPageId(h.page)) return [];
    const snippet = typeof h.snippet === "string" ? h.snippet.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    return [{ page: h.page, ...(isSectionId(h.section) ? { section: h.section } : {}), snippet }];
  });
}

export const MAX_QUERY = 200;
export const searchPath = (q: string): string => API_SEARCH + "?q=" + encodeURIComponent(q.trim().slice(0, MAX_QUERY));

/** Where a hit opens: its page, at its section. */
export function hitHref(hit: SearchHit): string {
  return "/?page=" + encodeURIComponent(hit.page) + (hit.section === undefined ? "" : "#section-" + encodeURIComponent(hit.section));
}

export function searchSummary(q: string, hits: number): string {
  return hits === 0 ? "Nothing found for “" + q + "”." : hits + (hits === 1 ? " place found" : " places found") + " for “" + q + "”.";
}

/** A plain sentence for a sections or search request that did not work, with the server's own message when it sent one. */
export function sectionsFailure(status: number | null, what: "load" | "save" | "search", said = ""): string {
  if (status === 404 || status === 405) {
    if (what === "search") return "This server cannot search yet.";
    return what === "load" ? "This server does not keep sections yet, so this page is one ink section." : "This server does not keep sections yet, so this change lasts only while the page is open.";
  }
  if (status === null) return what === "save" ? "Not saved: the server cannot be reached. The change lasts while the page is open." : "The server cannot be reached right now.";
  return (what === "save" ? "Not saved" : "That did not work") + " (the server answered " + status + (said ? ": " + said : "") + ").";
}
