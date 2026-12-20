/**
 * The statement repair's second pass, by section. The first pass asked Savant once a chapter for
 * every thin problem of it; for the chapters that still hold thin problems this pass asks again in
 * groups of at most SECTION_BATCH, one section or a few whole sections a group, each item listed
 * with its label as printed (an exercise number, "Example 9", "Try It #2", "Checkpoint 7.1"), its
 * section and what it is about, then one Sonnet rewrite a group. It has its own two call logs and
 * slots, so every earlier log replays as it is. It runs for a book only once the first pass's
 * logs answer every call of that book, so a plan counts it exactly; problems the first pass
 * recovered are never asked again, and those whose first notes say the book's text lacks their
 * mathematics are not asked: no question can recover what the text does not hold.
 */
import { shortHash } from "karta";
import type { Book } from "../types.ts";
import { numberInNotes } from "./notes-match.ts";
import type { StatementTarget } from "./statements.ts";

/** Ledger tags of the second pass's calls. */
export const SECTION_STATEMENTS_SAVANT_TAG = "lara-bok:course-statements-sections-savant";
export const SECTION_STATEMENTS_TAG = "lara-bok:course-statements-sections";
/** Items a group asks about, at most: one Savant question and one Sonnet rewrite a group. */
export const SECTION_BATCH = 15;
/** The most groups a chapter may have: the slots leave room for this many. */
export const MAX_SECTION_GROUPS = 1000;
/** Call-log slot of group g of chapter c, the same in both of the pass's logs. */
export const sectionSlot = (c: number, g: number): number => c * MAX_SECTION_GROUPS + g;

/** The key of a book's second-pass logs. */
export function sectionsLogKey(book: Book, which: "savant" | "sonnet"): string {
  return `${shortHash(book.text)}-${shortHash(JSON.stringify([book.source.id, which, "course-statements-sections-v1"]))}`;
}

/** One group of the second pass: its slot and its items, in book order. */
export interface SectionGroup {
  window: number;
  sections: string[];
  targets: StatementTarget[];
}

/**
 * The groups of one chapter's targets: each section's items together, in the order of the
 * section's first item; a section of more than size items in parts of size; whole sections
 * packed into one group while it holds at most size items. Pure: the same targets give the same
 * groups and slots.
 */
export function sectionGroups(chapterIndex: number, targets: readonly StatementTarget[], size: number = SECTION_BATCH): SectionGroup[] {
  const bySection = new Map<string, StatementTarget[]>();
  for (const t of targets) {
    const k = t.section ?? "";
    bySection.set(k, [...(bySection.get(k) ?? []), t]);
  }
  const out: SectionGroup[] = [];
  let open: { sections: string[]; targets: StatementTarget[] } | undefined;
  const close = (): void => {
    if (open !== undefined && open.targets.length > 0) out.push({ window: sectionSlot(chapterIndex, out.length), ...open });
    open = undefined;
  };
  for (const [section, list] of bySection) {
    if (list.length > size) {
      close();
      for (let i = 0; i < list.length; i += size) {
        open = { sections: section === "" ? [] : [section], targets: list.slice(i, i + size) };
        close();
      }
      continue;
    }
    if (open !== undefined && open.targets.length + list.length > size) close();
    open ??= { sections: [], targets: [] };
    if (section !== "") open.sections.push(section);
    open.targets.push(...list);
  }
  close();
  if (out.length > MAX_SECTION_GROUPS) throw new Error("lara-bok: chapter " + chapterIndex + " has more than " + MAX_SECTION_GROUPS + " groups of thin problems");
  return out;
}

const KINDS = ["example", "try it", "checkpoint", "exercise", "problem", "reading question"] as const;
type Kind = (typeof KINDS)[number];

/** A label as stage B printed it: its kind when it names one, and its number with the section's own number taken off ("16.7.11" in section 16.7 is 11). */
export function labelParts(t: Pick<StatementTarget, "number" | "section">): { kind?: Kind; core: string; local: string } {
  const m = /^\s*(example|try it|checkpoints?|exercises?|problems?|reading questions?)\s*#?\s*(.*)$/iu.exec(t.number);
  const word = m?.[1]?.toLowerCase().replace(/s$/u, "");
  const kind = KINDS.find((k) => k === word);
  const core = (m?.[2] ?? t.number).trim();
  const sec = /^(\d+(?:\.\d+)*)/u.exec(t.section ?? "")?.[1];
  const local = sec !== undefined && core.startsWith(sec + ".") && /^\d+$/u.test(core.slice(sec.length + 1)) ? core.slice(sec.length + 1) : core;
  return { ...(kind !== undefined ? { kind } : {}), core, local };
}

/**
 * Is the item printed in the reader's new notes, by any of its names: its number as printed, the
 * number without its label, or the number within its section ("16.7.11" as "11"), alone or inside
 * a range? The notes answer a group of at most SECTION_BATCH items of one section or a few, so a
 * number within the section is a name of its own there.
 */
export function labelInNotes(t: Pick<StatementTarget, "number" | "section">, notes: string): boolean {
  const { core, local } = labelParts(t);
  for (const n of new Set([t.number.trim(), core, local])) {
    if (n === "") continue;
    if (numberInNotes(n, notes, "any-form")) return true;
    // A range as printed ("9–18") is named when both its ends are.
    const r = /^(\d+)\s*[–—-]\s*(\d+)$/u.exec(n);
    if (r !== null && numberInNotes(r[1]!, notes, "any-form") && numberInNotes(r[2]!, notes, "any-form")) return true;
  }
  return false;
}

/** Words of the reader's notes that say the book's text lacks an item's mathematics. */
const LACKING = /\b(?:not present|missing|omitted|not preserved|not included|not printed|not rendered|not legible|cannot be recovered|prints? only (?:the|its) numbers?|only (?:the|its) numbers?|dropped|blank where|without (?:the|its) (?:expression|equation|value|function|formula|matri))|\[(?:…|\.\.\.)\]/iu;

/** The numbers a line of notes leads with: "- **11, 12, 13.** ..." gives 11, 12 and 13; "**26–32.**" gives 26 to 32; with the label it names, if any. */
export function leadingItems(line: string): { kind?: Kind; numbers: Set<string> } {
  let s = line.trim().replace(/^(?:[-*+]|\d+\.(?=\s))\s+/u, "").replace(/[*_]/gu, "").trim();
  s = s.replace(/^\d+(?:\.\d+)*\s+(?:section\s+)?(?=(?:exercises?|examples?|try it|checkpoints?)\b)/iu, "");
  const m = /^(examples?|try it|checkpoints?|exercises?|problems?|reading questions?)\b\s*/iu.exec(s);
  const word = m?.[1]?.toLowerCase().replace(/s$/u, "");
  const kind = KINDS.find((k) => k === word);
  if (m !== null) s = s.slice(m[0].length).replace(/^[,:]\s*/u, "");
  const numbers = new Set<string>();
  const head = /^((?:#?\d+(?:\.\d+)*[a-z]?\s*(?:[–—-]\s*#?\d+(?:\.\d+)*|)\s*(?:,|and|&)?\s*)+)/iu.exec(s)?.[1] ?? "";
  for (const part of head.split(/,|\band\b|&/u)) {
    const p = part.trim().replace(/#/gu, "").replace(/[.:)]$/u, "");
    const r = /^(\d+)\s*[–—-]\s*(\d+)$/u.exec(p);
    if (r !== null) {
      const a = Number(r[1]);
      const b = Number(r[2]);
      if (a <= b && b - a <= 200) for (let k = a; k <= b; k++) numbers.add(String(k));
      continue;
    }
    if (/^\d+(?:\.\d+)*[a-z]?$/u.test(p)) numbers.add(p);
  }
  return { ...(kind !== undefined ? { kind } : {}), numbers };
}

/**
 * The line of the first pass's notes that says the book's text lacks the item's mathematics, or
 * null. The line must lead with the item's number (alone, in a list or in a range), name the same
 * kind of item (by its own label or its heading: "### Try It exercises"), sit under the item's
 * section when the notes head their sections by number, and say the mathematics is not there.
 * A line that only mentions the number in passing never counts, so an item is skipped only on
 * the notes' own word.
 */
export function notesSayLacking(notes: string, t: Pick<StatementTarget, "number" | "section">): string | null {
  const { kind, core, local } = labelParts(t);
  const want = kind === "problem" || kind === "reading question" ? "exercise" : (kind ?? "exercise");
  const sec = /^(\d+(?:\.\d+)*)/u.exec(t.section ?? "")?.[1];
  const headed = sec !== undefined && notes.split("\n").some((l) => isHeading(l) && sectionOf(l) !== undefined);
  let here = !headed;
  let headingKind: Kind | undefined;
  for (const raw of notes.split("\n")) {
    const line = raw.trim();
    if (isHeading(line)) {
      const s = sectionOf(line);
      if (headed && s !== undefined) here = s === sec;
      const low = line.toLowerCase();
      headingKind = low.includes("try it") ? "try it" : low.includes("checkpoint") ? "checkpoint" : /\bexamples?\b/u.test(low) ? "example" : low.includes("exercise") || low.includes("problem") ? "exercise" : headingKind;
      continue;
    }
    if (!here) continue;
    const lead = leadingItems(line);
    if (!lead.numbers.has(core) && !lead.numbers.has(local)) continue;
    const k = lead.kind === "problem" || lead.kind === "reading question" ? "exercise" : (lead.kind ?? headingKind ?? "exercise");
    if (k !== want) continue;
    if (LACKING.test(line)) return line;
  }
  return null;
}

const isHeading = (line: string): boolean => /^#{1,6}\s/u.test(line.trim()) || /^\*\*[^*]+\*\*:?$/u.test(line.trim());
const sectionOf = (line: string): string | undefined => /(?:^|[^\d.])(\d+\.\d+)(?![\d])/u.exec(line.replace(/^#+/u, ""))?.[1];

/** An item as the second pass lists it: its label, its section, and what stage B says it is about. */
export function listedItem(t: StatementTarget): string {
  const { kind } = labelParts(t);
  // "7.1" with no section is often a Checkpoint or an Example of chapter 7 (OpenStax), not an exercise 7.1.
  const label = kind !== undefined ? t.number : t.section === undefined && /^\d+\.\d+$/u.test(t.number) ? "Item " + t.number + " (printed as an exercise, a Checkpoint or an Example numbered " + t.number + ")" : "Exercise " + t.number;
  const about = t.text.replace(/^\s*Exercise\s+[^:\n]{1,40}:\s*/u, "").trim();
  return label + (t.section !== undefined ? " (section " + t.section + ")" : "") + (about !== "" ? ": " + about : "");
}

/** The second pass's Savant question about one group. */
export function sectionStatementsQuestion(chapter: string, group: Pick<SectionGroup, "sections" | "targets">): string {
  return [
    `For the chapter "${chapter}"${group.sections.length > 0 ? ", section" + (group.sections.length === 1 ? " " : "s ") + group.sections.map((s) => `"${s}"`).join(", ") : ""}, give the statement of each item listed below, as the book prints it.`,
    "Each item is listed with its label as printed, its section when known, and what it is about. Find each in its own section: books number exercises again in each section, and an Example, a Try It or a Checkpoint sits in the section's text, apart from its exercises. When the section is not given, what the item is about tells which one is meant.",
    "For each item: its label as printed; its whole statement, with every expression, equation, function, matrix, set and given value written out in LaTeX between $ signs, in the book's notation; and its section.",
    "When an item uses a figure, a table or an earlier example, say in words and LaTeX what it gives.",
    "When the book's text has the item but not its mathematics, say so for that item. When there is no such item, say so. Never make up an item or a value.",
    "The items:",
    ...group.targets.map((t) => "- " + listedItem(t)),
  ].join("\n");
}
