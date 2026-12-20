/**
 * The Library's own entries in the shared log: a page's preview picture and its pin. Both name their
 * page as `of`, never `page`, so neither counts as a change to the page: a preview made or a pin
 * set does not move the page up the list "changed" sorts by.
 *
 * - `library.thumb` { v: 1, of, blob, bytes, width, height, paper, strokes }: the preview, a PNG of at most
 *   64 KB kept as a blob (named by its sha256) beside the log, so it syncs as any blob does.
 *   `paper` is "auto" when the page follows light and dark (the picture is drawn on white and the
 *   Library turns it over in dark), else the paper's colour as #rrggbb.
 * - `library.pin` { v: 1, of, pinned }.
 *
 * The fold keeps, for each page, the latest of each kind by (time, device, seq, id), so every device
 * holding the same entries shows the same preview and pin whatever the order they came in.
 *
 * And duplicatePlan: the entries that copy a page (its visible strokes, its sections on the canvas
 * with their results, its view) to a new page, with new ids. Pure; the server and the page on the
 * device append what it gives.
 */
import { foldCanvas, foldSections, foldStrokes, outlineStroke } from "./board.ts";
import type { LoggedEntry } from "./conflicts.ts";
import { ContractError, exactKeys, isSha256Hex, type Json } from "./entry.ts";
import { isPageId, readChange } from "./kinds.ts";

export const KIND_LIBRARY_THUMB = "library.thumb";
export const KIND_LIBRARY_PIN = "library.pin";
export const LIBRARY_KINDS = [KIND_LIBRARY_THUMB, KIND_LIBRARY_PIN] as const;
/** A preview is small: at most this many bytes of PNG. */
export const MAX_THUMB_BYTES = 64 * 1024;
/** And at most this many pixels a side. */
export const MAX_THUMB_SIDE = 1024;

export const isLibraryKind = (kind: string): boolean => (LIBRARY_KINDS as readonly string[]).includes(kind);

export interface LibraryThumb {
  readonly page: string;
  readonly blob: string;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
  readonly paper: string;
  /** How many visible strokes the page had when it was drawn: a page whose count differs is drawn again. */
  readonly strokes: number;
  readonly time: number;
}

export type LibraryChange =
  | { readonly kind: "library.thumb"; readonly v: 1; readonly of: string; readonly blob: string; readonly bytes: number; readonly width: number; readonly height: number; readonly paper: string; readonly strokes: number }
  | { readonly kind: "library.pin"; readonly v: 1; readonly of: string; readonly pinned: boolean };

const PAPER = /^(auto|#[0-9a-f]{6})$/;
const whole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Reads one library entry; throws ContractError with a plain reason. */
export function readLibrary(kind: string, payload: unknown): LibraryChange {
  if (kind === KIND_LIBRARY_THUMB) {
    const p = exactKeys(payload, kind, ["v", "of", "blob", "bytes", "width", "height", "paper", "strokes"], ["meta"]);
    if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
    if (!isPageId(p.of)) throw new ContractError(kind + ": of must be a page id");
    if (!isSha256Hex(p.blob)) throw new ContractError(kind + ": blob must be a sha256 of 64 lower-case hex digits");
    if (!whole(p.bytes, 1, MAX_THUMB_BYTES)) throw new ContractError(kind + ": bytes must be a whole number from 1 to " + MAX_THUMB_BYTES);
    if (!whole(p.width, 1, MAX_THUMB_SIDE) || !whole(p.height, 1, MAX_THUMB_SIDE)) throw new ContractError(kind + ": width and height must be whole numbers from 1 to " + MAX_THUMB_SIDE);
    if (typeof p.paper !== "string" || !PAPER.test(p.paper)) throw new ContractError(kind + ': paper must be "auto" or a colour as #rrggbb');
    if (!whole(p.strokes, 0, 10_000_000)) throw new ContractError(kind + ": strokes must be a whole number of at most 10,000,000");
    return { kind, v: 1, of: p.of, blob: p.blob, bytes: p.bytes, width: p.width, height: p.height, paper: p.paper, strokes: p.strokes };
  }
  if (kind === KIND_LIBRARY_PIN) {
    const p = exactKeys(payload, kind, ["v", "of", "pinned"], ["meta"]);
    if (p.v !== 1) throw new ContractError(kind + ": v must be 1");
    if (!isPageId(p.of)) throw new ContractError(kind + ": of must be a page id");
    if (typeof p.pinned !== "boolean") throw new ContractError(kind + ": pinned must be true or false");
    return { kind, v: 1, of: p.of, pinned: p.pinned };
  }
  throw new ContractError("not a library kind: " + kind);
}

/** As sync checks an entry: throws ContractError when a library entry does not read. */
export function checkLibraryPayload(kind: string, payload: unknown): void {
  readLibrary(kind, payload);
}

export interface LibraryView {
  /** The latest preview of each page. */
  readonly thumbs: ReadonlyMap<string, LibraryThumb>;
  /** Pinned pages, the latest pinned first. */
  readonly pins: readonly string[];
}

/** Whether entry a is later than b: by time, then device, seq and id, the same on every device. */
function later(a: LoggedEntry, b: LoggedEntry): boolean {
  const x = a.entry;
  const y = b.entry;
  if (x.time !== y.time) return x.time > y.time;
  if (x.device !== y.device) return x.device > y.device;
  if (x.seq !== y.seq) return x.seq > y.seq;
  return x.id > y.id;
}

/** Folds the library entries of a log (others are passed over); one that does not read is skipped. Pure. */
export function foldLibrary(entries: readonly LoggedEntry[]): LibraryView {
  const thumbs = new Map<string, { at: LoggedEntry; thumb: LibraryThumb }>();
  const pins = new Map<string, { at: LoggedEntry; pinned: boolean }>();
  for (const logged of entries) {
    const { kind, payload } = logged.entry;
    if (!isLibraryKind(kind)) continue;
    let change: LibraryChange;
    try {
      change = readLibrary(kind, payload);
    } catch {
      continue;
    }
    if (change.kind === "library.thumb") {
      const had = thumbs.get(change.of);
      if (had === undefined || later(logged, had.at)) {
        thumbs.set(change.of, { at: logged, thumb: { page: change.of, blob: change.blob, bytes: change.bytes, width: change.width, height: change.height, paper: change.paper, strokes: change.strokes, time: logged.entry.time } });
      }
    } else {
      const had = pins.get(change.of);
      if (had === undefined || later(logged, had.at)) pins.set(change.of, { at: logged, pinned: change.pinned });
    }
  }
  const pinned = [...pins.entries()].filter(([, p]) => p.pinned).sort((a, b) => (later(a[1].at, b[1].at) ? -1 : later(b[1].at, a[1].at) ? 1 : 0)).map(([page]) => page);
  return { thumbs: new Map([...thumbs].map(([k, v]) => [k, v.thumb])), pins: pinned };
}

/** GET /api/library's answer. */
export function libraryReply(view: LibraryView): { v: 1; thumbs: Record<string, LibraryThumb>; pins: string[] } {
  return { v: 1, thumbs: Object.fromEntries(view.thumbs), pins: [...view.pins] };
}

/** One entry to append: a kind and its payload, as a device writes it. */
export interface PlannedEntry {
  readonly kind: string;
  readonly payload: Json;
}

/**
 * The entries that copy a page to a new one: page.create with the title, every visible stroke with a
 * new id, every region on the canvas (its shape with the new stroke ids, keepInk as it was, and its
 * result when it is converted, the picture it keeps named by the same blob; a region whose original
 * ink was purged keeps its picture and result and has no strokes), every portal, every live section of
 * the older model (its ink strokes mapped to the copies), and the view. All ids are new.
 * A portal that starts in a copied region starts in the copy; one that ends in a copied region of this
 * page ends in the new page and the copy; one to another page keeps its target. A region that is
 * converting or failed is copied as ink.
 * Each payload is checked as sync would check it; one that would be refused is left out.
 */
export function duplicatePlan(entries: readonly LoggedEntry[], from: string, to: string, title: string, newId: () => string): PlannedEntry[] {
  if (!isPageId(from) || !isPageId(to)) throw new ContractError("duplicate: from and to must be page ids");
  const out: PlannedEntry[] = [{ kind: "page.create", payload: { v: 1, page: to, title } }];
  const strokes = foldStrokes(entries, from, outlineStroke);
  const ids = new Map<string, string>();
  for (const s of strokes.strokes) {
    const id = newId();
    ids.set(s.id, id);
    out.push({ kind: "stroke.add", payload: { v: 1, page: to, stroke: { ...(s as unknown as Record<string, Json>), id } } });
  }
  const canvas = foldCanvas(entries, from);
  const word = (letter: string): string => letter + newId().replace(/[^A-Za-z0-9]/g, "").slice(0, 30);
  const regionIds = new Map<string, string>();
  for (const r of canvas.regions) {
    const id = word("r");
    regionIds.set(r.id, id);
    const region: Record<string, Json> = { id, rect: { ...r.rect }, strokeIds: r.strokeIds.map((s) => ids.get(s)).filter((s): s is string => s !== undefined) };
    if (r.lasso !== undefined) region.lasso = r.lasso.map(([x, y]) => [x, y]);
    if (r.title !== undefined) region.title = r.title;
    if (r.show !== undefined) region.show = r.show;
    if (r.keepInk === true) region.keepInk = true;
    out.push({ kind: "canvas.region.set", payload: { v: 1, page: to, region } });
    if (r.state === "converted" && r.result !== undefined) {
      const state: Record<string, Json> = { v: 1, page: to, region: id, state: "converted", result: r.result as unknown as Json };
      if (r.image !== undefined) state.image = r.image as unknown as Json;
      if (r.by !== undefined) state.by = r.by;
      out.push({ kind: "canvas.region.state", payload: state });
    }
    if (r.inkRemoved !== undefined) out.push({ kind: "stroke.purge", payload: { v: 1, page: to, ids: [], region: id, days: r.inkRemoved.days } });
  }
  for (const p of canvas.portals) {
    const fromRegion = p.from.region === undefined ? undefined : regionIds.get(p.from.region);
    const toHere = p.to.page === from;
    const toRegion = toHere && p.to.region !== undefined ? regionIds.get(p.to.region) : undefined;
    const start: Record<string, Json> = { x: p.from.x, y: p.from.y };
    if (fromRegion !== undefined) start.region = fromRegion;
    const end: Record<string, Json> = { page: toRegion !== undefined ? to : p.to.page, x: p.to.x, y: p.to.y };
    if (toRegion !== undefined) end.region = toRegion;
    else if (!toHere && p.to.region !== undefined) end.region = p.to.region;
    const portal: Record<string, Json> = { id: word("p"), from: start, to: end, by: p.by };
    if (p.label !== undefined) portal.label = p.label;
    out.push({ kind: "canvas.portal.set", payload: { v: 1, page: to, portal } });
  }
  for (const s of foldSections(entries, from).sections) {
    if (s.implicit === true) continue;
    const payload: Record<string, Json> = { v: 1, page: to, section: word("s"), order: s.order, kind: s.kind, show: s.show as unknown as Json };
    if (s.kind === "ink" && s.ink !== undefined) payload.ink = { strokeIds: s.ink.strokeIds.map((x) => ids.get(x)).filter((x): x is string => x !== undefined) };
    else if (s.kind === "text") payload.text = s.text as unknown as Json;
    else if (s.kind === "explainer") payload.explainer = s.explainer as unknown as Json;
    out.push({ kind: "section.add", payload });
  }
  if (canvas.view !== undefined) out.push({ kind: "canvas.view.set", payload: { v: 1, page: to, view: { ...canvas.view } } });
  return out.filter((e) => {
    try {
      readChange(e.kind as Parameters<typeof readChange>[0], e.payload);
      return true;
    } catch {
      return false;
    }
  });
}
