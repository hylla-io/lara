/**
 * The notebook's contract with lara-server beyond strokes: pages, the reader's config, reading,
 * readings and corrections. Parsers accept what the server sends and drop what they cannot read;
 * a missing endpoint (404) is a normal answer the page degrades on.
 */
import { BLOCK_KINDS, type Block, type BlockKind, type Box, type DoubtMark, type Reading } from "blicka";
import { isPageId } from "./wire.ts";

export const API_PAGES = "/api/pages";
export const API_CONFIG = "/api/config";
export const API_READ = "/api/read";
export const API_READINGS = "/api/readings";

export interface PageInfo {
  readonly id: string;
  readonly title: string;
  /** Epoch milliseconds, as the server sends them; 0 when unknown. */
  readonly created: number;
  readonly updated: number;
  readonly strokes: number;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
/** A time from the server: epoch milliseconds; an ISO string is read too. 0 when unknown. */
export const epochMs = (v: unknown): number => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const parsed = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};

export function parsePage(value: unknown): PageInfo | undefined {
  if (!isObj(value) || typeof value.id !== "string" || !isPageId(value.id)) return undefined;
  return { id: value.id, title: str(value.title), created: epochMs(value.created), updated: epochMs(value.updated), strokes: num(value.strokes) };
}

/** GET /api/pages: the pages, newest first, as the server sent them. */
export function parsePageList(value: unknown): PageInfo[] {
  const list = isObj(value) ? value.pages : undefined;
  if (!Array.isArray(list)) return [];
  return list.map(parsePage).filter((p): p is PageInfo => p !== undefined);
}

/** POST /api/pages and the rename: `{ page }`. */
export function parsePageReply(value: unknown): PageInfo | undefined {
  return isObj(value) ? parsePage(value.page) : undefined;
}

/** What a person sees as a page's name: its title, or its id when it has none. */
export function pageLabel(page: Pick<PageInfo, "id" | "title">): string {
  const t = page.title.trim();
  return t === "" ? "Page " + page.id : t;
}

export const TITLE_MAX = 200;

export function renameBody(title: string): string {
  return JSON.stringify({ title: title.trim().slice(0, TITLE_MAX) });
}

export const renamePath = (id: string): string => API_PAGES + "/" + encodeURIComponent(id) + "/rename";
/** Takes a page out of the list for good (POST, body "{}"); its entries stay in the log. */
export const removePagePath = (id: string): string => API_PAGES + "/" + encodeURIComponent(id) + "/remove";

// ---- config -----------------------------------------------------------------------------------

export interface ReaderState {
  readonly ready: boolean;
  /** Why it is not ready, in words a person reads. */
  readonly why: string;
}

export interface NotebookConfig {
  readonly reader: ReaderState & { readonly model?: string };
  readonly math: ReaderState;
  readonly limits?: { readonly maxUsdPerDay: number; readonly spentUsdToday: number };
}

const part = (v: unknown, fallback: string): ReaderState => {
  if (!isObj(v)) return { ready: false, why: fallback };
  const ready = v.ready === true;
  return { ready, why: ready ? "" : str(v.why, fallback).slice(0, 300) || fallback };
};

/** The config's reader state. A server without the endpoint reads as "not ready", with that reason. */
export function parseConfig(value: unknown): NotebookConfig {
  const o = isObj(value) ? value : {};
  const reader = part(o.reader, "The reader is not set up on this server.");
  const model = isObj(o.reader) && typeof o.reader.model === "string" ? { model: o.reader.model } : {};
  const limits = isObj(o.limits) ? { limits: { maxUsdPerDay: num(o.limits.maxUsdPerDay), spentUsdToday: num(o.limits.spentUsdToday) } } : {};
  return { reader: { ...reader, ...model }, math: part(o.math, "The math service is not set up on this server."), ...limits };
}

/** The config to use when GET /api/config answered with `status` (or did not answer, for null). */
export function configForStatus(status: number | null): NotebookConfig {
  const why = status === null ? "The server cannot be reached, so the page cannot read right now." : "This server cannot read handwriting yet.";
  return { reader: { ready: false, why }, math: { ready: false, why: "This server has no math service yet." } };
}

// ---- reading ----------------------------------------------------------------------------------

export interface ReadRequest {
  readonly page: string;
  readonly strokeIds: readonly string[];
  /** PNG bytes as base64, no data: prefix. */
  readonly png: string;
  readonly box: Box;
}

/** The body of POST /api/read. */
export function readBody(request: ReadRequest): string {
  const { x, y, w, h } = request.box;
  return JSON.stringify({
    page: request.page,
    strokeIds: [...request.strokeIds],
    image: { mediaType: "image/png", data: request.png },
    box: { x, y, w, h },
  });
}

/** A plain, fixed sentence for a failed read; the server's own text is never shown. */
export function readFailure(status: number | null): string {
  switch (status) {
    case null:
      return "The server cannot be reached. Your ink is safe; read it again when the server is back.";
    case 503:
      return "No reader is set up on the server. Your ink is safe.";
    case 402:
      return "Reading this would pass today's spending limit. Your ink is safe; read it tomorrow or raise the limit.";
    case 502:
      return "The reader failed this time. Your ink is safe; try again.";
    case 404:
      return "This server cannot read handwriting yet.";
    case 400:
      return "The server could not take this picture of your ink. Your ink is safe; select less and read again.";
    case 413:
      return "This selection is too large to read at once. Select less and read again.";
    case 507:
      return "The server's storage is full, so the reading cannot be kept. Your ink is safe; free space on the Mac, then read again.";
    default:
      return "Reading did not work (the server answered " + status + "). Your ink is safe.";
  }
}

function parseDoubt(v: unknown, block: Obj): DoubtMark | undefined {
  if (!isObj(v) || (v.in !== "text" && v.in !== "latex") || !Array.isArray(v.at)) return undefined;
  const field = block[v.in];
  if (typeof field !== "string") return undefined;
  const [a, b] = v.at;
  if (typeof a !== "number" || typeof b !== "number" || !Number.isInteger(a) || !Number.isInteger(b)) return undefined;
  if (a < 0 || b < a || b > field.length) return undefined;
  const alternatives = Array.isArray(v.alternatives) ? v.alternatives.filter((x): x is string => typeof x === "string") : [];
  return {
    in: v.in,
    at: [a, b],
    read: field.slice(a, b),
    alternatives,
    ...(typeof v.why === "string" ? { why: v.why } : {}),
  };
}

function parseBox(v: unknown): Box | undefined {
  if (!isObj(v)) return undefined;
  const box = { x: num(v.x, NaN), y: num(v.y, NaN), w: num(v.w, NaN), h: num(v.h, NaN) };
  return Object.values(box).every(Number.isFinite) ? box : undefined;
}

export function parseBlock(v: unknown): Block | undefined {
  if (!isObj(v) || !(BLOCK_KINDS as readonly unknown[]).includes(v.kind)) return undefined;
  const box = parseBox(v.box);
  const doubts = Array.isArray(v.doubts) ? v.doubts.map((d) => parseDoubt(d, v)).filter((d): d is DoubtMark => d !== undefined) : [];
  return {
    kind: v.kind as BlockKind,
    ...(typeof v.text === "string" ? { text: v.text } : {}),
    ...(typeof v.latex === "string" ? { latex: v.latex } : {}),
    ...(box ? { box } : {}),
    doubt: Math.min(1, Math.max(0, num(v.doubt))),
    doubts,
  };
}

export function parseReading(v: unknown): Reading | undefined {
  if (!isObj(v) || !Array.isArray(v.blocks)) return undefined;
  const usage = isObj(v.usage) ? v.usage : {};
  return {
    version: 1,
    blocks: v.blocks.map(parseBlock).filter((b): b is Block => b !== undefined),
    usage: usage as unknown as Reading["usage"],
    model: str(v.model),
  };
}

export interface ReadingRecord {
  readonly id: string;
  readonly page: string;
  readonly strokeIds: readonly string[];
  /** The region read, in page units. */
  readonly box: Box;
  readonly reading: Reading;
  readonly corrected?: { readonly blocks: readonly Block[] };
  /** Epoch milliseconds. */
  readonly time: number;
}

/** One record of GET /api/readings; also builds the record of a fresh POST /api/read reply. */
export function parseRecord(v: unknown): ReadingRecord | undefined {
  if (!isObj(v) || typeof v.id !== "string" || v.id === "") return undefined;
  const reading = parseReading(v.reading);
  const box = parseBox(v.box);
  if (!reading || !box) return undefined;
  const ids = Array.isArray(v.strokeIds) ? v.strokeIds.filter((x): x is string => typeof x === "string") : [];
  const fixed = isObj(v.corrected) && Array.isArray(v.corrected.blocks)
    ? { corrected: { blocks: v.corrected.blocks.map(parseBlock).filter((b): b is Block => b !== undefined) } }
    : {};
  return { id: v.id, page: str(v.page), strokeIds: ids, box, reading, ...fixed, time: epochMs(v.time) };
}

export function parseReadings(value: unknown): ReadingRecord[] {
  const list = isObj(value) ? value.readings : undefined;
  if (!Array.isArray(list)) return [];
  return list.map(parseRecord).filter((r): r is ReadingRecord => r !== undefined);
}

/** The record for a 200 from POST /api/read: `{ id, reading }` joined with what was sent. */
export function recordFromReply(value: unknown, sent: { page: string; strokeIds: readonly string[]; box: Box; time: number }): ReadingRecord | undefined {
  if (!isObj(value)) return undefined;
  return parseRecord({ ...sent, id: value.id, reading: value.reading });
}

/** The blocks a person sees: their correction when there is one. */
export function shownBlocks(record: ReadingRecord): readonly Block[] {
  return record.corrected?.blocks ?? record.reading.blocks;
}

// ---- corrections ------------------------------------------------------------------------------

/** "misread": the reader got it wrong, which teaches the person's style sheet. "my-change": the work changed. */
export type CorrectReason = "misread" | "my-change";

export const correctPath = (readingId: string): string => API_READINGS + "/" + encodeURIComponent(readingId) + "/correct";

export function correctBody(blocks: readonly Block[], reason: CorrectReason): string {
  return JSON.stringify({ blocks, reason });
}

/** Ids of the visible strokes no reading has taken yet, in page order. */
export function unreadIds(visible: readonly string[], records: readonly ReadingRecord[]): string[] {
  const read = new Set(records.flatMap((r) => r.strokeIds));
  return visible.filter((id) => !read.has(id));
}
