import { shortHash } from "karta";
import type { Model, Request, Response } from "uttag";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import type { StateStore } from "../state.ts";
import type { Book, Window } from "../types.ts";
import { wholeBookPlan } from "../whole-book.ts";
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
  /** The chapters in book order; undefined is a book with no chapter headings. */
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

  static async open(o: BookReaderOptions): Promise<BookReader> {
    const key = `${shortHash(o.book.text)}-${shortHash(JSON.stringify([o.book.source, "course-savant-v1"]))}`;
    const log = await CallLog.open({
      store: o.store, path: o.calls, key, model: o.model, tag: SAVANT_TAG, otherJob: OTHER_BOOK,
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

  /** The outline, or null when it came back empty twice. */
  outline(): Promise<string | null> {
    return this.answer(SAVANT_SLOTS.outline, outlineQuestion());
  }

  /** What the book says in one chapter, by its index in plan.chapters. */
  chapter(c: number): Promise<string | null> {
    const chapter = this.plan.chapters[c];
    return this.answer(SAVANT_SLOTS.chapter(c), chapterQuestion(chapter, sectionsOf(this.plan, chapter)));
  }

  /** One follow-up question from stage B, put to the book. */
  followUp(c: number, round: number, q: number, question: string): Promise<string | null> {
    return this.answer(SAVANT_SLOTS.followUp(c, round, q), followUpQuestion(this.plan.chapters[c], question));
  }

  private async answer(slot: number, question: string): Promise<string | null> {
    if (this.log.blocked.has(slot) && this.o.retryLost !== true) throw new Error(lostMessage(slot));
    const { system, messages, ...rest } = this.request(question);
    const check = (r: Response): Checked<string> =>
      r.text.trim() === "" ? { ok: false, faults: ["the answer is empty; answer the question in prose or loose JSON"] } : { ok: true, value: r.text };
    const done = await askTwice(this.log, slot, { ...rest, ...(system !== undefined ? { system } : {}) }, messages[0]!, check, (u) => addUsage(this.usage, u));
    return done.ok ? done.value : null;
  }
}
