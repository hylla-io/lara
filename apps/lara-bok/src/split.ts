import type { PageRange } from "karta";
import { CHAPTER_RULE, findChapters } from "./chapters.ts";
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
  /** Front matter before the first chapter, or back matter (solutions, index) after the last, in plain text. */
  matter?: "front" | "back";
  start: number;
  end: number;
}

interface Marker {
  at: number;
  page: number;
}

const PAGE_MARKER = /^[ \t]*(?:<!--\s*page\s+(\d+)\s*-->|\[\[?\s*page\s+(\d+)\s*\]?\]|-{2,}\s*page\s+(\d+)\s*-{2,})[ \t]*$/gimu;
const MD_HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/u;
const PLAIN_SECTION = /^\d+(?:\.\d+)+\.?\s+\S.*$/u;

/** Page markers the splitter reads: "<!-- page 12 -->", "[page 12]", "[[page 12]]" or "-- page 12 --" alone on a line. */
export function pageMarkers(text: string): Marker[] {
  const out: Marker[] = [];
  for (const m of text.matchAll(PAGE_MARKER)) out.push({ at: m.index, page: Number(m[1] ?? m[2] ?? m[3]) });
  return out;
}

/**
 * Cuts the text at headings. Markdown "#" starts a chapter and "##" a section; deeper headings
 * stay inside their section. In plain text, the strict chapter finder (chapters.ts) says which
 * lines start a chapter: only a line that is "Chapter n" and a title, numbers rising by one;
 * "Part" lines group chapters and cut nothing. Back matter after the last chapter (solutions,
 * index) is a chapter of its own, flagged, and in a solutions part each chapter's answers are a
 * section. A line starting "1.2" starts a section. A segment holding only its heading and page
 * markers is dropped.
 */
export function segments(text: string): Segment[] {
  type Cut = { at: number; body: number; chapter?: string; section?: string; matter?: "front" | "back" };
  const found = findChapters(text);
  const plain = new Map<number, { chapter?: string; section?: string; matter?: "back" }>();
  for (const c of found.chapters) plain.set(c.line, { chapter: c.title === undefined || c.heading.endsWith(c.title) ? c.heading : c.heading + ". " + c.title });
  for (const b of found.back) {
    plain.set(b.line, { chapter: b.label, matter: "back" });
    for (const a of b.answers ?? []) plain.set(a.line, { section: a.heading });
  }
  const cuts: Cut[] = [{ at: 0, body: 0, ...(found.chapters.length > 0 ? { matter: "front" as const } : {}) }];
  let chapter: string | undefined;
  let matter: "front" | "back" | undefined = cuts[0]!.matter;
  let offset = 0;
  for (const [i, line] of text.split("\n").entries()) {
    const trimmed = line.trim();
    const md = MD_HEADING.exec(trimmed);
    const p = plain.get(i);
    let level = 0;
    let title = "";
    if (md) {
      level = md[1]!.length;
      title = md[2]!;
    } else if (p?.chapter !== undefined) {
      level = 1;
      title = p.chapter;
    } else if (p?.section !== undefined || (PLAIN_SECTION.test(trimmed) && trimmed.length <= 80)) {
      level = 2;
      title = p?.section ?? trimmed;
    }
    if (level === 1) {
      chapter = title;
      matter = p?.matter;
      cuts.push({ at: offset, body: offset + line.length, chapter, ...(matter ? { matter } : {}) });
    } else if (level === 2) {
      cuts.push({ at: offset, body: offset + line.length, ...(chapter !== undefined ? { chapter } : {}), section: title, ...(matter ? { matter } : {}) });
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
      ...(c.matter !== undefined ? { matter: c.matter } : {}),
      start: c.at,
      end,
    });
  });
  return out;
}

/**
 * A guess at the number of chapters, for a plan that sends nothing: the distinct chapters the
 * splitter finds, back matter aside. The rule is named so the plan can print it.
 */
export function estimateChapters(text: string): { count: number; rule: string } {
  const chapters = new Set<string>();
  for (const s of segments(text)) if (s.chapter !== undefined && s.matter !== "back") chapters.add(s.chapter);
  const markdown = text.split("\n").some((l) => /^#[ \t]+\S/u.test(l.trim()));
  return { count: chapters.size, rule: markdown ? 'top headings ("# ")' : CHAPTER_RULE };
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
