import { LICENCES, shortHash, type Source } from "karta";
import type { Model, Request, Response } from "uttag";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import type { StateStore } from "../state.ts";
import type { Book, Window } from "../types.ts";
import { wholeBookPlan } from "../whole-book.ts";
import { headingNumber, type Outline, type OutlineChapter, parseOutline } from "./outline.ts";
import { chapterQuestion, followUpQuestion, outlineQuestion, SAVANT_SYSTEM } from "./prompts.ts";

/** The ledger tag of stage A's calls; each call adds its id. */
export const SAVANT_TAG = "lara-bok:course-savant";

/** Call-log slots of stage A: the outline, each chapter, and each follow-up question. */
export const SAVANT_SLOTS = {
  outline: 0,
  chapter: (c: number): number => 1 + c,
  followUp: (c: number, round: number, q: number): number => 10_000 + c * 100 + round * 10 + q,
} as const;

/** The most follow-up questions one round may ask; the slots leave room for nine. */
export const MAX_QUESTIONS_LIMIT = 9;

export interface SavantPlan {
  /** The book as one text, sent first and unchanged in every call, so the provider can cache it. */
  prefix: string;
  /** The chapters the local splitter found, in book order; undefined is text before any heading. Used only to place pieces, never to choose what is asked. */
  chapters: (string | undefined)[];
  /** The book's sections (one per heading), for places. */
  sections: Window[];
}

/** Stage A's plan for one book. Pure. */
export function savantPlan(book: Book): SavantPlan {
  const whole = wholeBookPlan(book);
  const chapters: (string | undefined)[] = [];
  for (const s of whole.sections) if (!chapters.includes(s.span.chapter)) chapters.push(s.span.chapter);
  return { prefix: whole.prefix, chapters, sections: whole.sections };
}

/** The section headings of one chapter, as the splitter found them. */
export function sectionsOf(plan: SavantPlan, chapter: string | undefined): string[] {
  return plan.sections.filter((s) => s.span.chapter === chapter && s.span.section !== undefined).map((s) => s.span.section!);
}

export interface BookReaderOptions {
  book: Book;
  /** Savant, or any model that takes the whole book. */
  model: Model;
  store: StateStore;
  /** The call log's path. */
  calls: string;
  maxOutputTokens?: number;
  estimateUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
}

/** A prose answer: anything but empty. */
const text = (r: Response): Checked<string> =>
  r.text.trim() === "" ? { ok: false, faults: ["the answer is empty; answer the question in prose or loose JSON"] } : { ok: true, value: r.text };

/** The key of a book's Savant call log: lines under another key belong to another book or other settings. */
export function savantLogKey(book: Book): string {
  return savantLogKeys(book).key;
}

/**
 * The same source under every licence record. A log's key holds the whole source, so a licence
 * corrected in course.json would make the book's logs read as another book's: lines under the
 * key of the same book with any other licence or share flag are this book's too. Nothing Savant
 * is asked depends on the licence; stage B's checks read the licence of the run, not of the log.
 */
export function licenceVariants(source: Source): Source[] {
  return LICENCES.flatMap((licence) => [false, true].map((redistributable) => ({ ...source, licence, redistributable })));
}

/** A log key from a book's text and its source, and the keys of the same book under every other licence record. */
export function keysOverLicences(book: Book, keyOf: (textHash: string, source: Source) => string): { key: string; olderKeys: string[] } {
  const text = shortHash(book.text);
  const key = keyOf(text, book.source);
  return { key, olderKeys: [...new Set(licenceVariants(book.source).map((s) => keyOf(text, s)))].filter((k) => k !== key) };
}

/** savantLogKey with the keys a licence correction leaves behind. */
export function savantLogKeys(book: Book): { key: string; olderKeys: string[] } {
  return keysOverLicences(book, (text, source) => `${text}-${shortHash(JSON.stringify([source, "course-savant-v2"]))}`);
}

const OTHER_BOOK = "lara-bok: the course's Savant call log belongs to another book or other settings; give another course folder";

/**
 * Stage A for one book: Savant holds the whole book as the same first text of every call (a
 * prefix the provider can cache) and answers one question each call, in prose or loose JSON.
 * Every answer goes through a call log, so a run stopped anywhere goes on without paying again.
 */
export class BookReader {
  readonly plan: SavantPlan;
  readonly usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };

  private constructor(private readonly o: BookReaderOptions, private readonly log: CallLog) {
    this.plan = savantPlan(o.book);
  }

  /** The chapters of Savant's outline, once outline() has read it; stage A asks about these. */
  chapters: OutlineChapter[] = [];

  static async open(o: BookReaderOptions): Promise<BookReader> {
    const { key, olderKeys } = savantLogKeys(o.book);
    const log = await CallLog.open({
      store: o.store, path: o.calls, key, olderKeys, model: o.model, tag: SAVANT_TAG, otherJob: OTHER_BOOK,
      ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
    });
    const reader = new BookReader(o, log);
    await settleLost(log, reader.usage, o.onLost, async () => {});
    return reader;
  }

  /** The request of one question; the same system and first text in every call. */
  request(question: string): Request {
    return {
      system: SAVANT_SYSTEM,
      messages: [{ role: "user", parts: [{ type: "text", text: this.plan.prefix }, { type: "text", text: question }] }],
      temperature: 0,
      ...(this.o.maxOutputTokens !== undefined ? { maxOutputTokens: this.o.maxOutputTokens } : {}),
    };
  }

  /**
   * Savant's outline, parsed and schema-checked, or null when no readable outline came twice.
   * Its chapters are the ones stage A asks about; each is matched to the local heading of the
   * same number, if any, only to place pieces in the book.
   */
  async outline(): Promise<Outline | null> {
    const done = await this.answer(SAVANT_SLOTS.outline, outlineQuestion(), (r) => {
      if (r.text.trim() === "") return { ok: false, faults: ["the answer is empty; give the outline as JSON"] };
      const parsed = parseOutline(r.text);
      return parsed.ok ? { ok: true, value: { text: r.text, chapters: parsed.value } } : parsed;
    });
    if (done === null) return null;
    this.chapters = done.chapters;
    return done;
  }

  /** The local heading of an outline chapter, by its number; undefined when the splitter found none. */
  localChapter(c: number): string | undefined {
    const n = this.chapters[c]?.number;
    return n === undefined ? undefined : this.plan.chapters.find((l) => l !== undefined && headingNumber(l) === n);
  }

  /** The sections asked about for an outline chapter: the local headings when found, else the outline's. */
  sections(c: number): string[] {
    const local = this.localChapter(c);
    const found = local !== undefined ? sectionsOf(this.plan, local) : [];
    return found.length > 0 ? found : (this.chapters[c]?.sections ?? []);
  }

  /** What the book says in one chapter, by its index in the outline. */
  chapter(c: number): Promise<string | null> {
    const chapter = this.chapters[c];
    if (chapter === undefined) throw new Error("BookReader: ask for the outline before a chapter");
    return this.answer(SAVANT_SLOTS.chapter(c), chapterQuestion(chapter.label, this.sections(c)), text);
  }

  /** One follow-up question from stage B, put to the book. */
  followUp(c: number, round: number, q: number, question: string): Promise<string | null> {
    return this.answer(SAVANT_SLOTS.followUp(c, round, q), followUpQuestion(this.chapters[c]?.label, question), text);
  }

  private async answer<T>(slot: number, question: string, check: (r: Response) => Checked<T>): Promise<T | null> {
    if (this.log.blocked.has(slot) && this.o.retryLost !== true) throw new Error(lostMessage(slot));
    const { system, messages, ...rest } = this.request(question);
    const done = await askTwice(this.log, slot, { ...rest, ...(system !== undefined ? { system } : {}) }, messages[0]!, check, (u) => addUsage(this.usage, u));
    return done.ok ? done.value : null;
  }
}
