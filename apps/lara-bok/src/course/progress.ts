import { DEFAULT_LIMITS } from "karta";
import { jsonOf } from "../answer.ts";
import { type AnsweredLine, type CallLine, readCalls, recordedAnswers, type RefusedLine } from "../calls.ts";
import { DEFAULT_MAX_QUOTED_WORDS } from "../quote.ts";
import type { StateStore } from "../state.ts";
import type { Book } from "../types.ts";
import type { LoadedCourse } from "./course.ts";
import { courseFiles } from "./course.ts";
import { parseOutline } from "./outline.ts";
import { headingNumber } from "./outline.ts";
import { DEFAULT_MAX_QUESTIONS, DEFAULT_MAX_ROUNDS, ITEM_RULE_ATTEMPT, MAX_REPAIRS, piecesLogKeys, piecesSlot, REPAIR_ATTEMPT, splitAttempt, splitParts } from "./pieces.ts";
import { SAVANT_SLOTS, savantLogKeys, savantPlan, sectionsOf } from "./savant.ts";

/** Calls still to make: the expected count (every answer accepted first time) and the worst. */
export interface Left {
  calls: number;
  worst: number;
}

/**
 * What stages A and B of one book still have to ask, read from the book's two call logs the
 * same way the run replays them: an answer in the log is not paid again.
 */
export interface BookProgress {
  /** Chapters in Savant's accepted outline; undefined while the outline is not answered. */
  chapters?: number;
  outline: Left;
  /** Stage A's question about each chapter. */
  chapterNotes: Left;
  /** Stage A's answers to stage B's questions. */
  followUps: Left;
  /** Stage B's pieces, with the repairs of single pieces. */
  pieces: Left;
  /**
   * Chapters the whole-chapter rule held, worked again under the item rule: their Sonnet calls,
   * repairs included. No Savant call: their notes are in the call log.
   */
  rework: { chapters: string[]; left: Left };
  /**
   * Chapters refused whole twice, asked again in parts by section (splitParts): the parts not yet
   * answered, each an ask, its retry and its repairs. No Savant call: their notes are in the call log.
   */
  split: { chapters: string[]; left: Left };
  /** No call is left for this book. */
  done: boolean;
}

type Recorded = Map<string, AnsweredLine | RefusedLine>;
type Slot = { state: "accepted"; line: AnsweredLine } | { state: "given-up" } | { state: "open"; left: Left };

/** One window as askTwice sees it: accepted, refused twice (given up), or with calls left. */
function slot(recorded: Recorded, window: number): Slot {
  const first = recorded.get(`${window}:0`);
  const second = recorded.get(`${window}:1`);
  if (first?.outcome === "ok") return { state: "accepted", line: first };
  if (second?.outcome === "ok") return { state: "accepted", line: second };
  if (second !== undefined) return { state: "given-up" };
  if (first !== undefined) return { state: "open", left: { calls: 1, worst: 1 } };
  return { state: "open", left: { calls: 1, worst: 2 } };
}

type PieceSlot =
  | { state: "accepted"; line: AnsweredLine; repairs: Left; rework: boolean }
  | { state: "given-up"; rework: boolean }
  | { state: "open"; left: Left; rework: boolean };

/**
 * One round of a chapter in stage B, as buildBookGraph replays it: attempts 0 and 1 are the
 * whole-chapter rule's, and one it accepted stands; otherwise the item rule asks at attempts
 * 2 and 3 (a rework when the old rule held the round), then repairs the pieces it left out.
 */
function pieceSlot(recorded: Recorded, window: number): PieceSlot {
  const at = (k: number) => recorded.get(`${window}:${k}`);
  for (const k of [0, 1]) {
    const l = at(k);
    if (l?.outcome === "ok") return { state: "accepted", line: l, repairs: { calls: 0, worst: 0 }, rework: false };
  }
  const rework = at(0) !== undefined || at(1) !== undefined;
  const first = at(ITEM_RULE_ATTEMPT);
  const second = at(ITEM_RULE_ATTEMPT + 1);
  const accepted = first?.outcome === "ok" ? first : second?.outcome === "ok" ? second : undefined;
  if (accepted !== undefined) {
    // The log keeps how many pieces each accepted answer left out, so the repairs still owed are known.
    let fault = accepted.itemsAtFault ?? 0;
    let repairs: Left = { calls: 0, worst: 0 };
    for (let k = 0; k < MAX_REPAIRS && fault > 0; k++) {
      const r = at(REPAIR_ATTEMPT + k);
      if (r === undefined) {
        repairs = { calls: 1, worst: MAX_REPAIRS - k };
        break;
      }
      if (r.outcome === "ok") fault = r.itemsAtFault ?? 0;
    }
    return { state: "accepted", line: accepted, repairs, rework };
  }
  if (second !== undefined) return { state: "given-up", rework };
  return { state: "open", left: first !== undefined ? { calls: 1, worst: 1 } : { calls: 1, worst: 2 }, rework };
}

/** What the parts of a chapter refused whole still have to ask: each part an ask and its retry, then its repairs. */
function splitLeft(recorded: Recorded, window: number, parts: number): Left {
  const left: Left = { calls: 0, worst: 0 };
  for (let p = 0; p < parts; p++) {
    const at = (k: number) => recorded.get(`${window}:${splitAttempt(p) + k}`);
    const first = at(0);
    const second = at(1);
    const accepted = first?.outcome === "ok" ? first : second?.outcome === "ok" ? second : undefined;
    if (accepted !== undefined) {
      let fault = accepted.itemsAtFault ?? 0;
      for (let k = 0; k < MAX_REPAIRS && fault > 0; k++) {
        const r = at(2 + k);
        if (r === undefined) {
          add(left, { calls: 1, worst: MAX_REPAIRS - k });
          break;
        }
        if (r.outcome === "ok") fault = r.itemsAtFault ?? 0;
      }
      continue;
    }
    if (second !== undefined) continue;
    add(left, { calls: 1, worst: (first !== undefined ? 1 : 2) + MAX_REPAIRS });
  }
  return left;
}

const add = (into: Left, more: Left): void => {
  into.calls += more.calls;
  into.worst += more.worst;
};

/** The log's lines, or undefined when they belong to another key: the run would refuse that log, so nothing in it counts. */
function linesOf(text: string | null, keys: { key: string; olderKeys: readonly string[] }): CallLine[] | undefined {
  const lines = readCalls(text);
  return lines.some((l) => l.type === "intent" && l.key !== keys.key && !keys.olderKeys.includes(l.key)) ? undefined : lines;
}

export interface ProgressOptions {
  maxRounds?: number;
  maxQuestions?: number;
}

/** Stages A and B of one book: what its call logs already hold, and so what is left. Reads only. */
export async function bookProgress(store: StateStore, dir: string, book: Book, o: ProgressOptions = {}): Promise<BookProgress> {
  const rounds = o.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const qs = o.maxQuestions ?? DEFAULT_MAX_QUESTIONS;
  const files = courseFiles(dir);
  const id = book.source.id;
  const savant: Recorded = recordedAnswers(linesOf(await store.read(files.savantCalls(id)), savantLogKeys(book)) ?? []);
  const sonnet: Recorded = recordedAnswers(linesOf(await store.read(files.sonnetCalls(id)), piecesLogKeys(book, rounds, qs, DEFAULT_MAX_QUOTED_WORDS, DEFAULT_LIMITS)) ?? []);
  const p: BookProgress = {
    outline: { calls: 0, worst: 0 }, chapterNotes: { calls: 0, worst: 0 }, followUps: { calls: 0, worst: 0 }, pieces: { calls: 0, worst: 0 },
    rework: { chapters: [], left: { calls: 0, worst: 0 } }, split: { chapters: [], left: { calls: 0, worst: 0 } }, done: false,
  };
  const outline = slot(savant, SAVANT_SLOTS.outline);
  if (outline.state === "open") {
    add(p.outline, outline.left);
    return p;
  }
  // An outline refused twice ends the book: no chapter is asked.
  if (outline.state === "given-up") return { ...p, done: true };
  const parsed = parseOutline(outline.line.text);
  // A kept outline the checks now refuse is asked again, as the run would.
  if (!parsed.ok) {
    add(p.outline, { calls: 1, worst: 2 });
    return p;
  }
  p.chapters = parsed.value.length;
  const plan = savantPlan(book);
  /** The sections a chapter refused whole is asked in, as buildBookGraph splits it: the local ones, else the outline's. */
  const partsOf = (c: number): number => {
    const outlined = parsed.value[c]!;
    const local = plan.chapters.find((l) => l !== undefined && headingNumber(l) === outlined.number);
    const found = local !== undefined ? sectionsOf(plan, local) : [];
    return splitParts(found.length > 0 ? found : outlined.sections).length;
  };
  /** Stage B of a chapter from round r on, with nothing of it in the log. */
  const fresh = (r: number): void => {
    add(p.pieces, { calls: 1, worst: (rounds - r + 1) * 2 + MAX_REPAIRS });
    add(p.followUps, { calls: 0, worst: (rounds - r) * qs * 2 });
  };
  for (let c = 0; c < parsed.value.length; c++) {
    const notes = slot(savant, SAVANT_SLOTS.chapter(c));
    if (notes.state === "given-up") continue;
    if (notes.state === "open") {
      add(p.chapterNotes, notes.left);
      fresh(0);
      continue;
    }
    const label = parsed.value[c]!.label;
    for (let r = 0; r <= rounds; r++) {
      const piece = pieceSlot(sonnet, piecesSlot(c, r));
      if (piece.state === "given-up") {
        const parts = partsOf(c);
        const left = parts >= 2 ? splitLeft(sonnet, piecesSlot(c, r), parts) : { calls: 0, worst: 0 };
        if (left.worst > 0) {
          add(p.split.left, left);
          p.split.chapters.push(label);
        }
        break;
      }
      // A rework asks no question: its calls are the chapter's pieces, a retry and the repairs.
      if (piece.rework) {
        const left: Left = piece.state === "open" ? { calls: piece.left.calls, worst: piece.left.worst + MAX_REPAIRS } : piece.repairs;
        if (left.worst > 0) {
          add(p.rework.left, left);
          p.rework.chapters.push(label);
        }
        break;
      }
      if (piece.state === "open") {
        add(p.pieces, piece.left);
        add(p.pieces, { calls: 0, worst: (rounds - r) * 2 + MAX_REPAIRS });
        add(p.followUps, { calls: 0, worst: (rounds - r) * qs * 2 });
        break;
      }
      add(p.pieces, piece.repairs);
      const answer = jsonOf({ text: piece.line.text, ...(piece.line.json !== null ? { json: piece.line.json } : {}) }) as { kind?: unknown; questions?: unknown } | undefined;
      if (answer?.kind !== "questions" || !Array.isArray(answer.questions) || r === rounds) break;
      for (let q = 0; q < answer.questions.length; q++) {
        const follow = slot(savant, SAVANT_SLOTS.followUp(c, r, q));
        if (follow.state === "open") add(p.followUps, follow.left);
      }
    }
  }
  p.done = [p.outline, p.chapterNotes, p.followUps, p.pieces, p.rework.left, p.split.left].every((l) => l.worst === 0);
  return p;
}

/** Every book's progress, by source id. */
export async function courseProgress(store: StateStore, dir: string, course: LoadedCourse, o: ProgressOptions = {}): Promise<Map<string, BookProgress>> {
  const out = new Map<string, BookProgress>();
  for (const book of course.books) out.set(book.source.id, await bookProgress(store, dir, book, o));
  return out;
}
