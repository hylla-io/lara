import type { Checked } from "../call-log.ts";

/** The most chapters an outline may list before the run stops; a person can raise it. */
export const DEFAULT_MAX_CHAPTERS = 60;

/** One chapter of Savant's outline, schema-checked. */
export interface OutlineChapter {
  /** As printed: "3", or "A" for a lettered chapter. */
  number: string;
  title: string;
  /** Where it starts, when the outline says: a page or a heading. */
  start?: string;
  sections: string[];
  /** How the course names it in questions and places: "Chapter 3. Title". */
  label: string;
}

/** Savant's outline: its text, for stage B, and its chapters, which stage A asks about one by one. */
export interface Outline {
  text: string;
  chapters: OutlineChapter[];
}

/** The run stops: an outline lists more chapters than the bound. */
export class OutlineRefused extends Error {
  constructor(book: string, chapters: number, bound: number) {
    super(`lara-bok: the outline of ${book} lists ${chapters} chapters, more than the bound of ${bound}; the run stops here and asks about none of them. If the book has that many, give --max-chapters.`);
    this.name = "OutlineRefused";
  }
}

/** The JSON inside an answer given as loose JSON: a code fence, or the outermost braces. */
function jsonIn(text: string): unknown {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/u.exec(text)?.[1];
  const tries = [fenced, text];
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from >= 0 && to > from) tries.push(text.slice(from, to + 1));
  for (const t of tries) {
    if (t === undefined) continue;
    try {
      return JSON.parse(t.trim());
    } catch {
      // try the next
    }
  }
  return undefined;
}

/**
 * Reads Savant's outline answer and checks its shape: {"chapters": [{"number", "title", "start"?,
 * "sections"?}]}, each number given once. Every fault is named, so the retry can fix them.
 */
export function parseOutline(text: string): Checked<OutlineChapter[]> {
  const v = jsonIn(text) as { chapters?: unknown } | undefined;
  if (v === null || typeof v !== "object" || !Array.isArray(v.chapters))
    return { ok: false, faults: ['the outline is not JSON of the form {"chapters": [{"number": "1", "title": "...", "start": "page 3", "sections": ["1.1 ..."]}]}'] };
  if (v.chapters.length === 0) return { ok: false, faults: ["the outline lists no chapter"] };
  const faults: string[] = [];
  const out: OutlineChapter[] = [];
  const seen = new Set<string>();
  v.chapters.forEach((raw, i) => {
    const c = raw as Record<string, unknown> | null;
    const at = `chapters[${i}]`;
    if (c === null || typeof c !== "object") {
      faults.push(`${at}: must be an object`);
      return;
    }
    const n = c.number;
    const number = typeof n === "number" && Number.isInteger(n) && n >= 0 ? String(n)
      : typeof n === "string" && n.trim() !== "" && n.trim().length <= 12 ? (/^\d+$/u.test(n.trim()) ? String(Number(n.trim())) : n.trim()) : undefined;
    const title = typeof c.title === "string" && c.title.trim() !== "" && c.title.length <= 300 ? c.title.trim() : undefined;
    const s = c.start;
    const start = typeof s === "number" && Number.isFinite(s) ? String(s) : typeof s === "string" && s.trim() !== "" ? s.trim() : undefined;
    const sections = c.sections === undefined || c.sections === null ? [] : Array.isArray(c.sections) && c.sections.every((x) => typeof x === "string") ? (c.sections as string[]).map((x) => x.trim()).filter((x) => x !== "") : undefined;
    if (number === undefined) faults.push(`${at}: number must be a whole number or a short string`);
    else if (seen.has(number)) faults.push(`${at}: number ${number} is given twice`);
    if (number !== undefined) seen.add(number);
    if (title === undefined) faults.push(`${at}: title must be a non-empty string`);
    if (s !== undefined && s !== null && start === undefined) faults.push(`${at}: start must be a page, a heading or null`);
    if (sections === undefined) faults.push(`${at}: sections must be a list of strings`);
    if (number === undefined || title === undefined || sections === undefined) return;
    const label = /^chapter\s/iu.test(title) ? title : `Chapter ${number}. ${title}`;
    out.push({ number, title, ...(start !== undefined ? { start } : {}), sections, label });
  });
  return faults.length > 0 ? { ok: false, faults } : { ok: true, value: out };
}

/** The chapter number of a local heading label ("Chapter 3. Title", "CHAPTER 3"), if it has one. */
export function headingNumber(label: string | undefined): string | undefined {
  const m = /^chapter\s+(\d+|[A-Z])\b/iu.exec(label ?? "");
  return m === null ? undefined : /^\d+$/u.test(m[1]!) ? String(Number(m[1])) : m[1]!.toUpperCase();
}
