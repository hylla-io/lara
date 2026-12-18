/**
 * Readings of handwriting and the person's corrections, kept in the change log as entries from
 * device "mac-page" (their stored form is reading-notes.ts). The log holds the whole reading and
 * every correction; the newest correction of a reading is the one shown.
 */
import { type Block, BLOCK_KINDS, type BlockKind, type DoubtMark, type Reading } from "blicka";
import { cursorAt, isPageId, isRecord, type LoggedEntry, MAX_PAYLOAD_BYTES, payloadBytes } from "lara-delat";
import type { ChangeLog, IndexRow } from "./changelog.ts";
import { decodeReadingEvent, encodeReadingEvent, mayHoldReading, mayNameReading, type ReadingEvent } from "./reading-notes.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export type CorrectionReason = "misread" | "my-change";

export interface PageBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface ReadingRecord {
  readonly id: string;
  readonly page: string;
  readonly strokeIds: readonly string[];
  readonly box: PageBox;
  readonly reading: Reading;
  readonly corrected?: { readonly blocks: readonly Block[] };
  /** When the reading was made, epoch milliseconds. */
  readonly time: number;
}

/** A request the reading store refuses; the server answers 400 with the message. */
export class ReadingInputError extends Error {
  override name = "ReadingInputError";
}

const MAX_BLOCKS = 200;
const MAX_FIELD = 20_000;
const MAX_DOUBTS = 200;
const MAX_ALTERNATIVES = 20;
const MAX_STROKE_IDS = 10_000;

const fail = (message: string): never => {
  throw new ReadingInputError(message);
};
const isShortId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 128;
const isFinite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const field = (v: unknown, name: string): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || v.length > MAX_FIELD) return fail(name + " must be text of at most " + MAX_FIELD + " characters");
  return v;
};

export function parseBox(value: unknown): PageBox {
  if (!isRecord(value) || ![value.x, value.y, value.w, value.h].every(isFinite) || (value.w as number) < 0 || (value.h as number) < 0) {
    return fail("box must have finite x, y, w, h, with w and h not below 0");
  }
  return { x: value.x as number, y: value.y as number, w: value.w as number, h: value.h as number };
}

export function parseStrokeIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_STROKE_IDS || !value.every(isShortId)) return fail("strokeIds must be at most " + MAX_STROKE_IDS + " ids of 1 to 128 characters");
  return [...value];
}

function parseDoubt(value: unknown): DoubtMark {
  if (!isRecord(value)) return fail("a doubt must be an object");
  const at = value.at;
  if (value.in !== "text" && value.in !== "latex") return fail("a doubt's in must be text or latex");
  if (!Array.isArray(at) || at.length !== 2 || !at.every((n) => Number.isSafeInteger(n) && (n as number) >= 0) || (at[0] as number) > (at[1] as number)) {
    return fail("a doubt's at must be two whole numbers, start then end");
  }
  const read = field(value.read, "a doubt's read") ?? "";
  const alts = value.alternatives;
  if (!Array.isArray(alts) || alts.length > MAX_ALTERNATIVES || !alts.every((a) => typeof a === "string" && a.length <= MAX_FIELD)) {
    return fail("a doubt's alternatives must be at most " + MAX_ALTERNATIVES + " strings");
  }
  const why = field(value.why, "a doubt's why");
  return { in: value.in, at: [at[0] as number, at[1] as number], read, alternatives: [...(alts as string[])], ...(why !== undefined ? { why } : {}) };
}

function parseBlock(value: unknown): Block {
  if (!isRecord(value)) return fail("a block must be an object");
  if (!(BLOCK_KINDS as readonly unknown[]).includes(value.kind)) return fail("a block's kind must be one of " + BLOCK_KINDS.join(", "));
  const text = field(value.text, "a block's text");
  const latex = field(value.latex, "a block's latex");
  const doubt = value.doubt;
  if (!isFinite(doubt) || doubt < 0 || doubt > 1) return fail("a block's doubt must be from 0 to 1");
  const doubts = value.doubts ?? [];
  if (!Array.isArray(doubts) || doubts.length > MAX_DOUBTS) return fail("a block's doubts must be a list of at most " + MAX_DOUBTS);
  let box: PageBox | undefined;
  if (value.box !== undefined && value.box !== null) box = parseBox(value.box);
  return {
    kind: value.kind as BlockKind,
    ...(text !== undefined ? { text } : {}),
    ...(latex !== undefined ? { latex } : {}),
    ...(box !== undefined ? { box } : {}),
    doubt,
    doubts: doubts.map(parseDoubt),
  };
}

/** Blocks as the person fixed them; refused when any part is not of the reading's shape. */
export function parseBlocks(value: unknown): Block[] {
  if (!Array.isArray(value) || value.length > MAX_BLOCKS) return fail("blocks must be a list of at most " + MAX_BLOCKS);
  return value.map(parseBlock);
}

export function parseReason(value: unknown): CorrectionReason {
  if (value !== "misread" && value !== "my-change") return fail('reason must be "misread" or "my-change"');
  return value;
}

/** Folds entries into readings, oldest first; a correction before its reading is ignored. Pure. */
export function foldReadings(entries: readonly LoggedEntry[]): ReadingRecord[] {
  const byId = new Map<string, ReadingRecord>();
  for (const { entry } of entries) {
    const event = decodeReadingEvent(entry);
    if (event === null) continue;
    const key = event.page + "/" + event.id;
    if (event.kind === "reading") {
      if (byId.has(key)) continue;
      byId.set(key, { id: event.id, page: event.page, strokeIds: event.strokeIds, box: event.box, reading: event.reading, time: entry.time });
    } else {
      const old = byId.get(key);
      if (old) byId.set(key, { ...old, corrected: { blocks: event.blocks } });
    }
  }
  return [...byId.values()];
}

export interface ReadingStore {
  list(page: string): Promise<ReadingRecord[]>;
  get(id: string): Promise<ReadingRecord | null>;
  add(options: { page: string; strokeIds: readonly string[]; box: PageBox; reading: Reading }): Promise<ReadingRecord>;
  /** Stores a correction; resolves the reading before it and after it, or null when no reading has the id. */
  correct(options: { id: string; blocks: readonly Block[]; reason: CorrectionReason }): Promise<{ before: ReadingRecord; after: ReadingRecord } | null>;
  /**
   * Stores a correction of a canvas region's result, aimed at the region's id: the region is the
   * reading there (its result came from the reader), so no reading.add comes first, and the
   * readings of the page (foldReadings) do not show it.
   */
  correctRegion(options: { page: string; region: string; blocks: readonly Block[]; reason: CorrectionReason }): Promise<void>;
}

export function createReadingStore(options: { log: ChangeLog; now: () => number; newId: () => string }): ReadingStore {
  const { log } = options;
  const eventsOf = (match: (row: IndexRow) => boolean) => log.select(match);
  const get = async (id: string): Promise<ReadingRecord | null> => {
    if (!isShortId(id)) return null;
    const found = foldReadings(await eventsOf((row) => mayNameReading(row, id)));
    return found.find((r) => r.id === id) ?? null;
  };
  const write = (event: ReadingEvent) =>
    log.appendLocal((turn) => {
      const { kind, payload } = encodeReadingEvent(event, cursorAt(turn.head));
      // The log refuses to read back a payload over MAX_PAYLOAD_BYTES.
      if (payloadBytes(payload) > MAX_PAYLOAD_BYTES) throw new ReadingInputError("this is too large to keep");
      return [{ id: options.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind, payload }];
    });
  return {
    async list(page) {
      if (!isPageId(page)) throw new ReadingInputError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
      return foldReadings(await eventsOf((row) => mayHoldReading(row) && row.page === page));
    },
    get,
    async add({ page, strokeIds, box, reading }) {
      if (!isPageId(page)) throw new ReadingInputError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
      const id = options.newId();
      await write({ kind: "reading", page, id, box, strokeIds: [...strokeIds], reading });
      const made = await get(id);
      if (!made) throw new Error("the reading just written is not in the log");
      return made;
    },
    async correct({ id, blocks, reason }) {
      const before = await get(id);
      if (!before) return null;
      await write({ kind: "correction", page: before.page, id, blocks: [...blocks], reason });
      const after = await get(id);
      if (!after) throw new Error("the reading just corrected is not in the log");
      return { before, after };
    },
    async correctRegion({ page, region, blocks, reason }) {
      if (!isPageId(page)) throw new ReadingInputError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
      if (!isShortId(region)) throw new ReadingInputError("region must be an id of 1 to 128 characters");
      await write({ kind: "correction", page, id: region, blocks: [...blocks], reason });
    },
  };
}
