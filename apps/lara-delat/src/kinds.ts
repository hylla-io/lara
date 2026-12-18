/**
 * The kinds of change Lära writes into entries, each payload versioned by its own "v".
 * Every payload may carry meta.seen: the cursor its device had pulled to when it wrote the
 * entry, which conflicts() uses to tell "after" from "at the same time".
 *
 * A stroke is carried in linje's JSON form; this module checks its outline (v, id, arrays),
 * and the receiver decodes it fully with linje.
 */
import { ContractError, type Entry, exactKeys, isRecord, type Json } from "./entry.ts";

export const KIND_STROKE_ADD = "stroke.add";
export const KIND_STROKE_HIDE = "stroke.hide";
export const KIND_STROKE_SHOW = "stroke.show";
export const KIND_PAGE_CREATE = "page.create";
export const KIND_PAGE_RENAME = "page.rename";
export const KIND_NOTE_TEXT = "note.text";
export const KIND_READING_ADD = "reading.add";
export const KIND_READING_CORRECT = "reading.correct";

export const CHANGE_KINDS = [
  KIND_STROKE_ADD,
  KIND_STROKE_HIDE,
  KIND_STROKE_SHOW,
  KIND_PAGE_CREATE,
  KIND_PAGE_RENAME,
  KIND_NOTE_TEXT,
  KIND_READING_ADD,
  KIND_READING_CORRECT,
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface ChangeMeta {
  readonly seen?: string;
}

/** A linje stroke in its JSON form, seen from outside: the rest is linje's to check. */
export interface StrokeJsonOutline {
  readonly v: 1;
  readonly id: string;
  readonly [key: string]: Json;
}

export interface Region {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** A box in page units. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type ReadingReason = "misread" | "my-change";

/**
 * A reading's result and a correction's blocks, seen from outside: their full shape is the
 * reader's (blicka) to check, so the receiver decodes them fully.
 */
export type JsonObject = { readonly [key: string]: Json };

export type Change =
  | { readonly kind: "stroke.add"; readonly v: 1; readonly page: string; readonly stroke: StrokeJsonOutline; readonly meta?: ChangeMeta }
  | { readonly kind: "stroke.hide" | "stroke.show"; readonly v: 1; readonly page: string; readonly ids: readonly string[]; readonly meta?: ChangeMeta }
  | { readonly kind: "page.create" | "page.rename"; readonly v: 1; readonly page: string; readonly title: string; readonly meta?: ChangeMeta }
  | {
      readonly kind: "note.text";
      readonly v: 1;
      readonly page: string;
      readonly region: Region;
      readonly text: string;
      readonly source: "typed" | "converted";
      readonly meta?: ChangeMeta;
    }
  | {
      readonly kind: "reading.add";
      readonly v: 1;
      readonly page: string;
      /** The reading's id. */
      readonly reading: string;
      readonly box: Box;
      readonly strokeIds: readonly string[];
      readonly result: JsonObject;
      readonly meta?: ChangeMeta;
    }
  | {
      readonly kind: "reading.correct";
      readonly v: 1;
      readonly page: string;
      /** The id of the reading corrected. */
      readonly reading: string;
      readonly blocks: readonly JsonObject[];
      readonly reason: ReadingReason;
      readonly meta?: ChangeMeta;
    };

const PAGE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_TITLE = 200;
const MAX_IDS = 10_000;
const MAX_BLOCKS = 200;

export const isPageId = (v: unknown): v is string => typeof v === "string" && PAGE.test(v);
const isShortId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 128;
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function isChangeKind(kind: string): kind is ChangeKind {
  return (CHANGE_KINDS as readonly string[]).includes(kind);
}

function meta(value: unknown): ChangeMeta | undefined {
  if (value === undefined) return undefined;
  const m = exactKeys(value, "meta", [], ["seen"]);
  if (m.seen === undefined) return {};
  if (typeof m.seen !== "string" || m.seen.length > 64) throw new ContractError("meta.seen must be a cursor");
  return { seen: m.seen };
}

function withMeta<T extends object>(base: T, m: ChangeMeta | undefined): T & { meta?: ChangeMeta } {
  return m === undefined ? base : { ...base, meta: m };
}

function page(p: Record<string, unknown>): string {
  if (!isPageId(p.page)) throw new ContractError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
  return p.page;
}

function box(value: unknown, kind: string): Box {
  const b = exactKeys(value, "box", ["x", "y", "w", "h"]);
  if (![b.x, b.y, b.w, b.h].every(isFiniteNumber) || (b.w as number) < 0 || (b.h as number) < 0) {
    throw new ContractError(kind + ": box must have finite x, y, w, h, with w and h not below 0");
  }
  return { x: b.x as number, y: b.y as number, w: b.w as number, h: b.h as number };
}

/** Reads the payload of a known kind; throws ContractError on a fault. */
export function readChange(kind: ChangeKind, payload: Json): Change {
  switch (kind) {
    case "stroke.add": {
      const p = exactKeys(payload, kind, ["v", "page", "stroke"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      const s = p.stroke;
      if (!isRecord(s) || s.v !== 1 || !isShortId(s.id)) throw new ContractError(kind + ": stroke must be linje's JSON form, v 1, with an id");
      return withMeta({ kind, v: 1, page: page(p), stroke: s as unknown as StrokeJsonOutline }, meta(p.meta));
    }
    case "stroke.hide":
    case "stroke.show": {
      const p = exactKeys(payload, kind, ["v", "page", "ids"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (!Array.isArray(p.ids) || p.ids.length > MAX_IDS || !p.ids.every(isShortId)) throw new ContractError(kind + ": ids must be at most " + MAX_IDS + " ids of 1 to 128 characters");
      return withMeta({ kind, v: 1, page: page(p), ids: p.ids as string[] }, meta(p.meta));
    }
    case "page.create":
    case "page.rename": {
      const p = exactKeys(payload, kind, ["v", "page", "title"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (typeof p.title !== "string" || p.title.length > MAX_TITLE) throw new ContractError(kind + ": title must be text of at most " + MAX_TITLE + " characters");
      return withMeta({ kind, v: 1, page: page(p), title: p.title }, meta(p.meta));
    }
    case "note.text": {
      const p = exactKeys(payload, kind, ["v", "page", "region", "text", "source"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      const r = exactKeys(p.region, "region", ["id", "x", "y", "w", "h"]);
      if (!isShortId(r.id) || ![r.x, r.y, r.w, r.h].every(isFiniteNumber) || (r.w as number) < 0 || (r.h as number) < 0) {
        throw new ContractError(kind + ": region must have an id and finite x, y, w, h");
      }
      if (typeof p.text !== "string") throw new ContractError(kind + ": text must be text");
      if (p.source !== "typed" && p.source !== "converted") throw new ContractError(kind + ": source must be typed or converted");
      const region: Region = { id: r.id, x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number };
      return withMeta({ kind, v: 1, page: page(p), region, text: p.text, source: p.source }, meta(p.meta));
    }
    case "reading.add": {
      const p = exactKeys(payload, kind, ["v", "page", "reading", "box", "strokeIds", "result"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (!isShortId(p.reading)) throw new ContractError(kind + ": reading must be an id of 1 to 128 characters");
      if (!Array.isArray(p.strokeIds) || p.strokeIds.length > MAX_IDS || !p.strokeIds.every(isShortId)) {
        throw new ContractError(kind + ": strokeIds must be at most " + MAX_IDS + " ids of 1 to 128 characters");
      }
      if (!isRecord(p.result)) throw new ContractError(kind + ": result must be an object");
      const change = { kind, v: 1, page: page(p), reading: p.reading, box: box(p.box, kind), strokeIds: p.strokeIds as string[], result: p.result as JsonObject } as const;
      return withMeta(change, meta(p.meta));
    }
    case "reading.correct": {
      const p = exactKeys(payload, kind, ["v", "page", "reading", "blocks", "reason"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (!isShortId(p.reading)) throw new ContractError(kind + ": reading must be an id of 1 to 128 characters");
      if (!Array.isArray(p.blocks) || p.blocks.length > MAX_BLOCKS || !p.blocks.every(isRecord)) {
        throw new ContractError(kind + ": blocks must be a list of at most " + MAX_BLOCKS + " objects");
      }
      if (p.reason !== "misread" && p.reason !== "my-change") throw new ContractError(kind + ': reason must be "misread" or "my-change"');
      const change = { kind, v: 1, page: page(p), reading: p.reading, blocks: p.blocks as JsonObject[], reason: p.reason } as const;
      return withMeta(change, meta(p.meta));
    }
  }
}

/** The change an entry holds, or null when its kind is not one Lära knows (kept, not read). */
export function changeOf(entry: Entry): Change | null {
  return isChangeKind(entry.kind) ? readChange(entry.kind, entry.payload) : null;
}

/** What a change touches, as "stroke:<page>/<id>", "page:<page>", "note:<page>/<region>" or "reading:<page>/<id>". */
export function targetsOf(change: Change): string[] {
  switch (change.kind) {
    case "stroke.add":
      return ["stroke:" + change.page + "/" + change.stroke.id];
    case "stroke.hide":
    case "stroke.show":
      return change.ids.map((id) => "stroke:" + change.page + "/" + id);
    case "page.create":
    case "page.rename":
      return ["page:" + change.page];
    case "note.text":
      return ["note:" + change.page + "/" + change.region.id];
    case "reading.add":
    case "reading.correct":
      return ["reading:" + change.page + "/" + change.reading];
  }
}
