/**
 * The canvas: an endless page of strokes with regions on it (a marked part of the writing that
 * can be turned into text, LaTeX, Lean, a graph or a kept picture), portals that join two places,
 * and the view the page last showed. Plus the person's settings, which are the same on every
 * page. Each change is a change-log entry, so the canvas syncs like strokes and sections.
 *
 * This module checks the parts; kinds.ts reads the entries. The server uses the same readers for
 * what the page sends, so one rule holds in both places.
 */
import { ContractError, exactKeys, isRecord, isSha256Hex, type Json } from "./entry.ts";
import { firstRelation, latexRows } from "./latex-lines.ts";
import { isSectionId } from "./sections.ts";
import { applyModelsPatch, type ModelChoices, type ModelsPatch, readModelsPatch } from "./models.ts";

export const KIND_CANVAS_REGION_SET = "canvas.region.set";
export const KIND_CANVAS_REGION_REMOVE = "canvas.region.remove";
export const KIND_CANVAS_REGION_STATE = "canvas.region.state";
export const KIND_CANVAS_PORTAL_SET = "canvas.portal.set";
export const KIND_CANVAS_PORTAL_REMOVE = "canvas.portal.remove";
export const KIND_CANVAS_VIEW_SET = "canvas.view.set";
export const KIND_SETTINGS_SET = "settings.set";
/** What a settings.set touches: there is one set of settings, so every change aims here. */
export const SETTINGS_TARGET = "settings";

export const REGION_STATES = ["ink", "converting", "converted", "failed"] as const;
export type RegionState = (typeof REGION_STATES)[number];
export const RESULT_KINDS = ["text", "latex", "lean", "graph", "image"] as const;
export type ResultKind = (typeof RESULT_KINDS)[number];
/** What a conversion may ask for: a kind, or "auto" to let the reader choose among text, latex and graph. */
export const CONVERT_WANTS = ["text", "latex", "lean", "graph", "image", "auto"] as const;
export type ConvertWant = (typeof CONVERT_WANTS)[number];
export const LEAN_CHECKED = ["yes", "no", "not-run"] as const;
export type LeanChecked = (typeof LEAN_CHECKED)[number];
export const PORTAL_BY = ["person", "agent"] as const;
export type PortalBy = (typeof PORTAL_BY)[number];
/**
 * Retired: "Ink after converting" was a second setting for what "Keep my original ink for" says (INK_ORIGINAL). Old logs
 * and old devices still carry it, so it is still read and accepted, but nothing acts on it: every value keeps the ink
 * (inkKeepRead), the longer keeping, so no one's ink is dropped by the change. Dropping ink once converted is the time
 * choice "0d" ("Do not keep it"), with the same ask-first and the same day's wait as every choice that keeps less.
 */
export const INK_KEEP = ["keep", "drop-after-convert", "never-store"] as const;
export type InkKeep = (typeof INK_KEEP)[number];
/** What a kept "Ink after converting" means now: always "keep" (see INK_KEEP). */
export const inkKeepRead = (_kept: InkKeep | undefined): "keep" => "keep";
export const INK_LEVELS = ["least", "default", "full"] as const;
/**
 * How long the original ink of a converted section is kept once its result stands in its place: then it is removed for
 * good (a stroke.purge entry), unless the person keeps it ("Keep this ink" on the section). Absent: 30 days. "0d" is
 * "Do not keep it": removed once converted, at the Mac's next sweep (a choice that keeps less still waits a day first).
 */
export const INK_ORIGINAL = ["0d", "1d", "7d", "30d", "90d", "1y", "forever"] as const;
export type InkOriginal = (typeof INK_ORIGINAL)[number];
export const DEFAULT_INK_ORIGINAL: InkOriginal = "30d";
/** The days an original-ink choice keeps the ink, or null for forever ("1y" is 365 days). */
export const originalDays = (o: InkOriginal): number | null => (o === "forever" ? null : o.endsWith("y") ? 365 * Number(o.slice(0, -1)) : Number(o.slice(0, -1)));

/**
 * "Keep at most": the most kept original ink, in megabytes (1,000,000 bytes), or "none" for no limit. Over it, the
 * oldest kept ink nobody pinned goes first. The stops of the control, smallest first; any other number is refused.
 */
export const INK_CAP_STOPS = [50, 100, 200, 500, 1000, 2000, 5000, 10000] as const;
export type InkCap = (typeof INK_CAP_STOPS)[number] | "none";
/**
 * 200 MB by default. Measured from linje's fixture (a written letter, packages/linje/src/fixtures/stroke-v1.json): a
 * stroke kept at the default thinning is about 1.8 KB, about 2 KB as a line of the log; a full page of handwriting is
 * about 700 strokes, so about 1.4 MB. 200 MB keeps the original ink of about 140 full pages of writing.
 */
export const DEFAULT_INK_CAP: InkCap = 200;
/** About how many bytes a full page of handwriting's original ink takes (see DEFAULT_INK_CAP). */
export const BYTES_PER_WRITTEN_PAGE = 1_400_000;
export const isInkCap = (v: unknown): v is InkCap => v === "none" || (INK_CAP_STOPS as readonly unknown[]).includes(v);
/** The cap the settings hold, or the default. */
export const inkCapOf = (s: { readonly ink: { readonly cap?: InkCap } }): InkCap => s.ink.cap ?? DEFAULT_INK_CAP;
/** The cap in bytes, or null for no limit. */
export const capBytes = (cap: InkCap): number | null => (cap === "none" ? null : cap * 1_000_000);
/** The time choice the settings hold, or the default. */
export const inkOriginalOf = (s: { readonly ink: { readonly original?: InkOriginal } }): InkOriginal => s.ink.original ?? DEFAULT_INK_ORIGINAL;
const DAY_MS = 86_400_000;

/**
 * Whether a converted section's original ink is due to be removed for good at now: its result stands in place of the
 * ink (shown as the result, or in the person's hand), its last result (first or again) is at least the kept days old, the person did
 * not keep it, and it still has ink and none was removed. Pure: the clock is given.
 */
export function inkPurgeDue(region: HeldRegion, original: InkOriginal, now: number): boolean {
  const days = originalDays(original);
  if (days === null || !inkKept(region) || region.keepInk === true) return false;
  return now - Math.max(region.converted!, region.reconverted ?? 0) >= days * DAY_MS;
}

/** What inkKept and inkPurgeDue read of a section. */
export interface HeldRegion {
  readonly state: RegionState;
  readonly strokeIds: readonly string[];
  readonly result?: unknown;
  readonly show?: RegionShow | undefined;
  readonly keepInk?: boolean | undefined;
  readonly converted?: number | undefined;
  readonly reconverted?: number | undefined;
  readonly inkRemoved?: unknown;
}

/**
 * Whether a section's original ink is kept out of sight: it is converted, its result stands in place of the ink (shown
 * as the result, or in the person's hand), it still has ink, and none was removed. This ink is what "Keep my original
 * ink for" and "Keep at most" count, and what a page does not load until "Show my ink" asks for it. Pure.
 */
export function inkKept(region: HeldRegion): boolean {
  if (region.state !== "converted" || region.converted === undefined || region.inkRemoved !== undefined || region.strokeIds.length === 0) return false;
  return region.show !== "ink" && region.show !== "both";
}

/**
 * Whether a page leaves a section's ink out of its load: it is kept out of sight (inkKept) and not what the section
 * shows. A section kept as a picture is drawn from its own ink while it has it, so that ink is loaded.
 */
export function inkHeldBack(region: HeldRegion): boolean {
  const kind = typeof region.result === "object" && region.result !== null ? (region.result as { kind?: unknown }).kind : undefined;
  return inkKept(region) && kind !== "image";
}
export type InkLevel = (typeof INK_LEVELS)[number];
export const CHROME_MODES = ["zen", "standard"] as const;
export type ChromeMode = (typeof CHROME_MODES)[number];
export const CHROME_CORNERS = ["tl", "tr", "bl", "br"] as const;
export type ChromeCorner = (typeof CHROME_CORNERS)[number];

/** Canvas units are far from any real page; past this a number is a mistake, not a place. */
export const MAX_CANVAS_COORD = 1e9;
export const MIN_ZOOM = 0.001;
export const MAX_ZOOM = 1000;
export const MAX_LASSO_POINTS = 4096;
export const MAX_REGION_TITLE = 200;
export const MAX_REGION_STROKES = 10_000;
export const MAX_RESULT_TEXT = 20_000;
export const MAX_GRAPH_NODES = 200;
export const MAX_GRAPH_EDGES = 400;
export const MAX_LABEL = 200;
export const MAX_NOTE = 2000;
export const MAX_DOUBTS = 20;
export const MAX_ALTERNATIVES = 5;
export const MAX_DOUBT_TEXT = 500;
export const MAX_LEAN_ERRORS = 20;
export const MAX_LEAN_ERROR = 2000;
export const MAX_LEAN_BY = 200;
export const MAX_REGION_ERROR = 500;
/** "Check my steps" on a region: at most this many verdict pairs are kept on its result. */
export const MAX_STEPS = 200;
const VERDICT = /^[a-z][a-z-]{0,31}$/;
/** The longest side of a stored region picture, in pixels. */
export const MAX_IMAGE_SIDE = 16_384;

export interface CanvasRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type LassoPoint = readonly [number, number];

export interface RegionImage {
  /** The blob key: the sha256 of the PNG's bytes. */
  readonly blob: string;
  readonly width: number;
  readonly height: number;
}

/** Whether Lean decided the statement, after it read it: "proved" (a tactic of a fixed list proved it), "refuted" (one proved its negation), "unknown" (neither). */
export const LEAN_TRUTH = ["proved", "refuted", "unknown"] as const;
export type LeanTruthVerdict = (typeof LEAN_TRUTH)[number];

export interface LeanTruth {
  readonly verdict: LeanTruthVerdict;
  /** The tactic that closed it ("norm_num"), for "proved" and "refuted" only. */
  readonly tactic?: string;
}

export interface LeanResult {
  readonly statement: string;
  readonly checked: LeanChecked;
  readonly by?: string;
  readonly errors?: readonly string[];
  /** Only with checked "yes", from a service that tried: what Lean established about its truth, never more. */
  readonly truth?: LeanTruth;
}

export interface GraphResult {
  readonly nodes: readonly { readonly id: string; readonly label: string }[];
  readonly edges: readonly { readonly from: string; readonly to: string; readonly label?: string }[];
}

export interface Doubt {
  readonly text: string;
  readonly alternatives?: readonly string[];
}

/** One verdict of "check my steps": whether line `to` follows from line `from` (0-based lines of stepLines). */
export interface StepVerdict {
  readonly from: number;
  readonly to: number;
  readonly verdict: string;
}

export interface RegionResult {
  readonly kind: ResultKind;
  readonly text?: string;
  readonly latex?: string;
  readonly lean?: LeanResult;
  readonly graph?: GraphResult;
  readonly note?: string;
  readonly doubts?: readonly Doubt[];
  /** The last "check my steps" of this result's LaTeX, kept so it shows after a reload. */
  readonly steps?: readonly StepVerdict[];
}

/**
 * How a converted region is shown, the same on every device: its result in place of its ink
 * ("result", the default), its ink alone ("ink"), both ("both"), or text written back in the
 * person's hand ("hand").
 */
export const REGION_SHOWS = ["result", "ink", "both", "hand"] as const;
export type RegionShow = (typeof REGION_SHOWS)[number];
export const isRegionShow = (v: unknown): v is RegionShow => typeof v === "string" && (REGION_SHOWS as readonly string[]).includes(v);

/** A region's shape as the page sets it; its state is changed only by canvas.region.state. */
export interface RegionShape {
  readonly id: string;
  readonly rect: CanvasRect;
  readonly lasso?: readonly LassoPoint[];
  readonly title?: string;
  readonly strokeIds: readonly string[];
  /** How it is shown once converted; a set without it leaves the last choice as it was. */
  readonly show?: RegionShow;
  /** "Keep this ink": its original ink is never removed after the kept time; a set without it leaves the last choice. */
  readonly keepInk?: boolean;
}

export interface PortalFrom {
  readonly x: number;
  readonly y: number;
  readonly region?: string;
}

export interface PortalTo extends PortalFrom {
  readonly page: string;
}

export interface PortalShape {
  readonly id: string;
  readonly from: PortalFrom;
  readonly to: PortalTo;
  readonly label?: string;
  readonly by: PortalBy;
}

export interface CanvasView {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Settings {
  /** original: how long a converted section's original ink is kept (absent: 30 days); cap: the most kept (absent: 200 MB). */
  readonly ink: { readonly keep: InkKeep; readonly level: InkLevel; readonly original?: InkOriginal; readonly cap?: InkCap };
  readonly chrome: { readonly mode: ChromeMode; readonly corner: ChromeCorner };
  /** The person's model choices (models.ts); absent until one is made. */
  readonly models?: ModelChoices;
  /** The paper new pages start on, for every device; absent until chosen ("Use for new pages"). */
  readonly paper?: PaperDefault;
  /**
   * Settings › Speech as the Mac keeps them (tal's settings shape), so a device with the Mac off uses the same. Read
   * here only as a small JSON object; the Mac and the page check it with tal and Lära's provider rule before use.
   */
  readonly speech?: SpeechPart;
  /**
   * How the person writes, for every device: the pen (tip, width, pressure, steadiness) and "I
   * write in all caps". Read here only as a small JSON object; the page checks it (writing-settings.ts).
   */
  readonly writing?: WritingPart;
}

/** The writing part: a JSON object of at most MAX_WRITING_PART characters. */
export type WritingPart = { readonly [key: string]: Json };
export const MAX_WRITING_PART = 1024;

/** The speech part: a JSON object of at most MAX_SPEECH_PART characters. */
export type SpeechPart = { readonly [key: string]: Json };
export const MAX_SPEECH_PART = 4096;

/** The paper's colours and rulings, as the page names them (lara-sida paper.ts holds the same lists, tested equal). */
export const PAPER_COLOUR_IDS = ["auto", "white", "cream", "grey", "dark", "black"] as const;
export const PAPER_STYLES = ["plain", "dots", "lines", "grid"] as const;
export interface PaperDefault {
  readonly colour: (typeof PAPER_COLOUR_IDS)[number];
  readonly style: (typeof PAPER_STYLES)[number];
}

export interface SettingsPatch {
  readonly ink?: { readonly keep?: InkKeep; readonly level?: InkLevel; readonly original?: InkOriginal; readonly cap?: InkCap };
  readonly chrome?: { readonly mode?: ChromeMode; readonly corner?: ChromeCorner };
  readonly models?: ModelsPatch;
  /** The paper for new pages; null forgets it (each device's own, else the app's). */
  readonly paper?: PaperDefault | null;
  /** Settings › Speech, whole; null forgets it (the Mac's file, else the owner's default). */
  readonly speech?: SpeechPart | null;
  /** How the person writes, whole; null forgets it (each device's own, else the app's). */
  readonly writing?: WritingPart | null;
}

/** Less ink is kept by default than a drawing app keeps: this runs in a browser. */
export const DEFAULT_SETTINGS: Settings = { ink: { keep: "keep", level: "default" }, chrome: { mode: "zen", corner: "tr" } };

const PAGE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const isCoord = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_CANVAS_COORD;
const isShortId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 128;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

function text(v: unknown, where: string, max: number): string {
  if (typeof v !== "string" || v.length > max) throw new ContractError(where + " must be text of at most " + max + " characters");
  return v;
}

function optionalText(v: unknown, where: string, max: number): string | undefined {
  return v === undefined ? undefined : text(v, where, max);
}

/** A canvas id (region or portal): it is in URLs, so the same rule as a section id. */
export function readCanvasId(v: unknown, where: string): string {
  if (!isSectionId(v)) throw new ContractError(where + " must be an id of 1 to 128 of A-Z, a-z, 0-9, '.', '_' and '-'");
  return v;
}

export function readRect(v: unknown, where: string): CanvasRect {
  const r = exactKeys(v, where, ["x", "y", "w", "h"]);
  if (![r.x, r.y, r.w, r.h].every(isCoord) || (r.w as number) < 0 || (r.h as number) < 0) {
    throw new ContractError(where + " must have finite x, y, w, h within " + MAX_CANVAS_COORD + ", with w and h not below 0");
  }
  return { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number };
}

export function readLasso(v: unknown, where: string): LassoPoint[] {
  if (!Array.isArray(v) || v.length < 3 || v.length > MAX_LASSO_POINTS) throw new ContractError(where + " must be a list of 3 to " + MAX_LASSO_POINTS + " points");
  return v.map((p) => {
    if (!Array.isArray(p) || p.length !== 2 || !isCoord(p[0]) || !isCoord(p[1])) throw new ContractError(where + " must hold [x, y] points of finite numbers");
    return [p[0], p[1]] as const;
  });
}

export function readStrokeIds(v: unknown, where: string): string[] {
  if (!Array.isArray(v) || v.length > MAX_REGION_STROKES || !v.every(isShortId)) throw new ContractError(where + " must be at most " + MAX_REGION_STROKES + " ids of 1 to 128 characters");
  return [...(v as string[])];
}

/** A region's shape: { id, rect, lasso?, title?, strokeIds }. */
export function readRegionShape(v: unknown, where: string): RegionShape {
  const r = exactKeys(v, where, ["id", "rect", "strokeIds"], ["lasso", "title", "show", "keepInk"]);
  const title = optionalText(r.title, where + ".title", MAX_REGION_TITLE);
  if (r.show !== undefined && !isRegionShow(r.show)) throw new ContractError(where + ".show must be one of " + REGION_SHOWS.join(", "));
  if (r.keepInk !== undefined && typeof r.keepInk !== "boolean") throw new ContractError(where + ".keepInk must be true or false");
  return {
    id: readCanvasId(r.id, where + ".id"),
    rect: readRect(r.rect, where + ".rect"),
    ...(r.lasso !== undefined ? { lasso: readLasso(r.lasso, where + ".lasso") } : {}),
    ...(title !== undefined ? { title } : {}),
    strokeIds: readStrokeIds(r.strokeIds, where + ".strokeIds"),
    ...(r.show !== undefined ? { show: r.show as RegionShow } : {}),
    ...(r.keepInk !== undefined ? { keepInk: r.keepInk as boolean } : {}),
  };
}

export function readRegionImage(v: unknown, where: string): RegionImage {
  const r = exactKeys(v, where, ["blob", "width", "height"]);
  const side = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1 && n <= MAX_IMAGE_SIDE;
  if (!isSha256Hex(r.blob)) throw new ContractError(where + ".blob must be a sha256 of 64 lower-case hex digits");
  if (!side(r.width) || !side(r.height)) throw new ContractError(where + " width and height must be whole numbers from 1 to " + MAX_IMAGE_SIDE);
  return { blob: r.blob, width: r.width, height: r.height };
}

function readLean(v: unknown, where: string): LeanResult {
  const r = exactKeys(v, where, ["statement", "checked"], ["by", "errors", "truth"]);
  if (!oneOf(LEAN_CHECKED, r.checked)) throw new ContractError(where + '.checked must be "yes", "no" or "not-run"');
  const by = optionalText(r.by, where + ".by", MAX_LEAN_BY);
  let errors: string[] | undefined;
  if (r.errors !== undefined) {
    if (!Array.isArray(r.errors) || r.errors.length > MAX_LEAN_ERRORS) throw new ContractError(where + ".errors must be at most " + MAX_LEAN_ERRORS + " texts");
    errors = r.errors.map((e) => text(e, where + ".errors[]", MAX_LEAN_ERROR));
  }
  const truth = r.truth === undefined ? undefined : readTruth(r.truth, where + ".truth");
  if (truth !== undefined && r.checked !== "yes") throw new ContractError(where + '.truth goes only with checked "yes"');
  return { statement: text(r.statement, where + ".statement", MAX_RESULT_TEXT), checked: r.checked, ...(by !== undefined ? { by } : {}), ...(errors !== undefined ? { errors } : {}), ...(truth !== undefined ? { truth } : {}) };
}

/** The longest tactic name a truth may carry. */
export const MAX_LEAN_TACTIC = 40;

function readTruth(v: unknown, where: string): LeanTruth {
  const r = exactKeys(v, where, ["verdict"], ["tactic"]);
  if (!oneOf(LEAN_TRUTH, r.verdict)) throw new ContractError(where + '.verdict must be "proved", "refuted" or "unknown"');
  const tactic = optionalText(r.tactic, where + ".tactic", MAX_LEAN_TACTIC);
  if (tactic !== undefined && r.verdict === "unknown") throw new ContractError(where + ".tactic goes only with proved or refuted");
  return { verdict: r.verdict, ...(tactic !== undefined ? { tactic } : {}) };
}

function readGraph(v: unknown, where: string): GraphResult {
  const g = exactKeys(v, where, ["nodes", "edges"]);
  if (!Array.isArray(g.nodes) || g.nodes.length > MAX_GRAPH_NODES) throw new ContractError(where + ".nodes must be at most " + MAX_GRAPH_NODES + " nodes");
  if (!Array.isArray(g.edges) || g.edges.length > MAX_GRAPH_EDGES) throw new ContractError(where + ".edges must be at most " + MAX_GRAPH_EDGES + " edges");
  const ids = new Set<string>();
  const nodes = g.nodes.map((n) => {
    const r = exactKeys(n, where + ".nodes[]", ["id", "label"]);
    if (typeof r.id !== "string" || r.id.length < 1 || r.id.length > 64) throw new ContractError(where + ".nodes[].id must be 1 to 64 characters");
    if (ids.has(r.id)) throw new ContractError(where + ".nodes has the id " + JSON.stringify(r.id) + " twice");
    ids.add(r.id);
    return { id: r.id, label: text(r.label, where + ".nodes[].label", MAX_LABEL) };
  });
  const edges = g.edges.map((e) => {
    const r = exactKeys(e, where + ".edges[]", ["from", "to"], ["label"]);
    if (typeof r.from !== "string" || typeof r.to !== "string" || !ids.has(r.from) || !ids.has(r.to)) throw new ContractError(where + ".edges[] must join two of its nodes");
    const label = optionalText(r.label, where + ".edges[].label", MAX_LABEL);
    return { from: r.from, to: r.to, ...(label !== undefined ? { label } : {}) };
  });
  return { nodes, edges };
}

function readDoubts(v: unknown, where: string): Doubt[] {
  if (!Array.isArray(v) || v.length > MAX_DOUBTS) throw new ContractError(where + " must be at most " + MAX_DOUBTS + " doubts");
  return v.map((d) => {
    const r = exactKeys(d, where + "[]", ["text"], ["alternatives"]);
    let alternatives: string[] | undefined;
    if (r.alternatives !== undefined) {
      if (!Array.isArray(r.alternatives) || r.alternatives.length > MAX_ALTERNATIVES) throw new ContractError(where + "[].alternatives must be at most " + MAX_ALTERNATIVES + " texts");
      alternatives = r.alternatives.map((a) => text(a, where + "[].alternatives[]", MAX_DOUBT_TEXT));
    }
    return { text: text(r.text, where + "[].text", MAX_DOUBT_TEXT), ...(alternatives !== undefined ? { alternatives } : {}) };
  });
}

/**
 * A region's result. The field its kind names must be there (text for "text", latex for "latex",
 * lean for "lean", graph for "graph"; "image" needs none, its picture is the region's image).
 */
export function readRegionResult(v: unknown, where: string): RegionResult {
  const r = exactKeys(v, where, ["kind"], ["text", "latex", "lean", "graph", "note", "doubts", "steps"]);
  if (!oneOf(RESULT_KINDS, r.kind)) throw new ContractError(where + ".kind must be one of " + RESULT_KINDS.join(", "));
  const out: { -readonly [K in keyof RegionResult]: RegionResult[K] } = { kind: r.kind };
  if (r.text !== undefined) out.text = text(r.text, where + ".text", MAX_RESULT_TEXT);
  if (r.latex !== undefined) out.latex = text(r.latex, where + ".latex", MAX_RESULT_TEXT);
  if (r.lean !== undefined) out.lean = readLean(r.lean, where + ".lean");
  if (r.graph !== undefined) out.graph = readGraph(r.graph, where + ".graph");
  if (r.note !== undefined) out.note = text(r.note, where + ".note", MAX_NOTE);
  if (r.doubts !== undefined) out.doubts = readDoubts(r.doubts, where + ".doubts");
  if (r.steps !== undefined) out.steps = readSteps(r.steps, where + ".steps");
  if (out.kind !== "image" && out[out.kind] === undefined) throw new ContractError(where + ' of kind "' + out.kind + '" must have ' + out.kind);
  return out;
}

function readSteps(v: unknown, where: string): StepVerdict[] {
  if (!Array.isArray(v) || v.length > MAX_STEPS) throw new ContractError(where + " must be at most " + MAX_STEPS + " verdicts");
  return v.map((s) => {
    const r = exactKeys(s, where + "[]", ["from", "to", "verdict"]);
    const line = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= MAX_STEPS;
    if (!line(r.from) || !line(r.to)) throw new ContractError(where + "[] from and to must be whole numbers from 0 to " + MAX_STEPS);
    if (typeof r.verdict !== "string" || !VERDICT.test(r.verdict)) throw new ContractError(where + "[].verdict must be 1 to 32 of a-z and -");
    return { from: r.from, to: r.to, verdict: r.verdict };
  });
}

/**
 * The lines of a region's LaTeX for "check my steps", the same on the page and the server: the
 * written lines of latex-lines.ts (a LaTeX break or a plain newline between lines; an aligned or
 * similar environment opened), with the & marks dropped. A line that starts with a relation
 * ("&= b") is a step of the line above, so the left side of the last line that had one is written
 * before it ("a = b"); the math service checks whole lines. Pure.
 */
export function stepLines(latex: string): string[] {
  const out: string[] = [];
  let left: string | null = null;
  for (const raw of latexRows(latex)) {
    const row = raw.replace(/(^|[^\\])&/g, "$1").replace(/\s+/g, " ").trim();
    if (row === "") continue;
    const at = firstRelation(row);
    if (at === 0) {
      out.push(left !== null ? left + " " + row : row);
      continue;
    }
    left = at > 0 ? row.slice(0, at).trim() : null;
    out.push(row);
  }
  return out;
}

function readEnd(v: unknown, where: string, withPage: boolean): PortalTo | PortalFrom {
  const r = exactKeys(v, where, withPage ? ["page", "x", "y"] : ["x", "y"], ["region"]);
  if (!isCoord(r.x) || !isCoord(r.y)) throw new ContractError(where + " must have finite x and y within " + MAX_CANVAS_COORD);
  const region = r.region === undefined ? undefined : readCanvasId(r.region, where + ".region");
  const base = { x: r.x, y: r.y, ...(region !== undefined ? { region } : {}) };
  if (!withPage) return base;
  if (typeof r.page !== "string" || !PAGE.test(r.page)) throw new ContractError(where + ".page must be a page id");
  return { page: r.page, ...base };
}

/** A portal's shape: { id, from: { x, y, region? }, to: { page, x, y, region? }, label?, by }. */
export function readPortalShape(v: unknown, where: string): PortalShape {
  const r = exactKeys(v, where, ["id", "from", "to", "by"], ["label"]);
  if (!oneOf(PORTAL_BY, r.by)) throw new ContractError(where + '.by must be "person" or "agent"');
  const label = optionalText(r.label, where + ".label", MAX_LABEL);
  return {
    id: readCanvasId(r.id, where + ".id"),
    from: readEnd(r.from, where + ".from", false),
    to: readEnd(r.to, where + ".to", true) as PortalTo,
    ...(label !== undefined ? { label } : {}),
    by: r.by,
  };
}

export function readView(v: unknown, where: string): CanvasView {
  const r = exactKeys(v, where, ["x", "y", "zoom"]);
  if (!isCoord(r.x) || !isCoord(r.y)) throw new ContractError(where + " must have finite x and y within " + MAX_CANVAS_COORD);
  if (typeof r.zoom !== "number" || !(r.zoom >= MIN_ZOOM && r.zoom <= MAX_ZOOM)) throw new ContractError(where + ".zoom must be from " + MIN_ZOOM + " to " + MAX_ZOOM);
  return { x: r.x, y: r.y, zoom: r.zoom };
}

/** A settings patch: each part given replaces that one setting; at least one setting. */
export function readSettingsPatch(v: unknown, where: string): SettingsPatch {
  const r = exactKeys(v, where, [], ["ink", "chrome", "models", "paper", "speech", "writing"]);
  const out: { ink?: { keep?: InkKeep; level?: InkLevel; original?: InkOriginal; cap?: InkCap }; chrome?: { mode?: ChromeMode; corner?: ChromeCorner }; models?: ModelsPatch; paper?: PaperDefault | null; speech?: SpeechPart | null; writing?: WritingPart | null } = {};
  let any = false;
  if (r.writing !== undefined) {
    if (r.writing !== null && (!isRecord(r.writing) || JSON.stringify(r.writing).length > MAX_WRITING_PART)) throw new ContractError(where + ".writing must be an object of at most " + MAX_WRITING_PART + " characters as JSON");
    out.writing = r.writing as WritingPart | null;
    any = true;
  }
  if (r.speech !== undefined) {
    if (r.speech !== null && (!isRecord(r.speech) || JSON.stringify(r.speech).length > MAX_SPEECH_PART)) throw new ContractError(where + ".speech must be an object of at most " + MAX_SPEECH_PART + " characters as JSON");
    out.speech = r.speech as SpeechPart | null;
    any = true;
  }
  if (r.paper !== undefined) {
    if (r.paper === null) out.paper = null;
    else {
      const p = exactKeys(r.paper, where + ".paper", ["colour", "style"], []);
      if (!oneOf(PAPER_COLOUR_IDS, p.colour)) throw new ContractError(where + ".paper.colour must be one of " + PAPER_COLOUR_IDS.join(", "));
      if (!oneOf(PAPER_STYLES, p.style)) throw new ContractError(where + ".paper.style must be one of " + PAPER_STYLES.join(", "));
      out.paper = { colour: p.colour, style: p.style };
    }
    any = true;
  }
  if (r.models !== undefined) {
    out.models = readModelsPatch(r.models, where + ".models");
    any = true;
  }
  if (r.ink !== undefined) {
    const i = exactKeys(r.ink, where + ".ink", [], ["keep", "level", "original", "cap"]);
    out.ink = {};
    if (i.keep !== undefined) {
      if (!oneOf(INK_KEEP, i.keep)) throw new ContractError(where + ".ink.keep must be one of " + INK_KEEP.join(", "));
      out.ink.keep = i.keep;
      any = true;
    }
    if (i.level !== undefined) {
      if (!oneOf(INK_LEVELS, i.level)) throw new ContractError(where + ".ink.level must be one of " + INK_LEVELS.join(", "));
      out.ink.level = i.level;
      any = true;
    }
    if (i.original !== undefined) {
      if (!oneOf(INK_ORIGINAL, i.original)) throw new ContractError(where + ".ink.original must be one of " + INK_ORIGINAL.join(", "));
      out.ink.original = i.original;
      any = true;
    }
    if (i.cap !== undefined) {
      if (!isInkCap(i.cap)) throw new ContractError(where + ".ink.cap must be one of " + INK_CAP_STOPS.join(", ") + ' (megabytes) or "none"');
      out.ink.cap = i.cap;
      any = true;
    }
  }
  if (r.chrome !== undefined) {
    const c = exactKeys(r.chrome, where + ".chrome", [], ["mode", "corner"]);
    out.chrome = {};
    if (c.mode !== undefined) {
      if (!oneOf(CHROME_MODES, c.mode)) throw new ContractError(where + ".chrome.mode must be one of " + CHROME_MODES.join(", "));
      out.chrome.mode = c.mode;
      any = true;
    }
    if (c.corner !== undefined) {
      if (!oneOf(CHROME_CORNERS, c.corner)) throw new ContractError(where + ".chrome.corner must be one of " + CHROME_CORNERS.join(", "));
      out.chrome.corner = c.corner;
      any = true;
    }
  }
  if (!any) throw new ContractError(where + " changes nothing; give ink.keep, ink.level, ink.original, ink.cap, chrome.mode, chrome.corner, models, paper, speech or writing");
  return out;
}

/** The settings with a patch applied. Pure. */
export function applySettingsPatch(settings: Settings, patch: SettingsPatch): Settings {
  const models = patch.models !== undefined ? applyModelsPatch(settings.models ?? {}, patch.models) : settings.models;
  const paper = patch.paper === undefined ? settings.paper : (patch.paper ?? undefined);
  const speech = patch.speech === undefined ? settings.speech : (patch.speech ?? undefined);
  const writing = patch.writing === undefined ? settings.writing : (patch.writing ?? undefined);
  return { ink: { ...settings.ink, ...patch.ink }, chrome: { ...settings.chrome, ...patch.chrome }, ...(models !== undefined ? { models } : {}), ...(paper !== undefined ? { paper } : {}), ...(speech !== undefined ? { speech } : {}), ...(writing !== undefined ? { writing } : {}) };
}

export function isRegionState(v: unknown): v is RegionState {
  return oneOf(REGION_STATES, v);
}

export function isConvertWant(v: unknown): v is ConvertWant {
  return oneOf(CONVERT_WANTS, v);
}

/** The state entry's rule: what each state carries. Throws ContractError when it does not hold. */
/** The longest progress line a converting state may carry ("The reading service is busy. Trying again…"). */
export const MAX_REGION_PROGRESS = 200;

export function checkStateFields(state: RegionState, fields: { image?: unknown; result?: unknown; error?: unknown; progress?: unknown }, where: string): void {
  if (fields.progress !== undefined && state !== "converting") throw new ContractError(where + ": only converting carries a progress line");
  if (fields.progress !== undefined && (typeof fields.progress !== "string" || fields.progress === "" || fields.progress.length > MAX_REGION_PROGRESS)) throw new ContractError(where + ": progress must be text of 1 to " + MAX_REGION_PROGRESS + " characters");
  if (state === "converting" && fields.image === undefined) throw new ContractError(where + ": converting carries the image being converted");
  if (state === "converted" && fields.result === undefined) throw new ContractError(where + ": converted carries the result");
  if (state === "failed" && fields.error === undefined) throw new ContractError(where + ": failed carries the error");
  if (state !== "failed" && fields.error !== undefined) throw new ContractError(where + ": only failed carries an error");
  if (state !== "converted" && fields.result !== undefined) throw new ContractError(where + ": only converted carries a result");
  if (state === "ink" && fields.image !== undefined) throw new ContractError(where + ": ink carries no image");
}

