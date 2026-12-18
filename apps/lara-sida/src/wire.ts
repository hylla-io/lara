/**
 * The ink page's contract with lara-server: the paths, the page id rule and the JSON of each
 * operation. The server imports these from the package entry, so both sides agree.
 */
import { type Stroke, strokeFromJson, type StrokeJsonV1, strokeToJson } from "linje";
import type { InkOp } from "./history.ts";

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

/** Reads the unsent queue kept in local storage; anything malformed is dropped. */
export function parseQueue(text: string | null): WireOp[] {
  if (text === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const out: WireOp[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const o = item as Record<string, unknown>;
    try {
      if (o.kind === "add") out.push(toWire({ kind: "add", stroke: strokeFromJson(o.stroke) }));
      else if (o.kind === "hide" || o.kind === "show") out.push({ kind: o.kind, ids: parseIds(JSON.stringify({ ids: o.ids })) });
    } catch {
      // A malformed entry cannot be sent; drop it.
    }
  }
  return out;
}
