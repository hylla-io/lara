/**
 * A strict finder of chapter headings in plain text, made for pdftotext -layout output: running
 * page headers, a table of contents, figure labels and cross-references in sentences all hold
 * "Chapter n" too, and none of them is a chapter.
 */

export interface FoundChapter {
  number: number;
  /** The title from the heading line, or from the next line when the heading is bare. */
  title?: string;
  /** The heading line, trimmed. */
  heading: string;
  /** Character offset and 0-based line of the heading. */
  at: number;
  line: number;
  /** The part that groups this chapter, as "Part I. Title". */
  part?: string;
}

export interface FoundPart {
  label: string;
  at: number;
  line: number;
}

/** Front matter (before chapter 1) or back matter (after the last chapter): its own section, flagged. */
export interface MatterSection {
  kind: "front" | "back";
  label: string;
  at: number;
  line: number;
  /** A solutions or answers part, whose answers belong to the chapters' exercises. */
  solutions: boolean;
  /** In a solutions part: where the answers of each chapter start. */
  answers?: { chapter: number; heading: string; at: number; line: number }[];
}

export interface ChapterFinding {
  chapters: FoundChapter[];
  parts: FoundPart[];
  front?: MatterSection;
  back: MatterSection[];
}

/** The rule, in words, for the plan to print. */
export const CHAPTER_RULE = 'lines that are only "Chapter n" or "CHAPTER n" and a title, numbers rising by one, tables of contents and sentences skipped';

/** Chapter lines closer than this, three or more in a run, are a table of contents or a figure. */
const CLUSTER_LINES = 12;
/** How far below a bare heading its title may stand. */
const TITLE_LOOKAHEAD = 6;

const CHAPTER_LINE = /^(Chapter|CHAPTER)[ \t]+(\d{1,3})(?![\d\w])(.*)$/u;
const PART_LINE = /^(Part|PART)[ \t]+([IVXLC]+|\d{1,2})(?![\w])(.*)$/u;
const BACK_LINE = /^(?:(?:hints and |selected |brief )?solutions(?: to (?:selected |odd-numbered )?(?:exercises|problems))?|(?:hints and |selected )?answers(?: to (?:selected |odd-numbered )?(?:exercises|problems))?|index|bibliography|references|glossary|afterword|appendix(?:[ \t]+[A-Z\d]{1,2})?(?:[.:]?[ \t]+\S.*)?)$/iu;
const SOLUTIONS = /^(?:hints and |selected |brief )?(?:solutions|answers)\b/iu;

/** A short heading-like text: not a sentence, not a column layout, not lower case first. */
function titleLike(s: string): boolean {
  if (s === "" || s.length > 80 || s.split(/\s+/u).length > 12) return false;
  if (/^[\p{Ll}]/u.test(s)) return false;
  if (/\s{3,}|\.{3,}|\s\d+$/u.test(s)) return false;
  if (/[.!?;,]$/u.test(s) || /[.!?]\s+\S/u.test(s)) return false;
  return true;
}

type Kind = { ok: true; title?: string } | { ok: false; layout: boolean };

/** Reads the rest of a chapter or part line: empty, a title, a layout (columns, page numbers) or a sentence. */
function restOf(rest: string): Kind {
  if (rest.trim() === "") return { ok: true };
  if (/^[ \t]{3,}/u.test(rest) || /\.{3,}|\s\d+\s*$/u.test(rest)) return { ok: false, layout: true };
  if (!/^(?:[ \t]|[.:–—-])/u.test(rest)) return { ok: false, layout: false };
  const title = rest.replace(/^[\s.:–—-]+/u, "").trim();
  return titleLike(title) ? { ok: true, title } : { ok: false, layout: /\s{3,}/u.test(title) };
}

/** The finder; pure. */
export function findChapters(text: string): ChapterFinding {
  const lines = text.split("\n");
  const offsets: number[] = [];
  let off = 0;
  for (const l of lines) {
    offsets.push(off);
    off += l.length + 1;
  }
  const trimmed = lines.map((l) => l.trim());
  const nextFilled = (i: number, within: number): number | undefined => {
    for (let k = i + 1; k < lines.length && k <= i + within; k++) if (trimmed[k] !== "") return k;
    return undefined;
  };

  // Candidates, and the chapter-like lines that may form a table of contents.
  interface Candidate { line: number; number: number; title?: string }
  const candidates: Candidate[] = [];
  const tocLike: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = CHAPTER_LINE.exec(trimmed[i]!);
    if (!m) continue;
    const rest = restOf(m[3]!);
    if (!rest.ok) {
      if (rest.layout) tocLike.push(i);
      continue;
    }
    let title = rest.title;
    if (title === undefined) {
      const k = nextFilled(i, TITLE_LOOKAHEAD);
      if (k !== undefined && /^[\p{Ll}]/u.test(trimmed[k]!)) continue; // a sentence goes on
      if (k !== undefined && titleLike(trimmed[k]!) && !CHAPTER_LINE.test(trimmed[k]!) && !PART_LINE.test(trimmed[k]!)) title = trimmed[k]!;
    }
    tocLike.push(i);
    candidates.push({ line: i, number: Number(m[2]), ...(title !== undefined ? { title } : {}) });
  }
  // Runs of three or more chapter lines close together: a table of contents or a figure.
  const skipped = new Set<number>();
  for (let s = 0; s < tocLike.length;) {
    let e = s;
    while (e + 1 < tocLike.length && tocLike[e + 1]! - tocLike[e]! <= CLUSTER_LINES) e++;
    if (e - s + 1 >= 3) for (let k = s; k <= e; k++) skipped.add(tocLike[k]!);
    s = e + 1;
  }
  const kept = candidates.filter((c) => !skipped.has(c.line));
  // The longest chain of numbers rising by one; on a tie the chain that ends first, each step its first occurrence.
  const best: number[] = kept.map(() => 1);
  const prev: (number | undefined)[] = kept.map(() => undefined);
  for (let i = 0; i < kept.length; i++)
    for (let j = 0; j < i; j++)
      if (kept[j]!.number === kept[i]!.number - 1 && best[j]! + 1 > best[i]!) {
        best[i] = best[j]! + 1;
        prev[i] = j;
      }
  let end = -1;
  for (let i = 0; i < kept.length; i++) if (end < 0 || best[i]! > best[end]!) end = i;
  const chain: Candidate[] = [];
  for (let i: number | undefined = end < 0 ? undefined : end; i !== undefined; i = prev[i]) chain.unshift(kept[i]!);

  // Parts: the last part line before each chapter and after the one before it.
  const partLines: { line: number; label: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = PART_LINE.exec(trimmed[i]!);
    if (!m) continue;
    const rest = restOf(m[3]!);
    if (!rest.ok) continue;
    let title = rest.title;
    if (title === undefined) {
      const k = nextFilled(i, 4);
      if (k !== undefined && titleLike(trimmed[k]!) && !CHAPTER_LINE.test(trimmed[k]!)) title = trimmed[k]!;
    }
    partLines.push({ line: i, label: "Part " + m[2] + (title !== undefined ? ". " + title : "") });
  }
  const parts: FoundPart[] = [];
  let part: string | undefined;
  const chapters: FoundChapter[] = chain.map((c, k) => {
    const from = k === 0 ? -1 : chain[k - 1]!.line;
    const p = partLines.filter((x) => x.line > from && x.line < c.line).at(-1);
    if (p !== undefined) {
      part = p.label;
      parts.push({ label: p.label, at: offsets[p.line]!, line: p.line });
    }
    return {
      number: c.number, heading: trimmed[c.line]!, at: offsets[c.line]!, line: c.line,
      ...(c.title !== undefined ? { title: c.title } : {}), ...(part !== undefined ? { part } : {}),
    };
  });

  const out: ChapterFinding = { chapters, parts, back: [] };
  if (chapters.length === 0) return out;
  const firstLine = parts[0]?.line ?? chapters[0]!.line;
  if (trimmed.slice(0, firstLine).some((t) => t !== "")) out.front = { kind: "front", label: "Front matter", at: 0, line: 0, solutions: false };
  for (let i = chapters.at(-1)!.line + 1; i < lines.length; i++) {
    if (!BACK_LINE.test(trimmed[i]!)) continue;
    const solutions = SOLUTIONS.test(trimmed[i]!);
    out.back.push({ kind: "back", label: trimmed[i]!, at: offsets[i]!, line: i, solutions, ...(solutions ? { answers: [] } : {}) });
  }
  for (const [k, b] of out.back.entries()) {
    if (b.answers === undefined) continue;
    const until = out.back[k + 1]?.line ?? lines.length;
    for (let i = b.line + 1; i < until; i++) {
      const m = CHAPTER_LINE.exec(trimmed[i]!);
      if (m && !b.answers.some((a) => a.chapter === Number(m[2]))) b.answers.push({ chapter: Number(m[2]), heading: trimmed[i]!, at: offsets[i]!, line: i });
    }
  }
  return out;
}
