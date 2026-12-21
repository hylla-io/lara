/**
 * The kinds of change Lära writes into entries, each payload versioned by its own "v".
 * Every payload may carry meta.seen: the cursor its device had pulled to when it wrote the
 * entry, which conflicts() uses to tell "after" from "at the same time".
 *
 * A stroke is carried in linje's JSON form; this module checks its outline (v, id, arrays),
 * and the receiver decodes it fully with linje.
 */
import { ContractError, type Entry, exactKeys, isRecord, isSha256Hex, type Json, MAX_BLOB_BYTES } from "./entry.ts";
import { contentKeyOf, isOrderKey, isSectionId, readContent, readShow, type SectionContent, type SectionShow } from "./sections.ts";
import {
  type CanvasView,
  checkStateFields,
  type ConvertWant,
  isConvertWant,
  isRegionState,
  MAX_REGION_ERROR,
  type PortalShape,
  readCanvasId,
  readPortalShape,
  readRegionImage,
  readRegionResult,
  readRegionShape,
  readSettingsPatch,
  readView,
  type RegionImage,
  type RegionResult,
  type RegionShape,
  type RegionState,
  SETTINGS_TARGET,
  type SettingsPatch,
} from "./canvas.ts";
import { isProjectId } from "parm";
import { type AgentTurnFields, GROUP_ID, KIND_AGENT_TURN, KIND_CANVAS_NEAT_REMOVE, KIND_CANVAS_NEAT_SET, type NeatLayer, readNeatLayer, readTurnFields, TURN_KEYS } from "./agent-kinds.ts";

/** The longest name of the reader's model kept on a reading. */
export const MAX_READER_MODEL = 200;
/** The longest name of who served a reading. */
export const MAX_READER_VIA = 64;
/** The most one reading may say it cost, in US dollars: far above any real one. */
export const MAX_READER_COST = 10;
export const KIND_STROKE_ADD = "stroke.add";
export const KIND_STROKE_HIDE = "stroke.hide";
export const KIND_STROKE_SHOW = "stroke.show";
/**
 * Strokes removed for good: the original ink of a converted section past the kept time. A purged id never shows again
 * (a later show or add of it changes nothing), on every device. region names the section it was the ink of, days the
 * time it was kept, so the section can say "The original ink was removed after 30 days." why says what removed it: "time"
 * (the kept time passed) or "size" (the kept ink passed the person's "Keep at most"); absent, the time.
 */
export const KIND_STROKE_PURGE = "stroke.purge";
export const KIND_PAGE_CREATE = "page.create";
export const KIND_PAGE_RENAME = "page.rename";
/** A page put away: it leaves the list of pages; its entries stay in the log, and page.restore brings it back. */
export const KIND_PAGE_REMOVE = "page.remove";
/** A removed page brought back: the last remove or restore of a page decides (page-life.ts). */
export const KIND_PAGE_RESTORE = "page.restore";
/**
 * A removed page deleted for good (purge.ts): it never comes back, whatever restore or write comes after, on any device.
 * Only the Mac writes one, and only for a page already removed; every other entry of the page reads as its stub
 * (KIND_PURGED) from then on, and the Mac's log gives the bytes back at its next compaction.
 */
export const KIND_PAGE_PURGE = "page.purge";
/** A removed project deleted for good (purge.ts), as page.purge is for a page: its own entries read as stubs. */
export const KIND_PROJECT_PURGE = "project.purge";
/**
 * The stub of an entry of a page or project deleted for good: the entry keeps its id, device, seq and time (sync
 * cursors and seq checks depend on them), its kind becomes this one and its payload names only what it belonged to.
 */
export const KIND_PURGED = "purged";
export const KIND_NOTE_TEXT = "note.text";
export const KIND_READING_ADD = "reading.add";
export const KIND_READING_CORRECT = "reading.correct";
export const KIND_HAND_SAVE = "hand.save";
export const KIND_SECTION_ADD = "section.add";
export const KIND_SECTION_SET = "section.set";
export const KIND_SECTION_REMOVE = "section.remove";
/** What a hand.save touches: there is one hand, so every save aims at the same target. */
export const HAND_TARGET = "hand";

export const CHANGE_KINDS = [
  KIND_STROKE_ADD,
  KIND_STROKE_HIDE,
  KIND_STROKE_SHOW,
  KIND_STROKE_PURGE,
  KIND_PAGE_CREATE,
  KIND_PAGE_RENAME,
  KIND_PAGE_REMOVE,
  KIND_NOTE_TEXT,
  KIND_READING_ADD,
  KIND_READING_CORRECT,
  KIND_HAND_SAVE,
  KIND_SECTION_ADD,
  KIND_SECTION_SET,
  KIND_SECTION_REMOVE,
  "canvas.region.set",
  "canvas.region.remove",
  "canvas.region.state",
  "canvas.portal.set",
  "canvas.portal.remove",
  "canvas.view.set",
  "settings.set",
  // The agent on a page (agent-kinds.ts).
  KIND_CANVAS_NEAT_SET,
  KIND_CANVAS_NEAT_REMOVE,
  KIND_AGENT_TURN,
  // A removed page brought back (page-life.ts).
  KIND_PAGE_RESTORE,
  // Deleted for good, and what is left of such a page's or project's entries (purge.ts).
  KIND_PAGE_PURGE,
  KIND_PROJECT_PURGE,
  KIND_PURGED,
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface ChangeMeta {
  readonly seen?: string;
  /** The undo group an entry belongs to: every entry of one agent turn carries "turn-<id>", its undo "turn-<id>-undo". */
  readonly group?: string;
}

/** The linje stroke formats an entry may carry: linje reads both, and writes 2 only when a stroke needs it. */
export const STROKE_JSON_VERSIONS: readonly number[] = [1, 2];

/** A linje stroke in its JSON form, seen from outside: the rest is linje's to check. */
export interface StrokeJsonOutline {
  readonly v: 1 | 2;
  readonly id: string;
  readonly [key: string]: Json;
}

/**
 * What the server's log keeps of a stroke a stroke.purge removed for good, once it has reclaimed
 * the bytes: {"v":1,"id":<id>,"purged":true} in place of the stroke. It still reads as a
 * stroke.add outline, so the entry keeps its place, id, device and seq; linje does not read it,
 * and every fold leaves it out, as it leaves out a purged stroke.
 */
export const purgedStub = (id: string): StrokeJsonOutline => ({ v: 1, id, purged: true });

/** True for the stub of a purged stroke (purgedStub): exactly v 1, an id, and purged true. */
export function isPurgedStub(stroke: unknown): boolean {
  if (!isRecord(stroke) || stroke.purged !== true || stroke.v !== 1 || typeof stroke.id !== "string") return false;
  return Object.keys(stroke).length === 3;
}

/**
 * True for a stroke.add whose stroke is a purged stub. The one rule for a stub, wherever it is met (a push, a pull, a
 * fold, an index row): it is the purge of its stroke, carried in the add's place. Every fold treats it exactly as a
 * stroke.purge of that id (gone for good, no later add or show brings it back); a push may carry one, since a device
 * may push stroke.purge itself, and a refused stub would refuse its whole batch.
 */
export function isPurgedStubAdd(kind: string, payload: unknown): boolean {
  return kind === KIND_STROKE_ADD && isRecord(payload) && isPurgedStub(payload.stroke);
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
  | { readonly kind: "stroke.purge"; readonly v: 1; readonly page: string; readonly ids: readonly string[]; readonly region?: string; readonly days?: number; readonly why?: "time" | "size"; readonly meta?: ChangeMeta }
  | {
      readonly kind: "page.create" | "page.rename";
      readonly v: 1;
      readonly page: string;
      readonly title: string;
      /** With page.rename: the ids of the names this one replaces, as the writing device saw them (see board.ts, conflicts). */
      readonly base?: readonly string[];
      readonly meta?: ChangeMeta;
    }
  | {
      readonly kind: "page.remove";
      readonly v: 1;
      readonly page: string;
      /** The writes on the page the removing device had seen: the highest seq of each device (page-life.ts). Absent on an older remove. */
      readonly upto?: Readonly<Record<string, number>>;
      readonly meta?: ChangeMeta;
    }
  | { readonly kind: "page.restore"; readonly v: 1; readonly page: string; readonly meta?: ChangeMeta }
  /** A removed page deleted for good (purge.ts); upto as in page.remove: the writes the Mac held, so a device can say which of its own never reached it. */
  | { readonly kind: "page.purge"; readonly v: 1; readonly page: string; readonly upto?: Readonly<Record<string, number>>; readonly meta?: ChangeMeta }
  /** A removed project deleted for good (purge.ts). */
  | { readonly kind: "project.purge"; readonly v: 1; readonly project: string; readonly meta?: ChangeMeta }
  /** What is left of an entry of a page or project deleted for good: exactly one of page and project. */
  | { readonly kind: "purged"; readonly v: 1; readonly page?: string; readonly project?: string; readonly meta?: ChangeMeta }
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
    }
  | {
      /**
       * A save of the person's handwriting: the hand (handstil's Hand JSON) and, when saved with
       * it, the trainer progress, each named by the sha256 of its bytes, which are a blob.
       */
      readonly kind: "hand.save";
      readonly v: 1;
      readonly hand: string;
      readonly handBytes: number;
      readonly progress?: string;
      readonly progressBytes?: number;
      readonly meta?: ChangeMeta;
    }
  | {
      /** A new section of a page: its id, its place (order key), its content and how it is shown. */
      readonly kind: "section.add";
      readonly v: 1;
      readonly page: string;
      readonly section: string;
      readonly order: string;
      readonly content: SectionContent;
      readonly show: SectionShow;
      readonly meta?: ChangeMeta;
    }
  | {
      /** A change to a section: each field given replaces the one before; the content keeps its kind. */
      readonly kind: "section.set";
      readonly v: 1;
      readonly page: string;
      readonly section: string;
      readonly order?: string;
      readonly content?: SectionContent;
      readonly show?: SectionShow;
      readonly meta?: ChangeMeta;
    }
  | { readonly kind: "section.remove"; readonly v: 1; readonly page: string; readonly section: string; readonly meta?: ChangeMeta }
  /** A region of the canvas made, or its shape changed; its state is left as it was. */
  | { readonly kind: "canvas.region.set"; readonly v: 1; readonly page: string; readonly region: RegionShape; readonly meta?: ChangeMeta }
  | { readonly kind: "canvas.region.remove"; readonly v: 1; readonly page: string; readonly region: string; readonly meta?: ChangeMeta }
  | {
      /** A region's conversion state: converting carries its picture, converted its result, failed its error. */
      readonly kind: "canvas.region.state";
      readonly v: 1;
      readonly page: string;
      readonly region: string;
      readonly state: RegionState;
      readonly want?: ConvertWant;
      readonly image?: RegionImage;
      readonly result?: RegionResult;
      readonly error?: string;
      /** With converting: one plain line of how it goes, such as "The reading service is busy. Trying again…". */
      readonly progress?: string;
      /** Who set a converted result: the reader, the person correcting it by hand, or the agent on the page. */
      readonly by?: "reader" | "person" | "agent";
      /** With by "reader": the model that read it, as the provider named it (a reading made on a device names it). */
      readonly model?: string;
      /** With by "reader": who served the reading, as the provider named it, when known. */
      readonly via?: string;
      /** With by "reader": what the reading cost in US dollars, as the provider reported it, when it did. */
      readonly cost?: number;
      /** With converted: the ids of the results this one replaces, as the writing device saw them (see board.ts, conflicts). */
      readonly base?: readonly string[];
      readonly meta?: ChangeMeta;
    }
  | { readonly kind: "canvas.portal.set"; readonly v: 1; readonly page: string; readonly portal: PortalShape; readonly meta?: ChangeMeta }
  | { readonly kind: "canvas.portal.remove"; readonly v: 1; readonly page: string; readonly portal: string; readonly meta?: ChangeMeta }
  | { readonly kind: "canvas.view.set"; readonly v: 1; readonly page: string; readonly view: CanvasView; readonly meta?: ChangeMeta }
  /** A change to the person's settings, the same on every page: each setting given replaces the one before. */
  | { readonly kind: "settings.set"; readonly v: 1; readonly patch: SettingsPatch; readonly meta?: ChangeMeta }
  /** A neat layer made or changed (agent-kinds.ts); the ink it covers is never hidden by an entry. */
  | { readonly kind: "canvas.neat.set"; readonly v: 1; readonly page: string; readonly neat: NeatLayer; readonly meta?: ChangeMeta }
  /** A neat layer ended for good; its id is not used again. */
  | { readonly kind: "canvas.neat.remove"; readonly v: 1; readonly page: string; readonly neat: string; readonly meta?: ChangeMeta }
  /** The record of one agent turn on a page: applied, or undone. */
  | ({ readonly kind: "agent.turn"; readonly v: 1; readonly page: string; readonly meta?: ChangeMeta } & AgentTurnFields);

const PAGE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_TITLE = 200;
const MAX_IDS = 10_000;
const MAX_BLOCKS = 200;

export const isPageId = (v: unknown): v is string => typeof v === "string" && PAGE.test(v);
const isShortId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 128;
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isBlobSize = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= MAX_BLOB_BYTES;

export function isChangeKind(kind: string): kind is ChangeKind {
  return (CHANGE_KINDS as readonly string[]).includes(kind);
}

function meta(value: unknown): ChangeMeta | undefined {
  if (value === undefined) return undefined;
  const m = exactKeys(value, "meta", [], ["seen", "group"]);
  if (m.seen !== undefined && (typeof m.seen !== "string" || m.seen.length > 64)) throw new ContractError("meta.seen must be a cursor");
  if (m.group !== undefined && (typeof m.group !== "string" || !GROUP_ID.test(m.group))) throw new ContractError("meta.group must be 1 to 64 of a-z, 0-9 and -");
  return { ...(m.seen !== undefined ? { seen: m.seen as string } : {}), ...(m.group !== undefined ? { group: m.group as string } : {}) };
}

/** The most versions one write may name as replaced: a resolution names every version in conflict. */
export const MAX_BASE = 16;

/** A write's base: the entry ids of the versions it replaces. */
function readBase(value: unknown, kind: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_BASE || !value.every(isShortId)) throw new ContractError(kind + ": base must be at most " + MAX_BASE + " entry ids");
  return value as string[];
}

function refuseBase(kind: string): never {
  throw new ContractError(kind + ": base goes only with state converted");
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
      if (!isRecord(s) || !STROKE_JSON_VERSIONS.includes(s.v as number) || !isShortId(s.id)) throw new ContractError(kind + ": stroke must be linje's JSON form, v 1 or 2, with an id");
      return withMeta({ kind, v: 1, page: page(p), stroke: s as unknown as StrokeJsonOutline }, meta(p.meta));
    }
    case "stroke.hide":
    case "stroke.show": {
      const p = exactKeys(payload, kind, ["v", "page", "ids"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (!Array.isArray(p.ids) || p.ids.length > MAX_IDS || !p.ids.every(isShortId)) throw new ContractError(kind + ": ids must be at most " + MAX_IDS + " ids of 1 to 128 characters");
      return withMeta({ kind, v: 1, page: page(p), ids: p.ids as string[] }, meta(p.meta));
    }
    case "stroke.purge": {
      const p = exactKeys(payload, kind, ["v", "page", "ids"], ["region", "days", "why", "meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (!Array.isArray(p.ids) || p.ids.length > MAX_IDS || !p.ids.every(isShortId)) throw new ContractError(kind + ": ids must be at most " + MAX_IDS + " ids of 1 to 128 characters");
      if (p.region !== undefined && !isShortId(p.region)) throw new ContractError(kind + ": region must be an id of 1 to 128 characters");
      if (p.days !== undefined && !(typeof p.days === "number" && Number.isSafeInteger(p.days) && p.days >= 0 && p.days <= 36_500)) throw new ContractError(kind + ": days must be a whole number from 0 to 36500");
      if (p.why !== undefined && p.why !== "time" && p.why !== "size") throw new ContractError(kind + ': why must be "time" or "size"');
      return withMeta(
        { kind, v: 1, page: page(p), ids: p.ids as string[], ...(p.region !== undefined ? { region: p.region as string } : {}), ...(p.days !== undefined ? { days: p.days as number } : {}), ...(p.why !== undefined ? { why: p.why as "time" | "size" } : {}) },
        meta(p.meta),
      );
    }
    case "page.create":
    case "page.rename": {
      const p = exactKeys(payload, kind, ["v", "page", "title"], kind === "page.rename" ? ["base", "meta"] : ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (typeof p.title !== "string" || p.title.length > MAX_TITLE) throw new ContractError(kind + ": title must be text of at most " + MAX_TITLE + " characters");
      return withMeta({ kind, v: 1, page: page(p), title: p.title, ...(p.base !== undefined ? { base: readBase(p.base, kind) } : {}) }, meta(p.meta));
    }
    case "page.remove":
    case "page.purge": {
      const p = exactKeys(payload, kind, ["v", "page"], ["upto", "meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), ...(p.upto !== undefined ? { upto: readUpto(p.upto, kind) } : {}) }, meta(p.meta));
    }
    case "page.restore": {
      const p = exactKeys(payload, kind, ["v", "page"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p) }, meta(p.meta));
    }
    case "project.purge": {
      const p = exactKeys(payload, kind, ["v", "project"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (!isProjectId(p.project)) throw new ContractError(kind + ": project must be a project id");
      return withMeta({ kind, v: 1, project: p.project }, meta(p.meta));
    }
    case "purged": {
      const p = exactKeys(payload, kind, ["v"], ["page", "project"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if ((p.page === undefined) === (p.project === undefined)) throw new ContractError(kind + ": names exactly one of page and project");
      if (p.page !== undefined) return { kind, v: 1, page: page(p) };
      if (!isProjectId(p.project)) throw new ContractError(kind + ": project must be a project id");
      return { kind, v: 1, project: p.project };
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
    case "hand.save": {
      const p = exactKeys(payload, kind, ["v", "hand", "handBytes"], ["progress", "progressBytes", "meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (!isSha256Hex(p.hand)) throw new ContractError(kind + ": hand must be a sha256 of 64 lower-case hex digits");
      if (!isBlobSize(p.handBytes)) throw new ContractError(kind + ": handBytes must be a whole number from 0 to " + MAX_BLOB_BYTES);
      if ((p.progress === undefined) !== (p.progressBytes === undefined)) throw new ContractError(kind + ": progress and progressBytes go together");
      if (p.progress !== undefined && !isSha256Hex(p.progress)) throw new ContractError(kind + ": progress must be a sha256 of 64 lower-case hex digits");
      if (p.progressBytes !== undefined && !isBlobSize(p.progressBytes)) throw new ContractError(kind + ": progressBytes must be a whole number from 0 to " + MAX_BLOB_BYTES);
      const base = { kind, v: 1, hand: p.hand, handBytes: p.handBytes } as const;
      const withProgress = p.progress !== undefined ? { ...base, progress: p.progress as string, progressBytes: p.progressBytes as number } : base;
      return withMeta(withProgress, meta(p.meta));
    }
    case "section.add": {
      const p = exactKeys(payload, kind, ["v", "page", "section", "order", "kind", "show"], ["ink", "text", "explainer", "meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      const id = sectionId(p, kind);
      const order = orderKey(p.order, kind);
      const key = contentKeyOf(p, kind);
      if (key === null || key !== p.kind) throw new ContractError(kind + ": holds the content of its kind, " + String(p.kind) + ", under that key and no other");
      const content = readContent(key, p[key], kind);
      return withMeta({ kind, v: 1, page: page(p), section: id, order, content, show: readShow(p.show, kind + ": show") }, meta(p.meta));
    }
    case "section.set": {
      const p = exactKeys(payload, kind, ["v", "page", "section"], ["order", "ink", "text", "explainer", "show", "meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      const id = sectionId(p, kind);
      const key = contentKeyOf(p, kind);
      if (p.order === undefined && key === null && p.show === undefined) throw new ContractError(kind + ": changes nothing; give order, show, or the content");
      const change = {
        kind,
        v: 1,
        page: page(p),
        section: id,
        ...(p.order !== undefined ? { order: orderKey(p.order, kind) } : {}),
        ...(key !== null ? { content: readContent(key, p[key], kind) } : {}),
        ...(p.show !== undefined ? { show: readShow(p.show, kind + ": show") } : {}),
      } as const;
      return withMeta(change, meta(p.meta));
    }
    case "section.remove": {
      const p = exactKeys(payload, kind, ["v", "page", "section"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), section: sectionId(p, kind) }, meta(p.meta));
    }
    case "canvas.region.set": {
      const p = exactKeys(payload, kind, ["v", "page", "region"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), region: readRegionShape(p.region, kind + ": region") }, meta(p.meta));
    }
    case "canvas.region.remove": {
      const p = exactKeys(payload, kind, ["v", "page", "region"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), region: readCanvasId(p.region, kind + ": region") }, meta(p.meta));
    }
    case "canvas.region.state": {
      const p = exactKeys(payload, kind, ["v", "page", "region", "state"], ["want", "image", "result", "error", "progress", "by", "model", "via", "cost", "base", "meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      if (!isRegionState(p.state)) throw new ContractError(kind + ": state must be ink, converting, converted or failed");
      checkStateFields(p.state, p, kind);
      if (p.want !== undefined && !isConvertWant(p.want)) throw new ContractError(kind + ": want must be text, latex, lean, graph, image or auto");
      if (p.error !== undefined && (typeof p.error !== "string" || p.error.length > MAX_REGION_ERROR)) throw new ContractError(kind + ": error must be text of at most " + MAX_REGION_ERROR + " characters");
      if (p.by !== undefined && p.by !== "reader" && p.by !== "person" && p.by !== "agent") throw new ContractError(kind + ': by must be "reader", "person" or "agent"');
      if (p.model !== undefined && ((p.by !== "reader" && p.by !== "agent") || typeof p.model !== "string" || p.model === "" || p.model.length > MAX_READER_MODEL)) throw new ContractError(kind + ': model is the reader\'s or the agent\'s model, 1 to ' + MAX_READER_MODEL + ' characters, with by "reader" or "agent"');
      if (p.via !== undefined && (p.by !== "reader" || typeof p.via !== "string" || p.via === "" || p.via.length > MAX_READER_VIA)) throw new ContractError(kind + ': via is who served the reading, 1 to ' + MAX_READER_VIA + ' characters, with by "reader"');
      if (p.cost !== undefined && (p.by !== "reader" || typeof p.cost !== "number" || !Number.isFinite(p.cost) || p.cost < 0 || p.cost > MAX_READER_COST)) throw new ContractError(kind + ': cost is US dollars from 0 to ' + MAX_READER_COST + ', with by "reader"');
      const change = {
        kind,
        v: 1,
        page: page(p),
        region: readCanvasId(p.region, kind + ": region"),
        state: p.state,
        ...(p.want !== undefined ? { want: p.want as ConvertWant } : {}),
        ...(p.image !== undefined ? { image: readRegionImage(p.image, kind + ": image") } : {}),
        ...(p.result !== undefined ? { result: readRegionResult(p.result, kind + ": result") } : {}),
        ...(p.error !== undefined ? { error: p.error as string } : {}),
        ...(p.progress !== undefined ? { progress: p.progress as string } : {}),
        ...(p.by !== undefined ? { by: p.by as "reader" | "person" | "agent" } : {}),
        ...(p.model !== undefined ? { model: p.model as string } : {}),
        ...(p.via !== undefined ? { via: p.via as string } : {}),
        ...(p.cost !== undefined ? { cost: p.cost as number } : {}),
        ...(p.base !== undefined ? { base: p.state === "converted" ? readBase(p.base, kind) : refuseBase(kind) } : {}),
      } as const;
      return withMeta(change, meta(p.meta));
    }
    case "canvas.portal.set": {
      const p = exactKeys(payload, kind, ["v", "page", "portal"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), portal: readPortalShape(p.portal, kind + ": portal") }, meta(p.meta));
    }
    case "canvas.portal.remove": {
      const p = exactKeys(payload, kind, ["v", "page", "portal"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), portal: readCanvasId(p.portal, kind + ": portal") }, meta(p.meta));
    }
    case "canvas.view.set": {
      const p = exactKeys(payload, kind, ["v", "page", "view"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), view: readView(p.view, kind + ": view") }, meta(p.meta));
    }
    case "settings.set": {
      const p = exactKeys(payload, kind, ["v", "patch"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, patch: readSettingsPatch(p.patch, kind + ": patch") }, meta(p.meta));
    }
    case "canvas.neat.set": {
      const p = exactKeys(payload, kind, ["v", "page", "neat"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), neat: readNeatLayer(p.neat, kind + ": neat") }, meta(p.meta));
    }
    case "canvas.neat.remove": {
      const p = exactKeys(payload, kind, ["v", "page", "neat"], ["meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), neat: readCanvasId(p.neat, kind + ": neat") }, meta(p.meta));
    }
    case "agent.turn": {
      const p = exactKeys(payload, kind, ["v", "page", "turn", "state"], [...TURN_KEYS, "meta"]);
      if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
      return withMeta({ kind, v: 1, page: page(p), ...readTurnFields(p, kind) }, meta(p.meta));
    }
  }
}

/** The most devices a remove's upto names. */
export const MAX_UPTO = 64;

/** A remove's upto: device id to the highest seq seen of it on the page. */
function readUpto(value: unknown, kind: string): Record<string, number> {
  if (!isRecord(value)) throw new ContractError(kind + ": upto must be an object of device ids to seq numbers");
  const keys = Object.keys(value);
  if (keys.length > MAX_UPTO) throw new ContractError(kind + ": upto names at most " + MAX_UPTO + " devices");
  const out: Record<string, number> = {};
  for (const k of keys) {
    const n = value[k];
    if (!isShortId(k) || typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new ContractError(kind + ": upto must map device ids to whole numbers from 0");
    out[k] = n;
  }
  return out;
}

function sectionId(p: Record<string, unknown>, kind: string): string {
  if (!isSectionId(p.section)) throw new ContractError(kind + ": section must be an id of 1 to 128 of A-Z, a-z, 0-9, '.', '_' and '-'");
  return p.section;
}

function orderKey(v: unknown, kind: string): string {
  if (!isOrderKey(v)) throw new ContractError(kind + ": order must be 1 to 128 of 0-9, A-Z and a-z, not ending in 0");
  return v;
}

/** The change an entry holds, or null when its kind is not one Lära knows (kept, not read). */
export function changeOf(entry: Entry): Change | null {
  return isChangeKind(entry.kind) ? readChange(entry.kind, entry.payload) : null;
}

/**
 * What a change touches, as "stroke:<page>/<id>", "page:<page>", "note:<page>/<region>",
 * "reading:<page>/<id>", "section:<page>/<id>", "region:<page>/<id>", "portal:<page>/<id>",
 * "view:<page>", "hand" or "settings".
 */
export function targetsOf(change: Change): string[] {
  switch (change.kind) {
    case "stroke.add":
      return ["stroke:" + change.page + "/" + change.stroke.id];
    case "stroke.hide":
    case "stroke.show":
    case "stroke.purge":
      return change.ids.map((id) => "stroke:" + change.page + "/" + id);
    case "page.create":
    case "page.rename":
    case "page.remove":
    case "page.restore":
    case "page.purge":
      return ["page:" + change.page];
    case "project.purge":
      return ["project:" + change.project];
    case "purged":
      return [];
    case "note.text":
      return ["note:" + change.page + "/" + change.region.id];
    case "reading.add":
    case "reading.correct":
      return ["reading:" + change.page + "/" + change.reading];
    case "hand.save":
      return [HAND_TARGET];
    case "section.add":
    case "section.set":
    case "section.remove":
      return ["section:" + change.page + "/" + change.section];
    case "canvas.region.set":
      return ["region:" + change.page + "/" + change.region.id];
    case "canvas.region.remove":
    case "canvas.region.state":
      return ["region:" + change.page + "/" + change.region];
    case "canvas.portal.set":
      return ["portal:" + change.page + "/" + change.portal.id];
    case "canvas.portal.remove":
      return ["portal:" + change.page + "/" + change.portal];
    case "canvas.view.set":
      return ["view:" + change.page];
    case "settings.set":
      return [SETTINGS_TARGET];
    case "canvas.neat.set":
      return ["neat:" + change.page + "/" + change.neat.id];
    case "canvas.neat.remove":
      return ["neat:" + change.page + "/" + change.neat];
    case "agent.turn":
      return ["turn:" + change.page + "/" + change.turn];
  }
}
