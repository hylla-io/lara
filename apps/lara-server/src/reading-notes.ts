/**
 * How a reading and a correction are written in the change log, and read back. This is the one
 * place that knows the stored form: today each is a "note.text" entry whose region is the
 * reading (its id and box) and whose text is a small JSON document. When lara-delat has the kinds
 * "reading.add" and "reading.correct", only this file changes; entries already written in the
 * note form must still decode, so decodeReadingEvent keeps reading both.
 */
import type { Block, Reading } from "blicka";
import { type Entry, isPageId, isRecord, type Json, KIND_NOTE_TEXT } from "lara-delat";
import type { IndexRow } from "./changelog.ts";
import type { CorrectionReason, PageBox } from "./readings.ts";

interface EventBase {
  readonly page: string;
  /** The reading's id; a correction names the reading it corrects. */
  readonly id: string;
  /** The reading's box in page units. */
  readonly box: PageBox;
}

export type ReadingEvent =
  | (EventBase & { readonly kind: "reading"; readonly strokeIds: readonly string[]; readonly reading: Reading })
  | (EventBase & { readonly kind: "correction"; readonly blocks: readonly Block[]; readonly reason: CorrectionReason });

/** Whether an index row may hold a reading event of any page; nothing is read from the file. */
export function mayHoldReading(row: IndexRow): boolean {
  return row.kind === KIND_NOTE_TEXT;
}

/** Whether an index row may hold an event of the reading with this id. */
export function mayNameReading(row: IndexRow, id: string): boolean {
  return mayHoldReading(row) && row.targets.some((t) => t.startsWith("note:") && t.endsWith("/" + id));
}

/** The entry kind and payload for an event; seen is the log cursor the writer had read to. */
export function encodeReadingEvent(event: ReadingEvent, seen: string): { kind: string; payload: Json } {
  const doc =
    event.kind === "reading"
      ? { lara: "reading", v: 1, strokeIds: [...event.strokeIds], reading: event.reading }
      : { lara: "correction", v: 1, blocks: [...event.blocks], reason: event.reason };
  const region = { id: event.id, ...event.box };
  return { kind: KIND_NOTE_TEXT, payload: { v: 1, page: event.page, region, text: JSON.stringify(doc), source: "converted", meta: { seen } } as unknown as Json };
}

/** The event an entry holds; null for any other entry, such as a note a person typed. */
export function decodeReadingEvent(entry: Entry): ReadingEvent | null {
  if (entry.kind !== KIND_NOTE_TEXT || !isRecord(entry.payload)) return null;
  const p = entry.payload;
  const region = p.region;
  if (!isPageId(p.page) || !isRecord(region) || typeof region.id !== "string" || typeof p.text !== "string") return null;
  const box = { x: region.x as number, y: region.y as number, w: region.w as number, h: region.h as number };
  let doc: unknown;
  try {
    doc = JSON.parse(p.text);
  } catch {
    return null;
  }
  if (!isRecord(doc) || doc.v !== 1) return null;
  const base = { page: p.page, id: region.id, box };
  if (doc.lara === "reading" && isRecord(doc.reading) && Array.isArray(doc.strokeIds)) {
    return { ...base, kind: "reading", strokeIds: doc.strokeIds as string[], reading: doc.reading as unknown as Reading };
  }
  if (doc.lara === "correction" && Array.isArray(doc.blocks)) {
    return { ...base, kind: "correction", blocks: doc.blocks as unknown as Block[], reason: doc.reason === "my-change" ? "my-change" : "misread" };
  }
  return null;
}
