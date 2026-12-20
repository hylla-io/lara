/**
 * Checks the numbers the converter gives (cnxml.ts) against a book's old text extracted from its
 * PDF, where a number and the words after it survived. The PDF text lost its mathematics, but
 * its words are there: an item matches when the first words the PDF prints after its number
 * appear, in order, at the start of the converted statement (or title, for an example). Only
 * PDF items with at least MIN_WORDS words are compared; the rest are counted as not comparable.
 */
import type { BookStyle, SourceItem } from "./cnxml.ts";

export const MIN_WORDS = 3;
/** Words of the PDF item compared, at most. */
export const COMPARED_WORDS = 6;
/** How far into the converted statement the PDF's words may be found. */
export const SEARCH_WORDS = 40;

export interface NumberMismatch {
  where: string;
  label: string;
  pdf: string;
  source: string;
}

export interface NumberCheck {
  /** PDF items with enough words, per kind. */
  compared: Record<string, number>;
  matched: Record<string, number>;
  /** PDF items whose number the conversion does not have at that place. */
  missing: Record<string, number>;
  mismatched: NumberMismatch[];
  /** Up to a few matched pairs, to read. */
  samples: { label: string; pdf: string; source: string }[];
}

/** Lower-case words of two letters or more, mathematics and images left out. */
export function plainWords(text: string): string[] {
  return text
    .replace(/\\\$/gu, " ")
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/gu, " ")
    .replace(/\[(?:image|Figure|Table)[^\]]*\]/gu, " ")
    .replace(/\*\*/gu, " ")
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((w) => w.length >= 2);
}

/** True when the PDF's words are found in order near the start of the converted text, the first of them first. */
export function wordsAgree(pdf: readonly string[], source: readonly string[]): boolean {
  if (pdf.length === 0 || source.length === 0 || pdf[0] !== source[0]) return false;
  let j = 0;
  for (const w of pdf) {
    while (j < Math.min(source.length, SEARCH_WORDS) && source[j] !== w) j++;
    if (j >= Math.min(source.length, SEARCH_WORDS)) return false;
    j++;
  }
  return true;
}

interface Found {
  kind: "exercise" | "try-it" | "checkpoint" | "example";
  key: string;
  label: string;
  words: string[];
  line: string;
}

/** The book's text up to its answer key (whose numbered answers would read as exercises). */
function body(text: string): string[] {
  const lines = text.split("\n");
  const from = Math.floor(lines.length * 0.05);
  const end = lines.findIndex((l, i) => i > from && /^\s*Answer Key\s*$/u.test(l));
  return end < 0 ? lines : lines.slice(0, end);
}

/** The numbered items the PDF text prints, with where they are and their first words. */
export function pdfItems(text: string, style: BookStyle): Found[] {
  const out: Found[] = [];
  let chapter = 0;
  let where = "";
  let part: "body" | "exercises" | "review" | "practice" = "body";
  const lines = body(text);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let m: RegExpExecArray | null;
    if (style === "precalculus" && (m = /^\s*(\d+)\.(\d+) SECTION EXERCISES\s*$/u.exec(line))) {
      chapter = Number(m[1]);
      where = m[1] + "." + m[2];
      part = "exercises";
      continue;
    }
    if (style === "calculus" && (m = /^\s*SECTION (\d+)\.(\d+) EXERCISES\s*$/u.exec(line))) {
      chapter = Number(m[1]);
      where = m[1] + "." + m[2];
      part = "exercises";
      continue;
    }
    if (/^\s*Review Exercises\s*$/u.test(line)) {
      part = "review";
      continue;
    }
    if (/^\s*Practice Test\s*$/u.test(line)) {
      part = "practice";
      continue;
    }
    // A new section's text: "1.2 Domain and Range" as a heading ends the exercises before it.
    if (/^\s*(?:\d+)\.(?:\d+) [A-Z][a-z]/u.test(line) && !/ • /u.test(line) && part !== "body" && !/\s{3,}/u.test(line.trim())) part = "body";
    if ((m = /^\s*TRY IT\s+#(\d+)\s+(.*)$/u.exec(line))) {
      out.push({ kind: "try-it", key: "seq", label: "Try It #" + m[1], words: plainWords(m[2]!).slice(0, COMPARED_WORDS), line: line.trim() });
      continue;
    }
    if ((m = /^\s*EXAMPLE (\d+(?:\.\d+)?)\s*$/u.exec(line))) {
      const next = lines.slice(i + 1, i + 4).find((l) => l.trim() !== "") ?? "";
      out.push({ kind: "example", key: "seq", label: "Example " + m[1], words: plainWords(next).slice(0, COMPARED_WORDS), line: next.trim() });
      continue;
    }
    if (style === "calculus" && part === "body" && (m = /^\s*(\d+)\.(\d+)\s{3,}([A-Za-z].*)$/u.exec(line)) && Number(m[1]) === chapter + (where === "" ? 1 : 0) - (where === "" ? 1 : 0) + 0) {
      out.push({ kind: "checkpoint", key: "seq", label: "Checkpoint " + m[1] + "." + m[2], words: plainWords(m[3]!).slice(0, COMPARED_WORDS), line: line.trim() });
      continue;
    }
    if (part === "body") continue;
    // Exercises: one or more columns, each "N. words".
    for (const seg of line.matchAll(/(?:^|\s{2,})(\d{1,3})\.\s+(?!\d{1,3}\.\s)(.+?)(?=\s{2,}\d{1,3}\.\s|\s{2,}$|$)/gu)) {
      const n = seg[1]!;
      // A column's words end where the next column's number starts.
      const words = seg[2]!.split(/\s\d{1,3}\.\s/u)[0]!;
      const key = style === "calculus" ? "c" + chapter + "#" + n : part === "exercises" ? where + "#" + n : "c" + chapter + "-" + part + "#" + n;
      out.push({ kind: "exercise", key, label: (style === "calculus" ? "chapter " + chapter : part === "exercises" ? where : "chapter " + chapter + " " + part) + " exercise " + n, words: plainWords(words).slice(0, COMPARED_WORDS), line: seg[0]!.trim() });
    }
  }
  return out;
}

/** The key the PDF side uses for a converted exercise. */
function itemKey(it: SourceItem, style: BookStyle): string {
  if (style === "calculus") return "c" + it.chapter + "#" + it.number;
  if (it.part === "section-exercises") return (it.section ?? "") + "#" + it.number;
  return "c" + it.chapter + "-" + (it.part === "review-exercises" ? "review" : "practice") + "#" + it.number;
}

/** Compares the PDF's numbered items with the converted ones. */
export function checkNumbers(pdfText: string, items: readonly SourceItem[], style: BookStyle, samples = 5): NumberCheck {
  const found = pdfItems(pdfText, style);
  const r: NumberCheck = { compared: {}, matched: {}, missing: {}, mismatched: [], samples: [] };
  const inc = (m: Record<string, number>, k: string): void => {
    m[k] = (m[k] ?? 0) + 1;
  };
  const exercises = new Map(items.filter((i) => i.kind === "exercise").map((i) => [itemKey(i, style), i]));
  const seqs: Record<string, SourceItem[]> = {
    "try-it": items.filter((i) => i.kind === "try-it"), checkpoint: items.filter((i) => i.kind === "checkpoint"), example: items.filter((i) => i.kind === "example"),
  };
  // The PDF's sequence items are matched by label in print order: the next converted item with that label.
  const cursor: Record<string, number> = { "try-it": 0, checkpoint: 0, example: 0 };
  for (const f of found) {
    if (f.words.length < MIN_WORDS) continue;
    let it: SourceItem | undefined;
    if (f.kind === "exercise") it = exercises.get(f.key);
    else {
      // The next converted item with that label whose words agree, within a short reach; else the next with that label, to report.
      const list = seqs[f.kind]!;
      const from = cursor[f.kind]!;
      const textOf = (x: SourceItem): string => (f.kind === "example" ? (x.title ?? x.statement) : [x.title ?? "", x.statement].join(" "));
      let at = list.findIndex((x, i) => i >= from && i - from < 40 && x.label === f.label && wordsAgree(f.words, plainWords(textOf(x))));
      if (at < 0) at = list.findIndex((x, i) => i >= from && i - from < 40 && x.label === f.label);
      if (at >= 0) {
        const found = list[at]!;
        it = found;
        if (wordsAgree(f.words, plainWords(textOf(found)))) cursor[f.kind] = at + 1;
      }
    }
    inc(r.compared, f.kind);
    if (it === undefined) {
      inc(r.missing, f.kind);
      r.mismatched.push({ where: f.label, label: "(none)", pdf: f.line, source: "" });
      continue;
    }
    const text = f.kind === "example" ? (it.title ?? it.statement) : [it.title ?? "", it.statement].join(" ");
    if (wordsAgree(f.words, plainWords(text))) {
      inc(r.matched, f.kind);
      if (r.samples.length < samples && f.kind === "exercise") r.samples.push({ label: f.label, pdf: f.line, source: it.statement.slice(0, 160) });
    } else r.mismatched.push({ where: f.label, label: it.label, pdf: f.line.slice(0, 160), source: text.slice(0, 160) });
  }
  return r;
}
