/**
 * The ink page's contract with lara-server: the paths, the page id rule and the JSON of each
 * operation. The server imports these from the package entry, so both sides agree.
 */
import { type Stroke, strokeFromJson, type StrokeJsonV1, strokeToJson } from "linje";
import type { InkOp } from "./history.ts";
import type { Refused } from "./outbox.ts";

export const API_STROKES = "/api/strokes";
export const API_HIDE = "/api/strokes/hide";
export const API_SHOW = "/api/strokes/show";

/** Most ids one hide or show may carry. */
export const MAX_IDS = 10_000;

const PAGE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isPageId(value: string): boolean {
  return PAGE_ID.test(value);
}

/** An operation as stored in the unsent queue. */
export type WireOp =
  | { readonly kind: "add"; readonly stroke: StrokeJsonV1 }
  | { readonly kind: "hide"; readonly ids: readonly string[] }
  | { readonly kind: "show"; readonly ids: readonly string[] };

export function toWire(op: InkOp): WireOp {
  return op.kind === "add" ? { kind: "add", stroke: strokeToJson(op.stroke) } : op;
}

export function fromWire(op: WireOp): InkOp {
  return op.kind === "add" ? { kind: "add", stroke: strokeFromJson(op.stroke) } : op;
}

/** The request that stores one operation. */
export function requestFor(op: WireOp, page: string): { path: string; body: string } {
  const q = "?page=" + encodeURIComponent(page);
  if (op.kind === "add") return { path: API_STROKES + q, body: JSON.stringify(op.stroke) };
  return { path: (op.kind === "hide" ? API_HIDE : API_SHOW) + q, body: JSON.stringify({ ids: op.ids }) };
}

/** Reads a hide or show body: `{"ids": [...]}`, each id 1 to 128 characters. Throws on a fault. */
export function parseIds(text: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("the body is not JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("the body must be an object");
  const ids = (value as Record<string, unknown>).ids;
  if (!Array.isArray(ids)) throw new Error("ids must be an array");
  if (ids.length > MAX_IDS) throw new Error(`more than ${MAX_IDS} ids`);
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0 || id.length > 128) throw new Error("each id must be 1 to 128 characters");
  }
  return ids as string[];
}

/** Reads the answer of GET /api/strokes; strokes that fail the decoder are counted, not kept. */
export function parseStrokeList(value: unknown): { strokes: Stroke[]; bad: number } {
  const list = typeof value === "object" && value !== null ? (value as Record<string, unknown>).strokes : undefined;
  if (!Array.isArray(list)) return { strokes: [], bad: 0 };
  const strokes: Stroke[] = [];
  let bad = 0;
  for (const item of list) {
    try {
      strokes.push(strokeFromJson(item));
    } catch {
      bad += 1;
    }
  }
  return { strokes, bad };
}

/** The outbox as kept in local storage between visits. */
export interface SavedOutbox {
  readonly pending: readonly WireOp[];
  readonly refused: readonly Refused[];
}

/** The text kept in local storage for the outbox. */
export function saveOutboxText(saved: SavedOutbox): string {
  return JSON.stringify({ v: 1, pending: saved.pending, refused: saved.refused });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readOp(item: unknown): WireOp {
  if (typeof item !== "object" || item === null) throw new Error("not an object");
  const o = item as Record<string, unknown>;
  if (o.kind === "add") return toWire({ kind: "add", stroke: strokeFromJson(o.stroke) });
  if (o.kind === "hide" || o.kind === "show") return { kind: o.kind, ids: parseIds(JSON.stringify({ ids: o.ids })) };
  throw new Error("not a known kind of change");
}

function readRefused(item: unknown): Refused {
  if (typeof item === "object" && item !== null) {
    const o = item as Record<string, unknown>;
    if (typeof o.data === "string" && typeof o.reason === "string") return { data: o.data, reason: o.reason };
  }
  return { data: JSON.stringify(item) ?? String(item), reason: "kept from an earlier visit in a form this page cannot read" };
}

/**
 * Reads the outbox kept in local storage: the saved object, or the plain array of earlier
 * versions. An entry that cannot be read is not dropped: it moves to the refused list with
 * the reason, so the person sees it and can copy it out.
 */
export function parseSavedOutbox(text: string | null): SavedOutbox {
  if (text === null) return { pending: [], refused: [] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { pending: [], refused: [{ data: text, reason: "the saved changes are not readable JSON" }] };
  }
  const o = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  const pendingIn: unknown[] = Array.isArray(value) ? value : Array.isArray(o?.pending) ? o.pending : [];
  const refused: Refused[] = Array.isArray(o?.refused) ? o.refused.map(readRefused) : [];
  if (!Array.isArray(value) && o === null) refused.push({ data: text, reason: "the saved changes are in an unknown form" });
  const pending: WireOp[] = [];
  for (const item of pendingIn) {
    try {
      pending.push(readOp(item));
    } catch (error) {
      refused.push({ data: JSON.stringify(item) ?? String(item), reason: "could not be read back: " + message(error) });
    }
  }
  return { pending, refused };
}
