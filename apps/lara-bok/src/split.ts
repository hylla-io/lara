import type { PageRange } from "karta";
import type { Window, WindowSpan } from "./types.ts";

export interface SplitOptions {
  /** The largest window, in characters. Default 6000. */
  maxChars?: number;
  /** Characters a window shares with the one before it in the same section. Default 400. */
  overlapChars?: number;
}

/** A run of text under one chapter and section heading. */
export interface Segment {
  chapter?: string;
  section?: string;
  start: number;
  end: number;
}

interface Marker {
  at: number;
  page: number;
}

const PAGE_MARKER = /^[ \t]*(?:<!--\s*page\s+(\d+)\s*-->|\[\[?\s*page\s+(\d+)\s*\]?\]|-{2,}\s*page\s+(\d+)\s*-{2,})[ \t]*$/gimu;
const MD_HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/u;
const PLAIN_CHAPTER = /^(?:chapter|part)\s+[\w.]+\b.*$/iu;
const PLAIN_SECTION = /^\d+(?:\.\d+)+\.?\s+\S.*$/u;

/** Page markers the splitter reads: "<!-- page 12 -->", "[page 12]", "[[page 12]]" or "-- page 12 --" alone on a line. */
export function pageMarkers(text: string): Marker[] {
  const out: Marker[] = [];
  for (const m of text.matchAll(PAGE_MARKER)) out.push({ at: m.index, page: Number(m[1] ?? m[2] ?? m[3]) });
  return out;
}

/**
 * Cuts the text at headings. Markdown "#" starts a chapter and "##" a section; deeper headings
 * stay inside their section. In plain text, a line starting "Chapter" or "Part" starts a
 * chapter and a line starting "1.2" starts a section. A segment holding only its heading and
 * page markers is dropped.
 */
export function segments(text: string): Segment[] {
  const cuts: { at: number; body: number; chapter?: string; section?: string }[] = [{ at: 0, body: 0 }];
  let chapter: string | undefined;
  let offset = 0;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    const md = MD_HEADING.exec(trimmed);
    let level = 0;
    let title = "";
    if (md) {
      level = md[1]!.length;
      title = md[2]!;
    } else if (PLAIN_CHAPTER.test(trimmed)) {
      level = 1;
      title = trimmed;
    } else if (PLAIN_SECTION.test(trimmed) && trimmed.length <= 80) {
      level = 2;
      title = trimmed;
    }
    if (level === 1) {
      chapter = title;
      cuts.push({ at: offset, body: offset + line.length, chapter });
    } else if (level === 2) {
      cuts.push({ at: offset, body: offset + line.length, ...(chapter !== undefined ? { chapter } : {}), section: title });
    }
    offset += line.length + 1;
  }
  const out: Segment[] = [];
  cuts.forEach((c, i) => {
    const end = cuts[i + 1]?.at ?? text.length;
    if (text.slice(c.body, end).replace(PAGE_MARKER, "").trim() === "") return;
    out.push({
      ...(c.chapter !== undefined ? { chapter: c.chapter } : {}),
      ...(c.section !== undefined ? { section: c.section } : {}),
      start: c.at,
      end,
    });
  });
  return out;
}

/**
 * The book as windows of at most maxChars, each inside one segment, with overlapChars shared
 * between neighbours in a segment. A window ends at a paragraph break, a line break or a space
 * when one falls in its second half.
 */
export function splitBook(text: string, options: SplitOptions = {}): Window[] {
  const maxChars = options.maxChars ?? 6000;
  const overlap = options.overlapChars ?? 400;
  if (!Number.isInteger(maxChars) || maxChars < 100) throw new Error("splitBook: maxChars must be a whole number of at least 100");
  if (!Number.isInteger(overlap) || overlap < 0 || overlap * 2 >= maxChars)
    throw new Error("splitBook: overlapChars must be a whole number under half of maxChars");
  const markers = pageMarkers(text);
  const windows: Window[] = [];
  for (const seg of segments(text)) {
    let start = seg.start;
    for (;;) {
      const end = seg.end - start <= maxChars ? seg.end : breakBefore(text, start, start + maxChars);
      const span: WindowSpan = {
        ...(seg.chapter !== undefined ? { chapter: seg.chapter } : {}),
        ...(seg.section !== undefined ? { section: seg.section } : {}),
        start,
        end,
      };
      const pages = pagesOf(markers, start, end);
      if (pages) span.pages = pages;
      windows.push({ index: windows.length, text: text.slice(start, end), span });
      if (end >= seg.end) break;
      start = Math.max(start + 1, afterSpace(text, end - overlap, end));
    }
  }
  return windows;
}

/** The best cut at or before `limit`, no earlier than halfway from `start`. */
function breakBefore(text: string, start: number, limit: number): number {
  const floor = start + Math.floor((limit - start) / 2);
  for (const sep of ["\n\n", "\n", " "]) {
    const at = text.lastIndexOf(sep, limit - sep.length);
    if (at >= floor) return at + sep.length;
  }
  return limit;
}

/** The first word start at or after `from`, before `limit`; `from` when there is none. */
function afterSpace(text: string, from: number, limit: number): number {
  for (let i = from; i < limit; i++) if (/\s/u.test(text[i - 1] ?? " ") && !/\s/u.test(text[i]!)) return i;
  return from;
}

/** The pages a character range covers, known once a page marker comes at or before its end. */
function pagesOf(markers: readonly Marker[], start: number, end: number): PageRange | undefined {
  const pageAt = (at: number): number | undefined => {
    let page: number | undefined;
    for (const m of markers) if (m.at <= at) page = m.page;
    return page;
  };
  const to = pageAt(end - 1);
  if (to === undefined) return undefined;
  const from = pageAt(start) ?? markers.find((m) => m.at >= start)?.page ?? to;
  return from <= to ? { from, to } : { from: to, to };
}
