/**
 * The canvas contract with lara-server, as plain data: the paths, the request bodies and readers
 * for every answer. The server builder holds the same contract (apps/lara-server/CONTRACT.md,
 * "The canvas"). Every reader refuses what does not match and gives a reason-free undefined or
 * a skipped item, so a damaged answer never reaches the screen. Model output stays plain strings
 * here; the page puts it in through textContent or kvot only.
 */

export const API_CANVAS = "/api/canvas";
export const API_CANVAS_REGION = "/api/canvas/region";
export const API_CANVAS_PORTAL = "/api/canvas/portal";
export const API_CANVAS_VIEW = "/api/canvas/view";
export const API_BLOB = "/api/blob/";
export const API_SEARCH = "/api/search";
export const API_SETTINGS = "/api/settings";

/** The PNG a conversion may carry, decoded. */
export const PNG_MAX_BYTES = 6 * 1024 * 1024;

export const RESULT_KINDS = ["text", "latex", "lean", "graph", "image"] as const;
export type ResultKind = (typeof RESULT_KINDS)[number];
export type Want = ResultKind | "auto";
export const REGION_STATES = ["ink", "converting", "converted", "failed"] as const;
/** How a converted region is shown, as lara-delat keeps it on the region for every device. */
export const REGION_SHOWS = ["result", "ink", "both", "hand"] as const;
export type RegionShow = (typeof REGION_SHOWS)[number];
export type RegionState = (typeof REGION_STATES)[number];

export interface CanvasRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Doubt {
  readonly text: string;
  readonly alternatives?: readonly string[];
}

export interface LeanResult {
  readonly statement: string;
  readonly checked: "yes" | "no" | "not-run";
  readonly by?: string;
  readonly errors?: readonly string[];
  /** With "yes" only: what Lean's truth attempt established (CONTRACT.md, "Lean"). */
  readonly truth?: { readonly verdict: "proved" | "refuted" | "unknown"; readonly tactic?: string };
}

export interface GraphResult {
  readonly nodes: readonly { readonly id: string; readonly label: string }[];
  readonly edges: readonly { readonly from: string; readonly to: string; readonly label?: string }[];
}

export interface RegionResult {
  readonly kind: ResultKind;
  readonly text?: string;
  readonly latex?: string;
  readonly lean?: LeanResult;
  readonly graph?: GraphResult;
  readonly note?: string;
  readonly doubts?: readonly Doubt[];
  /** "Check my steps", kept on the region: whether line `to` follows from line `from` of its LaTeX. */
  readonly steps?: readonly StepPair[];
}

export interface StepPair {
  readonly from: number;
  readonly to: number;
  readonly verdict: string;
}

export interface RegionImage {
  readonly blob: string;
  readonly width: number;
  readonly height: number;
}

export interface Region {
  readonly id: string;
  readonly page: string;
  readonly rect: CanvasRect;
  readonly lasso?: readonly (readonly [number, number])[];
  readonly title?: string;
  readonly state: RegionState;
  readonly strokeIds: readonly string[];
  readonly image?: RegionImage;
  readonly result?: RegionResult;
  readonly error?: string;
  /** While converting: one plain line of how it goes ("The reading service is busy. Trying again…"). */
  readonly progress?: string;
  /** How it is shown once converted, kept for every device (lara-delat REGION_SHOWS); absent: the result in place of the ink. */
  readonly show?: RegionShow;
  /** The model that read it, when the reader named one. */
  readonly model?: string;
  /** Who served the reading, and what it cost in US dollars, when it said. */
  readonly via?: string;
  readonly cost?: number;
  readonly created: number;
  readonly changed: number;
  /** The result was changed on two devices apart: every version kept (lara-delat board.ts). */
  readonly conflict?: { readonly versions: readonly ResultVersion[] };
  /** "Keep this ink": its original ink is kept past the kept time. */
  readonly keepInk?: boolean;
  /** When it was first converted (epoch milliseconds). */
  readonly converted?: number;
  /** Its original ink was removed for good after this many days; why "size": to keep within "Keep at most". */
  readonly inkRemoved?: { readonly days: number; readonly why?: "size" };
}

/** One version of a result in a conflict. */
export interface ResultVersion {
  readonly id: string;
  readonly result: RegionResult;
  readonly time: number;
}

export interface PortalEnd {
  readonly x: number;
  readonly y: number;
  readonly region?: string;
}

export interface Portal {
  readonly id: string;
  readonly page: string;
  readonly from: PortalEnd;
  readonly to: PortalEnd &{ readonly page: string };
  readonly label?: string;
  readonly by: "person" | "agent";
  readonly created: number;
}

export interface CanvasView {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface CanvasState {
  readonly page: string;
  readonly regions: readonly Region[];
  readonly portals: readonly Portal[];
  readonly view?: CanvasView;
}

export type InkKeep = "keep" | "drop-after-convert" | "never-store";
export type InkLevel = "least" | "default" | "full";
/** How long a converted section's original ink is kept (lara-delat INK_ORIGINAL); absent: 30 days. */
export type InkOriginal = "0d" | "1d" | "7d" | "30d" | "90d" | "1y" | "forever";
export const INK_ORIGINALS: readonly InkOriginal[] = ["0d", "1d", "7d", "30d", "90d", "1y", "forever"];
/** "Keep at most" (lara-delat INK_CAP_STOPS): megabytes, or "none" for no limit; absent: 200 MB. */
export type InkCap = 50 | 100 | 200 | 500 | 1000 | 2000 | 5000 | 10000 | "none";
export const INK_CAPS: readonly InkCap[] = [50, 100, 200, 500, 1000, 2000, 5000, 10000, "none"];
export const DEFAULT_INK_CAP: InkCap = 200;
export type ChromeCorner = "tl" | "tr" | "bl" | "br";

/** The paper new pages start on, for every device (lara-delat canvas.ts PaperDefault). */
export interface PaperDefault {
  readonly colour: "auto" | "white" | "cream" | "grey" | "dark" | "black";
  readonly style: "plain" | "dots" | "lines" | "grid";
}

export interface Settings {
  readonly ink: { readonly keep: InkKeep; readonly level: InkLevel; readonly original?: InkOriginal; readonly cap?: InkCap };
  readonly chrome: { readonly mode: "zen" | "standard"; readonly corner: ChromeCorner };
  /** Absent until chosen. */
  readonly paper?: PaperDefault;
  /** How the person writes, for every device (writing-settings.ts reads it); absent until chosen. */
  readonly writing?: Readonly<Record<string, unknown>>;
}

export const DEFAULT_SETTINGS: Settings = { ink: { keep: "keep", level: "default" }, chrome: { mode: "zen", corner: "tr" } };

export interface SearchHit {
  readonly page: string;
  readonly section?: string;
  readonly region?: string;
  readonly snippet: string;
  readonly score: number;
  readonly by: "words" | "meaning" | "both";
  /** The blob key of the region's picture, for a small thumbnail. */
  readonly picture?: string;
  /** The picture was not sent to be matched; the region was found by its text. */
  readonly pictureLeftOut?: true;
}

/** A course concept the search found; it opens on the course page. */
export interface ConceptHit {
  readonly id: string;
  readonly title: string;
  readonly gist: string;
  readonly by: "words" | "meaning" | "both";
}

/** Why the answer is word matches alone though search by meaning is on. */
export const FALLBACKS = ["not-ready", "building", "unreachable", "spent", "failed"] as const;
export type Fallback = (typeof FALLBACKS)[number];

/** A kept explainer the search found by its words; it opens at /paj.html#x/<id>. */
export interface ExplainerSearchHit {
  readonly id: string;
  readonly title: string;
  readonly snippet: string;
}

export interface SearchAnswer {
  readonly hits: readonly SearchHit[];
  readonly concepts: readonly ConceptHit[];
  /** Empty when the server lists none (an older server, or none kept). */
  readonly explainers: readonly ExplainerSearchHit[];
  readonly meaning: "on" | "off";
  readonly fallback: Fallback | null;
}

// ---- small readers -------------------------------------------------------------------------

type Rec = Readonly<Record<string, unknown>>;
const rec = (v: unknown): Rec | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max = 200_000): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (list as readonly unknown[]).includes(v) ? (v as T) : undefined;
const strings = (v: unknown, max = 50_000): string[] | undefined => {
  if (!Array.isArray(v) || v.length > max) return undefined;
  const out: string[] = [];
  for (const s of v) {
    const t = str(s, 2000);
    if (t === undefined) return undefined;
    out.push(t);
  }
  return out;
};

export function parseRect(v: unknown): CanvasRect | undefined {
  const o = rec(v);
  const x = num(o?.x);
  const y = num(o?.y);
  const w = num(o?.w);
  const h = num(o?.h);
  if (x === undefined || y === undefined || w === undefined || h === undefined || w < 0 || h < 0) return undefined;
  return { x, y, w, h };
}

function parseDoubts(v: unknown): Doubt[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Doubt[] = [];
  for (const d of v.slice(0, 200)) {
    const o = rec(d);
    const text = str(o?.text, 2000);
    if (text === undefined || text === "") continue;
    const alternatives = strings(o?.alternatives, 20);
    out.push(alternatives ? { text, alternatives } : { text });
  }
  return out;
}

function parseLean(v: unknown): LeanResult | undefined {
  const o = rec(v);
  const statement = str(o?.statement);
  const checked = oneOf(o?.checked, ["yes", "no", "not-run"] as const);
  if (statement === undefined || checked === undefined) return undefined;
  const by = str(o?.by, 200);
  const errors = strings(o?.errors, 200);
  const t = rec(o?.truth);
  const verdict = checked === "yes" ? oneOf(t?.verdict, ["proved", "refuted", "unknown"] as const) : undefined;
  const tactic = verdict !== undefined && verdict !== "unknown" ? str(t?.tactic, 40) : undefined;
  const truth = verdict === undefined ? undefined : { verdict, ...(tactic !== undefined ? { tactic } : {}) };
  return { statement, checked, ...(by !== undefined ? { by } : {}), ...(errors ? { errors } : {}), ...(truth ? { truth } : {}) };
}

function parseGraph(v: unknown): GraphResult | undefined {
  const o = rec(v);
  if (!o || !Array.isArray(o.nodes) || !Array.isArray(o.edges) || o.nodes.length > 2000 || o.edges.length > 10_000) return undefined;
  const nodes: { id: string; label: string }[] = [];
  for (const n of o.nodes) {
    const r = rec(n);
    const id = str(r?.id, 128);
    const label = str(r?.label, 2000);
    if (id === undefined || label === undefined) return undefined;
    nodes.push({ id, label });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges: { from: string; to: string; label?: string }[] = [];
  for (const e of o.edges) {
    const r = rec(e);
    const from = str(r?.from, 128);
    const to = str(r?.to, 128);
    if (from === undefined || to === undefined) return undefined;
    // An edge to a node the graph does not name is left out rather than drawn to nowhere.
    if (!ids.has(from) || !ids.has(to)) continue;
    const label = str(r?.label, 2000);
    edges.push(label !== undefined ? { from, to, label } : { from, to });
  }
  return { nodes, edges };
}

/** The kept pairs of a check; a pair that does not read is left out. */
export function parseSteps(v: unknown): StepPair[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: StepPair[] = [];
  for (const p of v.slice(0, 200)) {
    const o = rec(p);
    const from = num(o?.from);
    const to = num(o?.to);
    const verdict = str(o?.verdict, 32);
    if (from === undefined || to === undefined || verdict === undefined || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || !/^[a-z-]+$/.test(verdict)) continue;
    out.push({ from, to, verdict });
  }
  return out;
}

export function parseResult(v: unknown): RegionResult | undefined {
  const o = rec(v);
  const kind = oneOf(o?.kind, RESULT_KINDS);
  if (!o || kind === undefined) return undefined;
  const text = str(o.text);
  const latex = str(o.latex);
  const lean = o.lean === undefined ? undefined : parseLean(o.lean);
  const graph = o.graph === undefined ? undefined : parseGraph(o.graph);
  const note = str(o.note, 4000);
  const doubts = parseDoubts(o.doubts);
  const steps = parseSteps(o.steps);
  return {
    kind,
    ...(text !== undefined ? { text } : {}),
    ...(latex !== undefined ? { latex } : {}),
    ...(lean ? { lean } : {}),
    ...(graph ? { graph } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(doubts && doubts.length > 0 ? { doubts } : {}),
    ...(steps && steps.length > 0 ? { steps } : {}),
  };
}

function parseLasso(v: unknown): [number, number][] | undefined {
  if (!Array.isArray(v) || v.length < 3 || v.length > 5000) return undefined;
  const out: [number, number][] = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2) return undefined;
    const x = num(p[0]);
    const y = num(p[1]);
    if (x === undefined || y === undefined) return undefined;
    out.push([x, y]);
  }
  return out;
}

export function parseRegion(v: unknown): Region | undefined {
  const o = rec(v);
  const id = str(o?.id, 128);
  const page = str(o?.page, 64);
  const rect = parseRect(o?.rect);
  const state = oneOf(o?.state, REGION_STATES);
  const strokeIds = strings(o?.strokeIds);
  if (!o || id === undefined || id === "" || page === undefined || !rect || state === undefined || !strokeIds) return undefined;
  const lasso = o.lasso === undefined ? undefined : parseLasso(o.lasso);
  const title = str(o.title, 200);
  const io = rec(o.image);
  const blob = str(io?.blob, 256);
  const iw = num(io?.width);
  const ih = num(io?.height);
  const image = blob !== undefined && iw !== undefined && ih !== undefined ? { blob, width: iw, height: ih } : undefined;
  const result = o.result === undefined ? undefined : parseResult(o.result);
  const error = str(o.error, 2000);
  const progress = str(o.progress, 200);
  const show = oneOf(o.show, REGION_SHOWS);
  const model = str(o.model, 200);
  const via = str(o.via, 64);
  const cost = typeof o.cost === "number" && Number.isFinite(o.cost) && o.cost >= 0 ? o.cost : undefined;
  const conflict = parseConflict(o.conflict);
  const removed = rec(o.inkRemoved);
  const removedDays = num(removed?.days);
  const converted = num(o.converted);
  return {
    id,
    page,
    rect,
    ...(lasso ? { lasso } : {}),
    ...(title !== undefined ? { title } : {}),
    state,
    strokeIds,
    ...(image ? { image } : {}),
    ...(result ? { result } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(progress !== undefined && progress !== "" && state === "converting" ? { progress } : {}),
    ...(show !== undefined ? { show } : {}),
    ...(model !== undefined && model !== "" ? { model } : {}),
    ...(via !== undefined && via !== "" ? { via } : {}),
    ...(cost !== undefined ? { cost } : {}),
    created: num(o.created) ?? 0,
    changed: num(o.changed) ?? 0,
    ...(conflict ? { conflict } : {}),
    ...(o.keepInk === true ? { keepInk: true } : {}),
    ...(converted !== undefined ? { converted } : {}),
    ...(removedDays !== undefined ? { inkRemoved: { days: removedDays, ...(removed?.why === "size" ? { why: "size" as const } : {}) } } : {}),
  };
}

/** A conflict as the fold sends it; one with fewer than two versions that read is none. */
export function parseConflict(v: unknown): { versions: ResultVersion[] } | undefined {
  const list = rec(v)?.versions;
  if (!Array.isArray(list)) return undefined;
  const versions: ResultVersion[] = [];
  for (const x of list.slice(0, 16)) {
    const o = rec(x);
    const id = str(o?.id, 128);
    const result = o?.result === undefined ? undefined : parseResult(o.result);
    if (id === undefined || result === undefined) continue;
    versions.push({ id, result, time: num(o?.time) ?? 0 });
  }
  return versions.length > 1 ? { versions } : undefined;
}

function parseEnd(v: unknown): PortalEnd | undefined {
  const o = rec(v);
  const x = num(o?.x);
  const y = num(o?.y);
  if (x === undefined || y === undefined) return undefined;
  const region = str(o?.region, 128);
  return region !== undefined ? { x, y, region } : { x, y };
}

export function parsePortal(v: unknown): Portal | undefined {
  const o = rec(v);
  const id = str(o?.id, 128);
  const page = str(o?.page, 64);
  const from = parseEnd(o?.from);
  const to = parseEnd(o?.to);
  const toPage = str(rec(o?.to)?.page, 64);
  const by = oneOf(o?.by, ["person", "agent"] as const);
  if (!o || id === undefined || page === undefined || !from || !to || toPage === undefined || by === undefined) return undefined;
  const label = str(o.label, 200);
  return { id, page, from, to: { ...to, page: toPage }, ...(label !== undefined ? { label } : {}), by, created: num(o.created) ?? 0 };
}

export function parseView(v: unknown): CanvasView | undefined {
  const o = rec(v);
  const x = num(o?.x);
  const y = num(o?.y);
  const zoom = num(o?.zoom);
  if (x === undefined || y === undefined || zoom === undefined || zoom <= 0) return undefined;
  return { x, y, zoom };
}

/** Reads GET /api/canvas; an item that fails its reader is left out, the rest still show. */
export function parseCanvas(v: unknown, page: string): CanvasState | undefined {
  const o = rec(v);
  if (!o || !Array.isArray(o.regions) || !Array.isArray(o.portals)) return undefined;
  const regions = o.regions.map(parseRegion).filter((r): r is Region => r !== undefined);
  const portals = o.portals.map(parsePortal).filter((p): p is Portal => p !== undefined);
  const view = o.view === undefined ? undefined : parseView(o.view);
  return { page, regions, portals, ...(view ? { view } : {}) };
}

/** Reads the region in `{ region }`, the answer of every region write. */
export function parseRegionReply(v: unknown): Region | undefined {
  return parseRegion(rec(v)?.region);
}

export function parsePortalReply(v: unknown): Portal | undefined {
  return parsePortal(rec(v)?.portal);
}

export function parseSettings(v: unknown): Settings {
  const o = rec(v);
  const ink = rec(o?.ink);
  const chrome = rec(o?.chrome);
  const p = rec(o?.paper);
  const colour = oneOf(p?.colour, ["auto", "white", "cream", "grey", "dark", "black"] as const);
  const style = oneOf(p?.style, ["plain", "dots", "lines", "grid"] as const);
  const paper: PaperDefault | undefined = colour !== undefined && style !== undefined ? { colour, style } : undefined;
  const d = DEFAULT_SETTINGS;
  return {
    ink: {
      keep: oneOf(ink?.keep, ["keep", "drop-after-convert", "never-store"] as const) ?? d.ink.keep,
      level: oneOf(ink?.level, ["least", "default", "full"] as const) ?? d.ink.level,
      ...(oneOf(ink?.original, INK_ORIGINALS) !== undefined ? { original: oneOf(ink?.original, INK_ORIGINALS)! } : {}),
      ...((INK_CAPS as readonly unknown[]).includes(ink?.cap) ? { cap: ink!.cap as InkCap } : {}),
    },
    chrome: {
      mode: oneOf(chrome?.mode, ["zen", "standard"] as const) ?? d.chrome.mode,
      corner: oneOf(chrome?.corner, ["tl", "tr", "bl", "br"] as const) ?? d.chrome.corner,
    },
    ...(paper !== undefined ? { paper } : {}),
    ...(rec(o?.writing) !== undefined ? { writing: rec(o?.writing)! } : {}),
  };
}

export function parseSearch(v: unknown): SearchAnswer {
  const o = rec(v);
  const meaning = o?.meaning === "on" ? "on" : "off";
  const hits: SearchHit[] = [];
  for (const h of Array.isArray(o?.hits) ? (o.hits as unknown[]).slice(0, 200) : []) {
    const r = rec(h);
    const page = str(r?.page, 64);
    const snippet = str(r?.snippet, 2000);
    const score = num(r?.score);
    const by = oneOf(r?.by, ["words", "meaning", "both"] as const);
    if (page === undefined || snippet === undefined || score === undefined || by === undefined) continue;
    const section = str(r?.section, 128);
    const region = str(r?.region, 128);
    const picture = str(r?.picture, 128);
    hits.push({
      page,
      snippet,
      score,
      by,
      ...(section !== undefined ? { section } : {}),
      ...(region !== undefined ? { region } : {}),
      ...(picture !== undefined && /^[0-9a-f]{64}$/.test(picture) ? { picture } : {}),
      ...(r?.pictureLeftOut === true ? { pictureLeftOut: true as const } : {}),
    });
  }
  const concepts: ConceptHit[] = [];
  for (const c of Array.isArray(o?.concepts) ? (o.concepts as unknown[]).slice(0, 20) : []) {
    const r = rec(c);
    const id = str(r?.id, 200);
    const title = str(r?.title, 300);
    const by = oneOf(r?.by, ["words", "meaning", "both"] as const);
    if (id === undefined || title === undefined || by === undefined) continue;
    concepts.push({ id, title, gist: str(r?.gist, 600) ?? "", by });
  }
  const explainers: ExplainerSearchHit[] = [];
  for (const x of Array.isArray(o?.explainers) ? (o.explainers as unknown[]).slice(0, 20) : []) {
    const r = rec(x);
    const id = str(r?.id, 200);
    const title = str(r?.title, 300);
    if (id === undefined || title === undefined || id === "") continue;
    explainers.push({ id, title, snippet: str(r?.snippet, 2000) ?? "" });
  }
  const fallback = oneOf(o?.fallback, FALLBACKS) ?? null;
  return { hits, concepts, explainers, meaning, fallback };
}

// ---- requests ------------------------------------------------------------------------------

const q = (page: string): string => "?page=" + encodeURIComponent(page);

export const canvasPath = (page: string): string => API_CANVAS + q(page);
export const regionDeletePath = (id: string, page: string): string => API_CANVAS_REGION + "/" + encodeURIComponent(id) + q(page);
export const convertPath = (id: string): string => API_CANVAS_REGION + "/" + encodeURIComponent(id) + "/convert";
export const resultPath = (id: string): string => API_CANVAS_REGION + "/" + encodeURIComponent(id) + "/result";
export const portalDeletePath = (id: string, page: string): string => API_CANVAS_PORTAL + "/" + encodeURIComponent(id) + q(page);
export const blobPath = (key: string): string => API_BLOB + encodeURIComponent(key);
export const searchPath = (query: string, mode: "words" | "meaning" | "both"): string => API_SEARCH + "?q=" + encodeURIComponent(query) + "&mode=" + mode;

export interface RegionShape {
  readonly id: string;
  readonly rect: CanvasRect;
  readonly lasso?: readonly (readonly [number, number])[];
  readonly title?: string;
  readonly strokeIds: readonly string[];
  readonly show?: RegionShow;
  readonly keepInk?: boolean;
}

export const regionBody = (page: string, region: RegionShape): string => JSON.stringify({ page, region });

export const convertBody = (o: { readonly page: string; readonly want: Want; readonly png: string; readonly width: number; readonly height: number; readonly allCaps?: boolean }): string =>
  JSON.stringify({ page: o.page, want: o.want, png: o.png, width: o.width, height: o.height, ...(o.allCaps === true ? { allCaps: true } : {}) });

export const resultBody = (page: string, result: RegionResult): string => JSON.stringify({ page, result });

/** A portal write carries its shape only; the server adds the page and the time it was made. */
export const portalBody = (page: string, portal: Portal): string =>
  JSON.stringify({ page, portal: { id: portal.id, from: portal.from, to: portal.to, ...(portal.label !== undefined ? { label: portal.label } : {}), by: portal.by } });

export const viewBody = (page: string, view: CanvasView): string => JSON.stringify({ page, view });

export interface SettingsPatch {
  readonly ink?: Partial<Settings["ink"]>;
  readonly chrome?: Partial<Settings["chrome"]>;
  /** null forgets the paper for new pages. */
  readonly paper?: PaperDefault | null;
  /** How the person writes, whole; null forgets it. */
  readonly writing?: Readonly<Record<string, unknown>> | null;
}

/** The settings with a patch applied, as the server folds them (lara-delat applySettingsPatch). Pure. */
export function withSettingsPatch(s: Settings, patch: SettingsPatch): Settings {
  const paper = patch.paper === undefined ? s.paper : (patch.paper ?? undefined);
  const writing = patch.writing === undefined ? s.writing : (patch.writing ?? undefined);
  return { ink: { ...s.ink, ...patch.ink }, chrome: { ...s.chrome, ...patch.chrome }, ...(paper !== undefined ? { paper } : {}), ...(writing !== undefined ? { writing } : {}) };
}

export const settingsBody = (patch: SettingsPatch): string => JSON.stringify({ patch });

/** What the page can do with the server it found: the canvas, or strokes only (GET /api/canvas said 404). */
export type CanvasSupport = "canvas" | "strokes-only" | "unreachable";

export function supportFor(status: number | null): CanvasSupport {
  if (status === null) return "unreachable";
  if (status === 404) return "strokes-only";
  return status >= 200 && status < 300 ? "canvas" : "unreachable";
}

/** The plain sentence for a failed conversion request. */
export function convertFailure(status: number | null, error: string | undefined): string {
  if (status === null) return "Lära on your Mac is not answering. Your ink is safe; try again.";
  if (status === 503 && error === "no-reader") return "Reading handwriting is not set up on your Mac yet, so only Picture works.";
  if (status === 413) return "This section is too large to send. Make it smaller.";
  if (status === 404) return "Lära on your Mac cannot convert sections yet.";
  return "The section was not converted. Your ink is safe; try again.";
}

/** The error code in an error body `{ error, message }`. */
export const errorCode = (body: unknown): string | undefined => str(rec(body)?.error, 200);
