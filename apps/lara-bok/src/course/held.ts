// course held: what waits for a person, why, and what a rerun would do about it. Reads only.
import type { Model, Request, Response } from "uttag";
import { readCalls, recordedAnswers } from "../calls.ts";
import type { StateStore } from "../state.ts";
import type { Book } from "../types.ts";
import { courseFiles, type LoadedCourse } from "./course.ts";
import { parseOutline } from "./outline.ts";
import { buildBookGraph, type Held, type ItemKind, MAX_REPAIRS } from "./pieces.ts";
import { SAVANT_SLOTS } from "./savant.ts";

/** Why a held piece waits, in classes a person can act on. */
export type HeldCause =
  | "numbered-title" | "math-spelling" | "exercise-range" | "latex-title" | "self-link" | "points-at-held"
  | "copied" | "title-not-in-notes" | "number-not-in-notes" | "unknown-title" | "chapter-refused" | "other";

/** What a rerun does about a held piece. */
export type HeldFate = "from-log" | "dropped" | "asked-again" | "person";

export interface HeldPiece {
  held: Held;
  cause: HeldCause;
  fate: HeldFate;
}

/** The calls a rerun would send for one chapter. */
export interface ChapterCalls {
  /** Sonnet calls if each is accepted the first time. */
  sonnet: number;
  /** Sonnet calls with every retry and every repair. */
  sonnetWorst: number;
  savant: number;
}

export interface BookHeld {
  book: string;
  pieces: HeldPiece[];
  /** By chapter, as held.json names it: the calls a rerun would send. */
  calls: Map<string, ChapterCalls>;
  /** Why the rerun could not be read, when it could not (a lost call, a log of another job). */
  error?: string;
}

const NUMBERED = /^\s*(example|exercise|problem|theorem|lemma|corollary|proposition|definition|fact|remark)\s+#?\d/iu;
/** Mathematics in a title: LaTeX, a power or index mark, or a sign of Unicode mathematics. */
const MATH = /[\\^_²³⁴ⁿ₀-₉√≤≥≠±·×÷∈∉⊂⊆∪∩∞ℕℤℚℝℂ=]|\p{Script=Greek}/u;

/** The cause of one held piece, from its reason, faults and title, and what the rerun did with it. */
export function heldCause(h: Held, fate: HeldFate): HeldCause {
  if (h.grain === "chapter") return "chapter-refused";
  const faults = h.faults.join("\n");
  const title = h.title ?? "";
  switch (h.reason) {
    case "copied": return "copied";
    case "points-at-dropped": return "points-at-held";
    case "unknown-title": return "unknown-title";
    case "not-in-notes":
      if (NUMBERED.test(title)) return "numbered-title";
      return MATH.test(title) ? "math-spelling" : "title-not-in-notes";
    case "number-not-in-notes": return fate === "from-log" ? "exercise-range" : "number-not-in-notes";
    default:
      if (/an edge from a concept to itself/u.test(faults)) return "self-link";
      if (/the title has \d+ words/u.test(faults) && /[\\$]/u.test(title)) return "latex-title";
      return "other";
  }
}

/** A store that reads through to another and keeps every write in memory: the dry rerun writes nothing. */
function overlay(store: StateStore): StateStore {
  const mine = new Map<string, string>();
  return {
    read: async (p) => (mine.has(p) ? mine.get(p)! : store.read(p)),
    write: async (p, t) => {
      mine.set(p, t);
    },
    appendSynced: async (p, t) => {
      mine.set(p, (mine.has(p) ? mine.get(p)! : (await store.read(p)) ?? "") + t);
    },
    rename: async () => {
      throw new Error("lara-bok: the dry rerun moves no file");
    },
  };
}

const lastText = (r: Request): string => {
  const p = r.messages.at(-1)?.parts.at(-1);
  return p?.type === "text" ? p.text : "";
};

/**
 * One book's stages A and B run again over its call logs, as a rerun would, with models that
 * send nothing: every answer in the logs is replayed and every call still needed is counted, by
 * chapter, and refused. Nothing is written: the logs are read through a store kept in memory.
 */
/** The settings of the run whose logs are read: they are part of the logs' key. */
export interface RerunOptions {
  maxRounds?: number;
  maxQuestions?: number;
}

export async function dryRerun(store: StateStore, dir: string, book: Book, o: RerunOptions = {}): Promise<{ held: Held[]; calls: Map<string, ChapterCalls> }> {
  const files = courseFiles(dir);
  const id = book.source.id;
  const outline = recordedAnswers(readCalls(await store.read(files.savantCalls(id)))).get(SAVANT_SLOTS.outline + ":0");
  const parsed = outline?.outcome === "ok" ? parseOutline(outline.text) : undefined;
  const labels = parsed?.ok === true ? parsed.value.map((c) => c.label) : [];
  const calls = new Map<string, ChapterCalls>();
  let current = 0;
  const count = (model: "savant" | "sonnet", r: Request): void => {
    const label = labels[current] ?? "the outline";
    const c = calls.get(label) ?? { sonnet: 0, sonnetWorst: 0, savant: 0 };
    // A retry is counted in the worst case of its first ask.
    if (!lastText(r).startsWith("That answer was refused")) {
      if (model === "savant") c.savant++;
      else {
        c.sonnet++;
        c.sonnetWorst += lastText(r).startsWith("Some pieces of your reply were refused") ? 1 : 2 + MAX_REPAIRS;
      }
    }
    calls.set(label, c);
  };
  const sendsNothing = (model: "savant" | "sonnet"): Model => ({
    id: "dry-" + model,
    async complete(r: Request): Promise<Response> {
      count(model, r);
      return { text: "", model: "dry-" + model, usage: { inputTokens: 0, outputTokens: 0 } };
    },
  });
  const r = await buildBookGraph({
    book, savant: sendsNothing("savant"), sonnet: sendsNothing("sonnet"), store: overlay(store), savantCalls: files.savantCalls(id), sonnetCalls: files.sonnetCalls(id),
    ...(o.maxRounds !== undefined ? { maxRounds: o.maxRounds } : {}), ...(o.maxQuestions !== undefined ? { maxQuestions: o.maxQuestions } : {}),
    onChapter: (done) => {
      current = done;
    },
  });
  return { held: r.held, calls };
}

/** Stage B's held pieces of every book, each with its cause and what a rerun does. Reads only; sends nothing. */
export async function heldReport(store: StateStore, dir: string, course: LoadedCourse, held: readonly Held[], o: RerunOptions = {}): Promise<BookHeld[]> {
  const out: BookHeld[] = [];
  const books = [...new Set(held.filter((h) => h.stage === "B" && h.book !== undefined).map((h) => h.book!))];
  for (const id of books) {
    const mine = held.filter((h) => h.stage === "B" && h.book === id);
    const book = course.books.find((b) => b.source.id === id);
    let again: Awaited<ReturnType<typeof dryRerun>> | undefined;
    let error: string | undefined;
    if (book === undefined) error = "the book is not in course.json";
    else {
      try {
        again = await dryRerun(store, dir, book, o);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    }
    // A piece the rerun still holds is told by its newest faults, which may differ from the first run's.
    const still = new Map((again?.held ?? []).map((h) => [h.what, h]));
    const pieces = mine.map((h): HeldPiece => {
      const asked = again?.calls.get(h.chapter ?? "")?.sonnet ?? 0;
      let fate: HeldFate;
      if (again === undefined) fate = "person";
      else if (h.grain === "chapter") fate = asked > 0 ? "asked-again" : still.has(h.what) ? "person" : "from-log";
      else fate = !still.has(h.what) ? "from-log" : asked > 0 ? "asked-again" : "person";
      const cause = heldCause(still.get(h.what) ?? h, fate);
      return { held: h, cause, fate: cause === "self-link" && fate === "from-log" ? "dropped" : fate };
    });
    out.push({ book: id, pieces, calls: again?.calls ?? new Map(), ...(error !== undefined ? { error } : {}) });
  }
  return out;
}

const CAUSE_WORDS: Record<HeldCause, string> = {
  "numbered-title": "the title is a numbered example or theorem (\"Example 8.1\"); the notes list it only by its number, in a table",
  "math-spelling": "the title writes the mathematics another way than the notes (Unicode for LaTeX)",
  "exercise-range": "the number is inside a range the notes give (\"#12–#20\"), not printed alone",
  "latex-title": "the title is in LaTeX, so it counts too many words",
  "self-link": "the link goes from an idea to itself",
  "points-at-held": "it points at a held idea",
  copied: "it copies too many words in a row from the book",
  "title-not-in-notes": "the title is not a name the notes use",
  "number-not-in-notes": "the number is not in the notes",
  "unknown-title": "it names an idea the book does not have",
  "chapter-refused": "the whole reply was refused twice, and a refused reply's text is not kept",
  other: "another fault (see held.json)",
};

const KIND_WORDS: Record<ItemKind, [string, string]> = { concept: ["idea", "ideas"], link: ["link", "links"], problem: ["problem", "problems"] };
const counted = (n: number, [one, many]: [string, string]): string => n + " " + (n === 1 ? one : many);

/** The report in short lines a person reads. */
export function formatHeld(report: readonly BookHeld[], held: readonly Held[], heldPath: string): string[] {
  const b = held.filter((h) => h.stage === "B");
  const others = held.filter((h) => h.stage !== "B");
  const lines = [heldPath + ": " + b.length + " held in stage B (the pieces of " + report.length + " book" + (report.length === 1 ? "" : "s") + ")"
    + (others.length > 0 ? ", " + others.length + " in later stages" : "") + "."];
  if (b.length === 0) return lines;
  lines.push("What a rerun would do, read from the call logs:");
  const total = { fromLog: 0, dropped: 0, person: 0, chapters: 0, sonnet: 0, worst: 0, savant: 0 };
  for (const book of report) {
    lines.push(book.book + (book.error !== undefined ? " (the rerun could not be read: " + book.error + ")" : ""));
    const chapters = [...new Set(book.pieces.map((p) => p.held.chapter ?? "(the book)"))];
    for (const chapter of chapters) {
      const ps = book.pieces.filter((p) => (p.held.chapter ?? "(the book)") === chapter);
      const calls = book.calls.get(chapter);
      const whole = ps.some((p) => p.held.grain === "chapter");
      const kinds = (["concept", "link", "problem"] as const).map((k) => [k, ps.filter((p) => p.held.item === k).length] as const).filter(([, n]) => n > 0);
      lines.push("  " + chapter + ": " + (whole ? "the whole chapter" : kinds.map(([k, n]) => counted(n, KIND_WORDS[k])).join(", ")));
      const groups = new Map<string, HeldPiece[]>();
      for (const p of ps) {
        const k = [p.held.grain === "chapter" ? "chapter" : p.held.item, p.cause, p.fate].join("|");
        groups.set(k, [...(groups.get(k) ?? []), p]);
      }
      for (const [, g] of groups) {
        const p = g[0]!;
        const what = p.held.grain === "chapter" ? "the chapter" : counted(g.length, KIND_WORDS[p.held.item ?? "concept"]);
        let then: string;
        if (p.fate === "from-log") then = "taken from the log, no call";
        else if (p.fate === "dropped") then = "left out, as it says nothing; no call";
        else if (p.fate === "asked-again") then = p.held.grain === "chapter"
          ? "asked again in parts of a few sections: " + counted(calls?.sonnet ?? 0, ["Sonnet call", "Sonnet calls"]) + " (at most " + (calls?.sonnetWorst ?? 0) + "), " + counted(calls?.savant ?? 0, ["Savant call", "Savant calls"])
          : "asked again with the chapter's new calls";
        else then = "needs a person";
        lines.push("    " + what + ": " + CAUSE_WORDS[p.cause] + ". " + then[0]!.toUpperCase() + then.slice(1) + ".");
        if (p.held.grain === "chapter") continue;
        if (p.fate === "from-log") total.fromLog += g.length;
        else if (p.fate === "dropped") total.dropped += g.length;
        else if (p.fate === "person") total.person += g.length;
      }
    }
    for (const [chapter, c] of book.calls) {
      if (c.sonnet === 0 && c.savant === 0) continue;
      total.chapters++;
      total.sonnet += c.sonnet;
      total.worst += c.sonnetWorst;
      total.savant += c.savant;
      if (!book.pieces.some((p) => p.held.chapter === chapter)) lines.push("  " + chapter + ": nothing held, but a rerun asks " + c.sonnet + " Sonnet and " + c.savant + " Savant calls here.");
    }
  }
  lines.push("In all: " + total.fromLog + " pieces taken from the log with no call" + (total.dropped > 0 ? ", " + total.dropped + " left out as saying nothing" : "")
    + "; " + total.chapters + " chapter" + (total.chapters === 1 ? "" : "s") + " asked again: " + total.sonnet + " Sonnet calls (at most " + total.worst + "), " + total.savant + " Savant calls; "
    + total.person + " pieces need a person.");
  if (others.length > 0) lines.push(others.length + " held in later stages (" + [...new Set(others.map((h) => h.stage))].join(", ") + ") are not judged here.");
  return lines;
}
