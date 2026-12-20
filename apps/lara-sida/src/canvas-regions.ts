/**
 * Sections on the canvas as plain data: which strokes a drawn outline takes, the picture that goes
 * to the reader, how a result shows beside or in place of the ink, the doubts a person can fix,
 * the words for each state, and the ends of a portal. The page draws what these decide.
 */
import type { Stroke } from "linje";
import { membersOf, newSection, type Region as YtaRegion, type Section } from "lara-yta";
import type { CanvasRect, Portal, PortalEnd, Region, RegionResult, ResultKind, Want } from "./canvas-api.ts";
import { PNG_MAX_BYTES } from "./canvas-api.ts";
import type { SectionShape } from "./canvas-input.ts";

/** The outline in lara-yta's terms, for its membership rule and its rasteriser. */
export function ytaRegion(shape: { readonly rect: CanvasRect; readonly lasso?: readonly (readonly [number, number])[] }): YtaRegion {
  if (shape.lasso && shape.lasso.length >= 3) return { kind: "lasso", points: shape.lasso.map(([x, y]) => ({ x, y })) };
  const r = shape.rect;
  return { kind: "rect", rect: { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h } };
}

/** The strokes a section takes: those with at least half their samples inside (lara-yta's rule). */
export function strokesInShape(shape: SectionShape, strokes: Iterable<Stroke>): string[] {
  return membersOf(ytaRegion(shape), strokes);
}

/** The region as a lara-yta section, which is what its rasterise draws. */
export function sectionOf(region: Pick<Region, "id" | "rect" | "lasso" | "strokeIds">): Section {
  return newSection(region.id, ytaRegion(region), region.strokeIds);
}

// ---- the picture -----------------------------------------------------------------------------

/** On the PNG the pen's line is about this many pixels wide: thick enough for a model to read. */
export const RASTER_PEN_PX = 4;

/**
 * Pixels per canvas unit for the picture. Strokes are drawn at a width in canvas units that
 * depends on the zoom they were written at, so the scale follows the strokes' own widths: small
 * writing done zoomed in is drawn larger, big writing done zoomed out smaller. Kept between 0.5
 * and 8; the rasteriser's own caps (2048 a side, 4 million pixels) still apply.
 */
export function rasterScale(strokes: readonly Stroke[]): number {
  const widths = strokes.map((s) => s.meta.baseWidth).filter((w) => w > 0).sort((a, b) => a - b);
  const median = widths[Math.floor(widths.length / 2)];
  if (median === undefined) return 2;
  return Math.min(8, Math.max(0.5, RASTER_PEN_PX / median));
}

/** The pixel caps tried in turn: a picture whose PNG is over the contract's 6 MiB is drawn again smaller. */
export const RASTER_TRIES: readonly number[] = [4_000_000, 2_000_000, 1_000_000, 500_000];

export const pngFits = (bytes: number): boolean => bytes <= PNG_MAX_BYTES;

/** Base64 of bytes, in pieces so a large picture does not overflow the argument list. */
export function bytesToBase64(bytes: Uint8Array, encode: (binary: string) => string = btoa): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return encode(binary);
}

// ---- showing a region -------------------------------------------------------------------------

/**
 * The person's choice for a converted region: only their ink, only the result in its place, both
 * side by side, or (for text) the text written back in their own hand in its place.
 */
export const SHOW_MODES = ["ink", "result", "both", "hand"] as const;
export type ShowMode = (typeof SHOW_MODES)[number];
export const SHOW_NAMES: Readonly<Record<ShowMode, string>> = { ink: "My ink", result: "Result", both: "Both", hand: "In my hand" };

/** The choices a region's menu offers: text adds "In my hand", and a typed block, having no ink, offers no ink. */
export function showChoices(region: Pick<Region, "strokeIds" | "result">): ShowMode[] {
  const text = region.result?.kind === "text";
  if (region.strokeIds.length === 0) return text ? ["result", "hand"] : ["result"];
  return text ? ["ink", "result", "hand", "both"] : ["ink", "result", "both"];
}

/** A choice's name: for text the result is "Typed", beside "My ink" and "In my hand". */
export function showName(mode: ShowMode, kind: ResultKind | undefined): string {
  return mode === "result" && kind === "text" ? "Typed" : SHOW_NAMES[mode];
}
export const SHOW_KEY = "lara-canvas-show";

/**
 * What shows when the person has not chosen: the result in place of the ink, fitted to the
 * section, the ink hidden but kept ("Show my ink" brings it back). The same with no ink left.
 */
export function defaultShow(_inkPresent?: boolean): ShowMode {
  return "result";
}

/**
 * How a region is shown: its own kept choice (the same on every device), else this device's older
 * choice, else the default. A choice a region cannot take (ink, with no ink) is the result.
 */
export function shownAs(region: Pick<Region, "show" | "strokeIds" | "result">, local: ShowMode | undefined): ShowMode {
  const m = region.show ?? local ?? defaultShow();
  return showChoices(region).includes(m) ? m : "result";
}

export function parseShowModes(text: string | null): Record<string, ShowMode> {
  if (text === null) return {};
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const out: Record<string, ShowMode> = {};
    for (const [k, m] of Object.entries(v)) if ((SHOW_MODES as readonly unknown[]).includes(m)) out[k] = m as ShowMode;
    return out;
  } catch {
    return {};
  }
}

/** Where the result goes, if anywhere: over the ink in its place, or with it, just under it. */
export function resultPlace(region: Region, mode: ShowMode): "over" | "beside" | null {
  if (region.state !== "converted" || !region.result) return null;
  if (mode === "ink") return null;
  return mode === "both" ? "beside" : "over";
}

/** What a section's dot opens: a converted section's card, else the convert sheet. */
export function dotOpens(region: Pick<Region, "state" | "result">): "card" | "sheet" {
  return region.state === "converted" && region.result ? "card" : "sheet";
}

/** The one card or sheet open after a dot is pressed: the pressed one, or none when it was the open one. */
export function afterDot(open: string | null, pressed: string): string | null {
  return open === pressed ? null : pressed;
}

/**
 * How a section's dashed outline is drawn: very faint at rest, like a pencil line on paper; plain
 * while its dot is hovered or focused or its card or sheet is open; in the accent while converting.
 */
export function outlineLook(state: Region["state"], hot: boolean): { readonly alpha: number; readonly accent: boolean } {
  if (state === "converting") return { alpha: 0.9, accent: true };
  return { alpha: hot ? 0.6 : 0.16, accent: false };
}

/** Whether the region's own strokes are hidden, as when its result stands in their place. */
export function inkHidden(region: Region, mode: ShowMode): boolean {
  return resultPlace(region, mode) === "over";
}

export const KIND_NAMES: Readonly<Record<ResultKind, string>> = { text: "text", latex: "LaTeX", lean: "Lean", graph: "a graph", image: "an image" };

export interface ConvertChoice {
  readonly want: Want;
  readonly label: string;
  /** One line under the kind in the convert sheet: what it gives. */
  readonly note: string;
  /** The sheet's one button when this kind is chosen. */
  readonly action: string;
}

/** The convert sheet's kinds, in the order the developer named them. */
export const CONVERT_CHOICES: readonly ConvertChoice[] = [
  { want: "text", label: "Text", note: "Plain words you can search and edit", action: "Convert to text" },
  { want: "latex", label: "LaTeX", note: "Typeset lines; then check each step", action: "Convert to LaTeX" },
  { want: "lean", label: "Lean", note: "A statement Lean can check", action: "Convert to Lean" },
  { want: "graph", label: "Graph", note: "Boxes and arrows from a sketched diagram", action: "Convert to a graph" },
  { want: "image", label: "Picture", note: "A tidy image; no model reads it", action: "Keep as a picture" },
  { want: "auto", label: "Let Lära choose", note: "Text, LaTeX or a graph, as the writing looks", action: "Convert" },
];

/** What the reader is, as far as the server said (GET /api/config); null when it did not say. */
export type ReaderSaid = { readonly ready: true; readonly name: string } | { readonly ready: false; readonly why: string } | null;

/**
 * The line under the convert button: what leaves this device and where it goes. A picture is
 * kept by the server and read by no model; any other kind sends a picture of the section only.
 */
export function goesLine(want: Want, reader: ReaderSaid): string {
  if (want === "image") return "A picture of this section is kept on your Mac. No model reads it.";
  if (reader === null) return "A picture of this section, and nothing else on the page, goes to the reader set up on your Mac. Your ink stays.";
  // The exact reason names settings; it waits in Settings, under "For setting up".
  if (!reader.ready) return "Reading handwriting is not set up on your Mac yet. Picture still works.";
  return "A picture of this section, and nothing else on the page, goes to " + reader.name + ". Your ink stays.";
}

export function regionName(region: Pick<Region, "title">, n: number): string {
  const t = region.title?.trim();
  return t ? t : "Section " + n;
}

/** The one sentence a state change says, for the status line and the handle's name. */
export function stateWords(region: Region): string {
  switch (region.state) {
    case "ink":
      return "Not converted";
    case "converting":
      return region.progress ? region.progress.replace(/\.$/u, "") : "Converting";
    case "converted":
      return region.result ? "Converted to " + KIND_NAMES[region.result.kind] : "Converted";
    case "failed": {
      // A whole sentence (the reader's words: busy, no key, the cap) is said as it is.
      const e = region.error?.slice(0, 300) ?? "";
      return e === "" ? "Could not convert" : /^[A-Z]/u.test(e) ? e.replace(/\.$/u, "") : "Could not convert: " + e;
    }
  }
}

/**
 * The one quiet line under a section that is not settled, with no card to open: a busy service
 * being tried again, or a failed conversion with "Try again" as its one action (none when trying
 * again cannot help today: the cap, or no key). Null for a section at rest.
 */
export function regionStatus(region: Pick<Region, "state" | "error" | "progress">): { readonly text: string; readonly retry: boolean; readonly route?: string } | null {
  if (region.state === "converting") return region.progress ? { text: region.progress, retry: false } : null;
  if (region.state !== "failed") return null;
  // Who served it (a provider and what it said) waits behind "Where it goes"; the line says only what it means.
  const { head, route } = providerApart(stateWords(region as Region) + ".");
  const cannot = /daily cap|no working key/u.test(region.error ?? "");
  return { text: head, retry: !cannot, ...(route !== null ? { route } : {}) };
}

/**
 * A reader's sentence with its provider part taken out: "The reading service is busy right now (provider: Wafer is
 * rate-limited). Your ink is safe." is "The reading service is busy right now. Your ink is safe." with "Wafer is
 * rate-limited." kept apart. A sentence with none is kept whole.
 */
export function providerApart(text: string): { readonly head: string; readonly route: string | null } {
  const m = /\s*\((?:provider|via|from)\s*:\s*([^)]*)\)/iu.exec(text);
  if (m === null) return { head: text, route: null };
  const said = m[1]!.trim().replace(/\.$/u, "");
  return { head: (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/\s+([.,;])/gu, "$1"), route: said === "" ? null : said.charAt(0).toUpperCase() + said.slice(1) + "." };
}

// ---- doubts ---------------------------------------------------------------------------------

export interface DoubtSegment {
  readonly text: string;
  /** The index of the doubt this piece is, if it is one. */
  readonly doubt?: number;
}

/** The field of a result that doubts point into, and that a person corrects. */
export function editableText(result: RegionResult): string | undefined {
  if (result.kind === "text") return result.text;
  if (result.kind === "latex") return result.latex;
  if (result.kind === "lean") return result.lean?.statement;
  return undefined;
}

/** The [start, end) of each formula in a text, its signs included: $$…$$, $…$, \(…\) and \[…\]. */
export function formulaSpans(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(/\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/gu)) out.push([m.index, m.index + m[0].length]);
  return out;
}

/**
 * The text cut at each doubt's first place, in order; a doubt whose words are not in the text,
 * or overlap an earlier one, is left out of the underlining (the page lists it below instead).
 */
export function doubtSegments(text: string, doubts: readonly { readonly text: string }[]): { segments: DoubtSegment[]; unplaced: number[] } {
  const spans: { start: number; end: number; doubt: number }[] = [];
  const unplaced: number[] = [];
  const formulas = formulaSpans(text);
  doubts.forEach((d, i) => {
    let from = 0;
    for (;;) {
      const found = d.text === "" ? -1 : text.indexOf(d.text, from);
      if (found < 0) {
        unplaced.push(i);
        return;
      }
      // A doubt never cuts a formula in two: it takes in the whole of any formula it touches, so each is drawn whole.
      let at = found;
      let end = found + d.text.length;
      for (const [a, b] of formulas) {
        if (at < b && a < end) {
          at = Math.min(at, a);
          end = Math.max(end, b);
        }
      }
      if (!spans.some((s) => at < s.end && s.start < end)) {
        spans.push({ start: at, end, doubt: i });
        return;
      }
      from = found + 1;
    }
  });
  spans.sort((a, b) => a.start - b.start);
  const segments: DoubtSegment[] = [];
  let at = 0;
  for (const s of spans) {
    if (s.start > at) segments.push({ text: text.slice(at, s.start) });
    segments.push({ text: text.slice(s.start, s.end), doubt: s.doubt });
    at = s.end;
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return { segments, unplaced };
}

/** The result with one doubt settled: its words replaced at their first place, and the doubt gone. */
export function fixDoubt(result: RegionResult, index: number, replacement: string): RegionResult {
  const doubt = result.doubts?.[index];
  if (!doubt) return result;
  const doubts = (result.doubts ?? []).filter((_, i) => i !== index);
  const swap = (s: string): string => {
    const at = s.indexOf(doubt.text);
    return at < 0 ? s : s.slice(0, at) + replacement + s.slice(at + doubt.text.length);
  };
  return withText({ ...result, doubts }, (s) => swap(s));
}

/** The result with its editable field set to new words, as a person typed them; the doubts are settled by it. */
export function editResult(result: RegionResult, text: string): RegionResult {
  return withText({ ...result, doubts: [] }, () => text);
}

function withText(result: RegionResult, f: (s: string) => string): RegionResult {
  const { doubts, ...rest } = result;
  const base: RegionResult = doubts && doubts.length > 0 ? { ...rest, doubts } : rest;
  if (result.kind === "text" && result.text !== undefined) return { ...base, text: f(result.text) };
  if (result.kind === "latex" && result.latex !== undefined) return { ...base, latex: f(result.latex) };
  // A Lean statement changed by hand has not been checked.
  if (result.kind === "lean" && result.lean) return { ...base, lean: { statement: f(result.lean.statement), checked: "not-run" } };
  return base;
}

/** Lean read the statement and no truth attempt was made (an older check, or the service did not try). */
export const LEAN_READ_ONLY = "Lean can read this statement. It has not checked whether it is true.";
/** Lean read the statement and its tactics could not decide it either way. */
export const LEAN_UNDECIDED = "Lean can read this statement. It could not decide whether it is true.";

/**
 * The words that say how a Lean statement stands, and never more. "yes" means Lean reads the
 * statement; reading is not truth, so a learner who sees it is never told "accepts". Only a truth
 * attempt that Lean finished says more: "proved" (a tactic of a fixed short list proved it),
 * "refuted" (one proved its negation), "unknown" (neither). "no" counts Lean's errors (the card lists
 * them under More); "not-run" gives the server's reason from its note ("Lean did not check this: …").
 */
export function leanWords(lean: NonNullable<RegionResult["lean"]>, note?: string): string {
  if (lean.checked === "yes") {
    const v = lean.truth?.verdict;
    return v === "proved" ? "Lean proved this." : v === "refuted" ? "Lean shows this is false." : v === "unknown" ? LEAN_UNDECIDED : LEAN_READ_ONLY;
  }
  const n = lean.errors?.length ?? 0;
  if (lean.checked === "no") return n === 0 ? "Lean did not accept this statement and gave no reason." : "Lean found " + n + (n === 1 ? " error" : " errors") + " in this statement.";
  const why = leanReason(note);
  return why === null ? "Not checked by Lean." : "Not checked by Lean: " + why;
}

const NOT_CHECKED = "Lean did not check this: ";

/**
 * "Check again" is offered on a converted Lean result with a statement to check that Lean has not
 * settled: not checked, or read but not decided (no truth attempt yet, or one that came back unknown).
 */
export function canCheckLean(r: { state: string; result?: RegionResult }): boolean {
  const res = r.result;
  const lean = res?.lean;
  if (r.state !== "converted" || res?.kind !== "lean" || lean === undefined || lean.statement.trim() === "") return false;
  return lean.checked === "not-run" || (lean.checked === "yes" && (lean.truth === undefined || lean.truth.verdict === "unknown"));
}

/** Who settled it, for the card's More: "Lean proved it with norm_num.", or null when Lean decided nothing. */
export function leanTruthBy(lean: NonNullable<RegionResult["lean"]>): string | null {
  const t = lean.checked === "yes" ? lean.truth : undefined;
  if (t === undefined || t.verdict === "unknown") return null;
  const what = t.verdict === "proved" ? "Lean proved it" : "Lean proved its negation";
  return what + (t.tactic ? " with the tactic " + t.tactic : "") + ", one of a short fixed list it tries on every statement.";
}

/** The path and body of "Check again" for a Lean result. */
export const checkLeanPath = (id: string): string => "/api/canvas/region/" + encodeURIComponent(id) + "/check-lean";

/** A plain sentence for a "Check again" that did not come back (null status: the server did not answer). */
export function checkLeanFailure(status: number | null, code: string | undefined): string {
  if (status === 409 && code === "busy") return "This section is busy. Try again in a moment.";
  if (status === 409 && code === "no-lean") return "This section holds no Lean statement to check.";
  if (status === 404) return "This section is gone.";
  if (status === null) return "Lean could not be reached. Try again in a moment.";
  return "Lean could not check this just now (" + status + "). Try again in a moment.";
}

/** An older server's ending for a time-out; the card's one action is "Check again", so the words say that verb. */
const OLD_AGAIN = /;\s*convert again in a minute\.?$/u;
const CHECK_AGAIN = '. Try "Check again" in a minute.';

/**
 * The reason in a "not checked" note, or null when the note gives none. A note kept from an older server that says
 * "convert again in a minute" says the card's own verb instead: 'Try "Check again" in a minute.'
 */
export function leanReason(note: string | undefined): string | null {
  if (note === undefined || !note.startsWith(NOT_CHECKED) || note.length <= NOT_CHECKED.length) return null;
  return note.slice(NOT_CHECKED.length).replace(OLD_AGAIN, CHECK_AGAIN);
}

const OPENS: Readonly<Record<string, string>> = { "(": ")", "[": "]", "{": "}", "⦃": "⦄" };

/**
 * A Lean statement in the pieces that must not be broken across lines: "theorem name", each binder
 * ("(x : ℝ)"), and the claim after the colon. A line may break only between pieces. Pure.
 */
export function leanPieces(statement: string): string[] {
  const s = statement.trim();
  if (s === "") return [];
  const out: string[] = [];
  let cur = "";
  let i = 0;
  const flush = (): void => {
    if (cur.trim() !== "") out.push(cur.trim());
    cur = "";
  };
  while (i < s.length) {
    const c = s[i]!;
    const close = OPENS[c];
    if (close !== undefined) {
      flush();
      let depth = 0;
      let j = i;
      for (; j < s.length; j++) {
        if (s[j] === c) depth++;
        else if (s[j] === close && --depth === 0) break;
      }
      cur = s.slice(i, j + 1);
      flush();
      i = j + 1;
      continue;
    }
    if (c === ":" && s[i + 1] !== "=") {
      flush();
      out.push(s.slice(i).replace(/\s+/g, " ").trim());
      return out;
    }
    cur += c;
    i++;
  }
  flush();
  return out.length > 1 ? out : [s.replace(/\s+/g, " ")];
}

// ---- portals ----------------------------------------------------------------------------------

/**
 * A portal's name, as its chip says it: where it goes, truly. On this page, the section it lands in
 * or "a place on this page"; on another page, that page by its name (its id when it has none).
 */
export function portalWords(
  p: { readonly to: { readonly page: string; readonly region?: string }; readonly label?: string; readonly by: "person" | "agent" },
  names: { readonly here: string; readonly regionName: (id: string) => string | undefined; readonly pageName: (id: string) => string | undefined },
): string {
  return "Portal" + (p.label ? " " + p.label : "") + " to " + portalWhere(p, names) + (p.by === "agent" ? ", made by the agent" : "");
}

/** What pressing a portal's chip does, for its tooltip: "Go to Step 2 on this page", "Go to page Algebra". */
export function portalTip(
  p: { readonly to: { readonly page: string; readonly region?: string } },
  names: { readonly here: string; readonly regionName: (id: string) => string | undefined; readonly pageName: (id: string) => string | undefined },
): string {
  return "Go to " + portalWhere(p, names);
}

function portalWhere(
  p: { readonly to: { readonly page: string; readonly region?: string } },
  names: { readonly here: string; readonly regionName: (id: string) => string | undefined; readonly pageName: (id: string) => string | undefined },
): string {
  if (p.to.page !== names.here) return "page " + (names.pageName(p.to.page) || p.to.page);
  const region = p.to.region !== undefined ? names.regionName(p.to.region) : undefined;
  return region !== undefined ? region + " on this page" : "a place on this page";
}

/** A portal's end at a canvas point: the region there, if the point is inside one, else the place. */
export function portalEndAt(point: { readonly x: number; readonly y: number }, regions: Iterable<Region>): PortalEnd {
  for (const r of regions) {
    const { x, y, w, h } = r.rect;
    if (point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h) return { x: point.x, y: point.y, region: r.id };
  }
  return { x: point.x, y: point.y };
}

export function makePortal(o: { readonly id: string; readonly page: string; readonly from: PortalEnd; readonly toPage: string; readonly to: PortalEnd; readonly label?: string; readonly created: number }): Portal {
  return {
    id: o.id,
    page: o.page,
    from: o.from,
    to: { ...o.to, page: o.toPage },
    ...(o.label !== undefined && o.label.trim() !== "" ? { label: o.label.trim().slice(0, 200) } : {}),
    by: "person",
    created: o.created,
  };
}

/** The source of a portal being made, kept across a page change so it can end on another page. */
export interface PendingPortal {
  readonly page: string;
  readonly from: PortalEnd;
}

export const PENDING_PORTAL_KEY = "lara-portal-from";

export function parsePendingPortal(text: string | null): PendingPortal | null {
  if (text === null) return null;
  try {
    const v = JSON.parse(text) as { page?: unknown; from?: { x?: unknown; y?: unknown; region?: unknown } };
    if (typeof v.page !== "string" || typeof v.from?.x !== "number" || typeof v.from.y !== "number") return null;
    const region = typeof v.from.region === "string" ? v.from.region : undefined;
    return { page: v.page, from: region !== undefined ? { x: v.from.x, y: v.from.y, region } : { x: v.from.x, y: v.from.y } };
  } catch {
    return null;
  }
}

/** Where a jump to a canvas point is written in the address, so another page can open there. */
export function placeQuery(o: { readonly page: string; readonly x: number; readonly y: number; readonly zoom?: number; readonly region?: string; readonly back?: string }): string {
  const p = new URLSearchParams({ page: o.page, at: o.x.toFixed(1) + "," + o.y.toFixed(1) + (o.zoom !== undefined ? "," + o.zoom.toFixed(3) : "") });
  if (o.region !== undefined) p.set("region", o.region);
  if (o.back !== undefined) p.set("back", o.back);
  return "?" + p.toString();
}

/** Reads ?at=x,y[,zoom]. */
export function parseAt(value: string | null): { x: number; y: number; zoom?: number } | null {
  if (value === null) return null;
  const parts = value.split(",").map(Number);
  const [x, y, zoom] = parts;
  if (parts.length < 2 || parts.length > 3 || x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (zoom !== undefined && !(Number.isFinite(zoom) && zoom > 0)) return null;
  return zoom !== undefined ? { x, y, zoom } : { x, y };
}

/** How long to wait before asking again how conversions stand: quick at first, then slower. */
export function pollDelay(attempt: number): number {
  return Math.min(10_000, 1000 * 1.5 ** Math.max(0, attempt));
}

/** Whether the page still polls: only while some region is converting; a failed or converted one is never polled again. */
export function stillConverting(regions: Iterable<Region>): boolean {
  for (const r of regions) if (r.state === "converting") return true;
  return false;
}

/** The regions whose state changed between two answers, for one announcement each. */
export function stateChanges(before: ReadonlyMap<string, Region>, after: readonly Region[]): Region[] {
  return after.filter((r) => {
    const b = before.get(r.id);
    return b !== undefined && b.state !== r.state && (r.state === "converted" || r.state === "failed");
  });
}

// ---- two versions of one result ------------------------------------------------------------------

/** The dot's words for a section whose result was changed on two devices apart. */
export const CONFLICT_DOT_WORDS = "changed on two devices; choose the version to keep";
/** The card's one line over the versions. */
export const CONFLICT_LINE = "This was changed on two devices at once. Both are kept until you choose.";
export const KEEP_THIS = "Keep this one";

/** A version's heading: "Earlier" and "Later" for two, "Version n" beyond, oldest first as the fold lists them. */
export function versionName(i: number, count: number): string {
  if (count === 2) return i === 0 ? "Earlier" : "Later";
  return "Version " + (i + 1);
}

/** A version's text as one plain string, for its box and for a screen reader; a picture says so. */
export function versionText(result: RegionResult): string {
  if (result.kind === "text") return result.text ?? "";
  if (result.kind === "latex") return result.latex ?? "";
  if (result.kind === "lean") return result.lean?.statement ?? result.latex ?? "";
  if (result.kind === "graph") return "A graph.";
  return "A picture.";
}

/** The body of "Keep this one": the version's own result, written once as a person's change (the server names every version as replaced). */
export function keepVersionBody(page: string, result: RegionResult): string {
  return JSON.stringify({ page, result });
}

// ---- why it looks like this ----------------------------------------------------------------------

/**
 * The one line a section's More says when the person changed how it is shown, so a changed look is never taken for a
 * changed text, with the way back: written in their hand, it is "Shown in your hand. The text is the same." and
 * "Show as plain text" goes to the typed text. Null when it is shown as it plainly is.
 */
export function shownWhy(mode: ShowMode, kind: ResultKind | undefined): { readonly line: string; readonly back: string; readonly to: ShowMode } | null {
  if (mode === "hand" && kind === "text") return { line: "Shown in your hand. The text is the same.", back: "Show as plain text", to: "result" };
  return null;
}
