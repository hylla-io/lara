/**
 * How a reading and a correction are written in the change log, and read back. This is the one
 * place that knows the stored form: each is a "reading.add" or "reading.correct" entry (see
 * lara-delat). Logs also hold readings in an older form, a "note.text" entry whose region is the
 * reading (its id and box) and whose text is a small JSON document; decodeReadingEvent reads
 * both, so nothing a person read before is lost.
 */
import type { Block, Reading } from "blicka";
import { type Entry, isPageId, isRecord, type Json, KIND_NOTE_TEXT, KIND_READING_ADD, KIND_READING_CORRECT, readChange } from "lara-delat";
import type { IndexRow } from "./changelog.ts";
import type { CorrectionReason, PageBox } from "./readings.ts";

export type ReadingEvent =
  | {
      readonly kind: "reading";
      readonly page: string;
      readonly id: string;
      readonly box: PageBox;
      readonly strokeIds: readonly string[];
      readonly reading: Reading;
    }
  | {
      readonly kind: "correction";
      readonly page: string;
      /** The id of the reading it corrects. */
      readonly id: string;
      readonly blocks: readonly Block[];
      readonly reason: CorrectionReason;
    };

const READING_KINDS: readonly string[] = [KIND_READING_ADD, KIND_READING_CORRECT, KIND_NOTE_TEXT];

/** Whether an index row may hold a reading event of any page; nothing is read from the file. */
export function mayHoldReading(row: IndexRow): boolean {
  return READING_KINDS.includes(row.kind);
}

/** Whether an index row may hold an event of the reading with this id. */
export function mayNameReading(row: IndexRow, id: string): boolean {
  return mayHoldReading(row) && row.targets.some((t) => (t.startsWith("reading:") || t.startsWith("note:")) && t.endsWith("/" + id));
}

/** The entry kind and payload for an event; seen is the log cursor the writer had read to. */
export function encodeReadingEvent(event: ReadingEvent, seen: string): { kind: string; payload: Json } {
  const meta = { seen };
  if (event.kind === "reading") {
    const payload = { v: 1, page: event.page, reading: event.id, box: { ...event.box }, strokeIds: [...event.strokeIds], result: event.reading, meta };
    return { kind: KIND_READING_ADD, payload: payload as unknown as Json };
  }
  const payload = { v: 1, page: event.page, reading: event.id, blocks: [...event.blocks], reason: event.reason, meta };
  return { kind: KIND_READING_CORRECT, payload: payload as unknown as Json };
}

const isReading = (v: unknown): v is Reading => isRecord(v) && Array.isArray(v.blocks);

/** The event an entry holds; null for any other entry, such as a note a person typed, or a malformed one. */
export function decodeReadingEvent(entry: Entry): ReadingEvent | null {
  if (entry.kind === KIND_READING_ADD || entry.kind === KIND_READING_CORRECT) {
    let change;
    try {
      change = readChange(entry.kind, entry.payload);
    } catch {
      return null;
    }
    if (change.kind === "reading.add") {
      if (!isReading(change.result)) return null;
      return { kind: "reading", page: change.page, id: change.reading, box: change.box, strokeIds: change.strokeIds, reading: change.result as unknown as Reading };
    }
    if (change.kind === "reading.correct") {
      return { kind: "correction", page: change.page, id: change.reading, blocks: change.blocks as unknown as Block[], reason: change.reason };
    }
    return null;
  }
  return decodeNoteForm(entry);
}

/** The older form: a converted "note.text" whose text is { lara, v: 1, ... }. */
function decodeNoteForm(entry: Entry): ReadingEvent | null {
  if (entry.kind !== KIND_NOTE_TEXT || !isRecord(entry.payload)) return null;
  const p = entry.payload;
  const region = p.region;
  if (!isPageId(p.page) || !isRecord(region) || typeof region.id !== "string" || typeof p.text !== "string") return null;
  let doc: unknown;
  try {
    doc = JSON.parse(p.text);
  } catch {
    return null;
  }
  if (!isRecord(doc) || doc.v !== 1) return null;
  if (doc.lara === "reading" && isReading(doc.reading) && Array.isArray(doc.strokeIds)) {
    const box = { x: region.x as number, y: region.y as number, w: region.w as number, h: region.h as number };
    return { kind: "reading", page: p.page, id: region.id, box, strokeIds: doc.strokeIds as string[], reading: doc.reading };
  }
  if (doc.lara === "correction" && Array.isArray(doc.blocks)) {
    return { kind: "correction", page: p.page, id: region.id, blocks: doc.blocks as unknown as Block[], reason: doc.reason === "my-change" ? "my-change" : "misread" };
  }
  return null;
}
