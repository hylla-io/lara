/**
 * The board, folded from the change log: ONE reducer for the page (inside Zephium, over the host's
 * log) and the server (over data/log/changes.jsonl), so the two cannot drift. Every fold is pure:
 * entries in, in the order the log holds them (arrival on the server, local order on a device),
 * the board out.
 *
 * - foldStrokes: a page's visible strokes; a repeated add keeps the first; of the hides and shows of
 *   an id the last writer decides (page-life.ts writerOrder), so every device ends the same.
 * - foldCanvas: regions, portals and the last view (canvas.*), as the server has always folded them:
 *   canvas.region.set makes a region (state "ink") or changes its shape, its state left as it was
 *   (a set that names no show keeps the last show: how the result is shown is the same on every device);
 *   canvas.region.state changes a live region's state (converting keeps the last result until the
 *   new one comes; converted replaces the result; failed sets the error; any other state clears it);
 *   canvas.region.remove ends a region for good, its id never used again. Portals the same, with no
 *   state. Regions and portals are listed by creation time, then id.
 * - foldSettings: settings.set patches over the defaults.
 * - foldSections: section.add / set / remove, with the implicit ink section of a page that has
 *   strokes and has never had a section entry.
 * - foldPages: page.create / page.rename and the stroke counts, from rows (see pageRowsOf); a
 *   page removed (page-life.ts: the last remove or restore, a remove not winning over writes it had
 *   not seen) leaves the list; foldPageList gives the removed ones too.
 * - foldHand: the last hand.save.
 *
 * Strokes are linje's JSON; lara-delat does not read them. A fold that needs a stroke read takes
 * readStroke (the page and the server both give linje's strokeFromJson then strokeToJson); a stroke
 * it throws on is skipped and counted.
 */
import { applySettingsPatch, type CanvasRect, type CanvasView, DEFAULT_SETTINGS, KIND_SETTINGS_SET, type LassoPoint, type PortalFrom, type PortalShape, type PortalTo, type RegionImage, type RegionResult, type RegionShape, type RegionState, type Settings } from "./canvas.ts";
import { entryTargets, type LoggedEntry } from "./conflicts.ts";
import type { Entry, Json } from "./entry.ts";
import { changeOf, isChangeKind, isPurgedStub, isPurgedStubAdd, KIND_HAND_SAVE, purgedStub, KIND_PAGE_CREATE, KIND_PAGE_REMOVE, KIND_PAGE_RENAME, KIND_SECTION_ADD, KIND_SECTION_REMOVE, KIND_PURGED, KIND_SECTION_SET, KIND_STROKE_PURGE, readChange } from "./kinds.ts";
import { isPageMark, pageLives, writerOrder } from "./page-life.ts";
import { compareSections, contentFields, type ExplainerContent, type InkContent, type SectionContent, type SectionKind, type SectionShow, type TextContent } from "./sections.ts";

/** A stroke read for the board: linje's JSON, with its id. */
export interface BoardStroke {
  readonly id: string;
}

/** Reads a stroke outline as linje does; throws on one that does not read. */
export type ReadStroke<S extends BoardStroke> = (outline: Json) => S;

/** Without linje: the outline as it came, when it has an id. */
export const outlineStroke: ReadStroke<BoardStroke> = (outline) => {
  if (typeof outline !== "object" || outline === null || Array.isArray(outline) || typeof (outline as { id?: unknown }).id !== "string") throw new Error("a stroke has an id");
  return outline as unknown as BoardStroke;
};

// ---- strokes -------------------------------------------------------------------------------------

export interface FoldedStrokes<S extends BoardStroke = BoardStroke> {
  /** Visible strokes, oldest first. */
  readonly strokes: readonly S[];
  /** Ids hidden now: added ones and ones hidden before any add came. */
  readonly hidden: readonly string[];
  /** Entries that could not be read, such as a stroke linje refuses. */
  readonly skipped: number;
}

/** Folds a page's entries into its visible strokes. A repeated add keeps the first. */
export function foldStrokes<S extends BoardStroke>(entries: readonly LoggedEntry[], page: string, readStroke: ReadStroke<S>): FoldedStrokes<S> {
  const order: string[] = [];
  const strokes = new Map<string, S>();
  const hidden = new Set<string>();
  /** Removed for good: no later show or add brings one back, whatever its writer order. */
  const purged = new Set<string>();
  // Each id's deciding hide or show so far: the last writer, whatever order the entries came in.
  const toggled = new Map<string, Entry>();
  const toggle = (entry: Entry, ids: readonly string[], hide: boolean): void => {
    for (const id of ids) {
      const had = toggled.get(id);
      if (had !== undefined && writerOrder(had, entry) > 0) continue;
      toggled.set(id, entry);
      if (hide) hidden.add(id);
      else if (!purged.has(id)) hidden.delete(id);
    }
  };
  let skipped = 0;
  for (const { entry } of entries) {
    try {
      const change = changeOf(entry);
      // Settings and the hand belong to no page.
      if (change === null || !("page" in change) || change.page !== page) continue;
      if (change.kind === "stroke.add") {
        // A purged stroke whose bytes the server reclaimed: the purge of it, in the add's place (kinds.ts isPurgedStubAdd).
        if (isPurgedStub(change.stroke)) {
          const id = change.stroke.id;
          purged.add(id);
          hidden.add(id);
          strokes.delete(id);
          continue;
        }
        const stroke = readStroke(change.stroke as unknown as Json);
        if (!strokes.has(stroke.id) && !purged.has(stroke.id)) {
          strokes.set(stroke.id, stroke);
          order.push(stroke.id);
        }
      } else if (change.kind === "stroke.hide") toggle(entry, change.ids, true);
      else if (change.kind === "stroke.show") toggle(entry, change.ids, false);
      else if (change.kind === "stroke.purge")
        for (const id of change.ids) {
          purged.add(id);
          hidden.add(id);
          // The stroke's data leaves the fold: nothing of it is kept or sent on.
          strokes.delete(id);
        }
    } catch {
      skipped += 1;
    }
  }
  return { strokes: order.filter((id) => !hidden.has(id) && strokes.has(id)).map((id) => strokes.get(id)!), hidden: [...hidden], skipped };
}

/**
 * The entries with each stroke.add of a purged stroke (one a stroke.purge of its page names) as its stub, as the
 * server's compaction leaves its log (lara-server changelog.ts compactPurged): a device that held the whole stroke
 * drops its bytes once the purge arrives. Every fold gives the same either way. The same array when nothing changes.
 */
export function stubPurged(entries: readonly LoggedEntry[]): readonly LoggedEntry[] {
  const purged = new Set<string>();
  for (const { entry } of entries) {
    if (entry.kind !== KIND_STROKE_PURGE) continue;
    const p = entry.payload as { page?: unknown; ids?: unknown } | null;
    if (p === null || typeof p !== "object" || typeof p.page !== "string" || !Array.isArray(p.ids)) continue;
    for (const id of p.ids) if (typeof id === "string") purged.add(p.page + "/" + id);
  }
  if (purged.size === 0) return entries;
  let out: LoggedEntry[] | null = null;
  for (let i = 0; i < entries.length; i++) {
    const { at, entry } = entries[i]!;
    if (entry.kind !== "stroke.add") continue;
    const p = entry.payload as { page?: unknown; stroke?: { id?: unknown } } | null;
    if (p === null || typeof p !== "object" || typeof p.page !== "string" || typeof p.stroke !== "object" || p.stroke === null) continue;
    const id = p.stroke.id;
    if (typeof id !== "string" || isPurgedStub(p.stroke) || !purged.has(p.page + "/" + id)) continue;
    out ??= entries.slice();
    out[i] = { at, entry: { ...entry, payload: { ...(entry.payload as Record<string, Json>), stroke: purgedStub(id) as unknown as Json } } };
  }
  return out ?? entries;
}

// ---- canvas --------------------------------------------------------------------------------------

export interface CanvasRegion {
  readonly id: string;
  readonly page: string;
  readonly rect: CanvasRect;
  readonly lasso?: readonly LassoPoint[];
  readonly title?: string;
  readonly state: RegionState;
  readonly strokeIds: readonly string[];
  readonly image?: RegionImage;
  readonly result?: RegionResult;
  readonly error?: string;
  /** While converting: one plain line of how it goes ("The reading service is busy. Trying again…"). */
  readonly progress?: string;
  /** How it is shown once converted, the same on every device; absent means the default (the result in place of the ink). */
  readonly show?: RegionShape["show"];
  /** Who made the converted result: the reader, the person (a typed or corrected result), or the agent on the page. */
  readonly by?: "reader" | "person" | "agent";
  /** The model that read it, when the reading named it (a reading made on a device does). */
  readonly model?: string;
  /** Who served that reading, and what it cost in US dollars, when the reading said. */
  readonly via?: string;
  readonly cost?: number;
  /** Epoch milliseconds, as the writing device gave them. */
  readonly created: number;
  readonly changed: number;
  /** Two devices changed the result, neither having seen the other's: both versions are kept here, nothing lost. */
  readonly conflict?: ResultConflict;
  /** "Keep this ink": the person keeps its original ink past the kept time. */
  readonly keepInk?: boolean;
  /** When it was first converted (epoch milliseconds). */
  readonly converted?: number;
  /** When a later result was last written (a convert again), epoch milliseconds: the kept time of its original ink counts from here (ink-keep.ts keptSince). */
  readonly reconverted?: number;
  /** Its original ink was removed for good after this many days (a stroke.purge naming it); why "size": to keep within "Keep at most". */
  readonly inkRemoved?: { readonly days: number; readonly why?: "size" };
}

/** One version of a section's result in a conflict: the entry that wrote it, and what it wrote. */
export interface ResultVersion {
  /** The entry's id; a write that names it in its base replaces it. */
  readonly id: string;
  readonly result: RegionResult;
  readonly by?: "reader" | "person" | "agent";
  readonly device: string;
  /** Epoch milliseconds, as the writing device gave them. */
  readonly time: number;
}

export interface ResultConflict {
  /** Every version no write has replaced yet, oldest first: two or more. */
  readonly versions: readonly ResultVersion[];
}

export interface CanvasPortal {
  readonly id: string;
  readonly page: string;
  readonly from: PortalFrom;
  readonly to: PortalTo;
  readonly label?: string;
  readonly by: "person" | "agent";
  readonly created: number;
}

export interface Canvas {
  readonly page: string;
  readonly regions: readonly CanvasRegion[];
  readonly portals: readonly CanvasPortal[];
  readonly view?: CanvasView;
}

export interface FoldedCanvas extends Canvas {
  /**
   * Each region's result versions not replaced yet, by region id: one, or two and more in a conflict. A device that
   * writes a converted result names them as its base, since it has seen them all.
   */
  readonly heads: ReadonlyMap<string, readonly string[]>;
  /** Every region id a set has used on the page, removed ones too. */
  readonly usedRegions: ReadonlySet<string>;
  readonly usedPortals: ReadonlySet<string>;
  readonly skipped: number;
}

interface LiveRegion {
  shape: RegionShape;
  state: RegionState;
  image?: RegionImage;
  result?: RegionResult;
  error?: string;
  progress?: string;
  by?: "reader" | "person" | "agent";
  model?: string;
  via?: string;
  cost?: number;
  created: number;
  changed: number;
  removed: boolean;
  converted?: number;
  reconverted?: number;
  inkRemoved?: { days: number; why?: "size" };
  /** Result versions not replaced yet, by entry id. */
  heads: Map<string, ResultVersion & { seq: number }>;
  /** Entry ids some write named as replaced: one arriving after its successor is not a head. */
  replaced: Set<string>;
}

interface LivePortal {
  shape: PortalShape;
  created: number;
  removed: boolean;
}

const byCreated = (a: { created: number; id: string }, b: { created: number; id: string }): number => a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function toRegion(page: string, r: LiveRegion): CanvasRegion {
  const s = r.shape;
  return {
    id: s.id,
    page,
    rect: s.rect,
    ...(s.lasso !== undefined ? { lasso: s.lasso } : {}),
    ...(s.title !== undefined ? { title: s.title } : {}),
    state: r.state,
    strokeIds: s.strokeIds,
    ...(r.image !== undefined ? { image: r.image } : {}),
    ...(r.result !== undefined ? { result: r.result } : {}),
    ...(r.error !== undefined ? { error: r.error } : {}),
    ...(r.progress !== undefined && r.state === "converting" ? { progress: r.progress } : {}),
    ...(s.show !== undefined ? { show: s.show } : {}),
    ...(s.keepInk === true ? { keepInk: true } : {}),
    ...(r.converted !== undefined ? { converted: r.converted } : {}),
    ...(r.reconverted !== undefined ? { reconverted: r.reconverted } : {}),
    ...(r.inkRemoved !== undefined ? { inkRemoved: r.inkRemoved } : {}),
    ...(r.by !== undefined && r.result !== undefined ? { by: r.by } : {}),
    ...(r.model !== undefined && (r.by === "reader" || r.by === "agent") && r.result !== undefined ? { model: r.model } : {}),
    ...(r.via !== undefined && r.by === "reader" && r.result !== undefined ? { via: r.via } : {}),
    ...(r.cost !== undefined && r.by === "reader" && r.result !== undefined ? { cost: r.cost } : {}),
    created: r.created,
    changed: r.changed,
    ...(r.heads.size > 1 ? { conflict: { versions: [...r.heads.values()].sort(byTime).map(({ seq: _seq, ...v }) => v) } } : {}),
  };
}

const byTime = (a: { time: number; id: string }, b: { time: number; id: string }): number => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Keeps both when two devices write the same thing apart: a write names, as its base, the versions it replaces (the
 * ones its device had seen); a version no write names stays a head. Two heads are a conflict. A write with no base (an
 * older writer) replaces every head, as the later one always did. A device's own earlier versions are always seen.
 * The order the entries come in changes which version shows first, never which are kept. Pure, on the given maps.
 */
export function keepVersion<V extends { id: string; device: string; seq: number }>(heads: Map<string, V>, replaced: Set<string>, v: V, base: readonly string[] | undefined): void {
  if (base === undefined) heads.clear();
  else {
    for (const b of base) {
      replaced.add(b);
      heads.delete(b);
    }
    for (const [id, h] of heads) if (h.device === v.device && h.seq < v.seq) heads.delete(id);
  }
  if (!replaced.has(v.id)) heads.set(v.id, v);
}

function toPortal(page: string, p: LivePortal): CanvasPortal {
  const s = p.shape;
  return { id: s.id, page, from: s.from, to: s.to, ...(s.label !== undefined ? { label: s.label } : {}), by: s.by, created: p.created };
}

/** Folds a page's entries into its canvas. Pure. */
export function foldCanvas(entries: readonly LoggedEntry[], page: string): FoldedCanvas {
  const regions = new Map<string, LiveRegion>();
  const portals = new Map<string, LivePortal>();
  let view: CanvasView | undefined;
  let skipped = 0;
  for (const { entry } of entries) {
    if (entry.kind === KIND_STROKE_PURGE) {
      // The original ink of a section removed for good: the section says so, and offers it no more.
      try {
        const c = readChange(KIND_STROKE_PURGE, entry.payload);
        if (c.kind === "stroke.purge" && c.page === page && c.region !== undefined) {
          const r = regions.get(c.region);
          if (r !== undefined && !r.removed) r.inkRemoved = { days: c.days ?? 0, ...(c.why === "size" ? { why: "size" as const } : {}) };
        }
      } catch {
        skipped += 1;
      }
      continue;
    }
    if (!entry.kind.startsWith("canvas.") || !isChangeKind(entry.kind)) continue;
    let change;
    try {
      change = readChange(entry.kind, entry.payload);
    } catch {
      skipped += 1;
      continue;
    }
    if (!("page" in change) || change.page !== page) continue;
    const t = entry.time;
    switch (change.kind) {
      case "canvas.region.set": {
        const old = regions.get(change.region.id);
        if (old === undefined) regions.set(change.region.id, { shape: change.region, state: "ink", created: t, changed: t, removed: false, heads: new Map(), replaced: new Set() });
        else if (!old.removed) {
          // A set that names no show (an older writer, or a change of shape) leaves the last choice.
          const show = change.region.show ?? old.shape.show;
          const keepInk = change.region.keepInk ?? old.shape.keepInk;
          old.shape = { ...change.region, ...(show !== undefined ? { show } : {}), ...(keepInk !== undefined ? { keepInk } : {}) };
          old.changed = t;
        }
        break;
      }
      case "canvas.region.state": {
        const old = regions.get(change.region);
        if (old === undefined || old.removed) break;
        if (change.state === "converted" && change.result !== undefined) {
          const version = { id: entry.id, result: change.result, ...(change.by !== undefined ? { by: change.by } : {}), device: entry.device, time: t, seq: entry.seq };
          keepVersion(old.heads, old.replaced, version, change.base);
          // A version some later write already replaced (it came in after it) changes nothing shown.
          if (!old.heads.has(entry.id)) break;
        } else if (change.state === "ink") old.heads.clear();
        old.state = change.state;
        // The kept time of the original ink counts from the first result, or from a later one (a convert again): the
        // latest of them, in any arrival order (ink-keep.ts keptSince).
        if (change.state === "converted" && change.result !== undefined) {
          if (old.converted === undefined) old.converted = t;
          else if (t > old.converted && (old.reconverted === undefined || t > old.reconverted)) old.reconverted = t;
        }
        if (change.image !== undefined) old.image = change.image;
        if (change.state === "converted" && change.result !== undefined) old.result = change.result;
        if (change.state === "converted" && change.by !== undefined) old.by = change.by;
        if (change.state === "converted" && change.result !== undefined) {
          if (change.model !== undefined) old.model = change.model;
          else delete old.model;
          if (change.via !== undefined) old.via = change.via;
          else delete old.via;
          if (change.cost !== undefined) old.cost = change.cost;
          else delete old.cost;
        }
        if (change.state === "ink") {
          // Back to my ink: the ink is the section again, so a later result keeps it for the full time anew.
          delete old.converted;
          delete old.reconverted;
          delete old.result;
          delete old.image;
          delete old.by;
          delete old.model;
          delete old.via;
          delete old.cost;
        }
        if (change.state === "failed" && change.error !== undefined) old.error = change.error;
        else delete old.error;
        if (change.state === "converting" && change.progress !== undefined) old.progress = change.progress;
        else delete old.progress;
        old.changed = t;
        break;
      }
      case "canvas.region.remove": {
        const old = regions.get(change.region);
        if (old !== undefined) old.removed = true;
        else regions.set(change.region, { shape: { id: change.region, rect: { x: 0, y: 0, w: 0, h: 0 }, strokeIds: [] }, state: "ink", created: t, changed: t, removed: true, heads: new Map(), replaced: new Set() });
        break;
      }
      case "canvas.portal.set": {
        const old = portals.get(change.portal.id);
        if (old === undefined) portals.set(change.portal.id, { shape: change.portal, created: t, removed: false });
        else if (!old.removed) old.shape = change.portal;
        break;
      }
      case "canvas.portal.remove": {
        const old = portals.get(change.portal);
        if (old !== undefined) old.removed = true;
        else portals.set(change.portal, { shape: { id: change.portal, from: { x: 0, y: 0 }, to: { page, x: 0, y: 0 }, by: "person" }, created: t, removed: true });
        break;
      }
      case "canvas.view.set":
        view = change.view;
        break;
    }
  }
  return {
    page,
    regions: [...regions.values()].filter((r) => !r.removed).map((r) => toRegion(page, r)).sort(byCreated),
    portals: [...portals.values()].filter((p) => !p.removed).map((p) => toPortal(page, p)).sort(byCreated),
    ...(view !== undefined ? { view } : {}),
    heads: new Map([...regions].filter(([, r]) => !r.removed && r.heads.size > 0).map(([id, r]) => [id, [...r.heads.keys()]])),
    usedRegions: new Set(regions.keys()),
    usedPortals: new Set(portals.keys()),
    skipped,
  };
}

/** The canvas as GET /api/canvas answers it. */
export function canvasOf(folded: FoldedCanvas): Canvas {
  return { page: folded.page, regions: folded.regions, portals: folded.portals, ...(folded.view !== undefined ? { view: folded.view } : {}) };
}

/** The settings from settings.set entries, folded in arrival order over the defaults. Pure. */
export function foldSettings(entries: readonly LoggedEntry[]): Settings {
  let settings = DEFAULT_SETTINGS;
  for (const { entry } of entries) {
    if (entry.kind !== KIND_SETTINGS_SET) continue;
    try {
      const change = readChange(KIND_SETTINGS_SET, entry.payload);
      if (change.kind === "settings.set") settings = applySettingsPatch(settings, change.patch);
    } catch {
      // A settings entry that does not read changes nothing; the rest still apply.
    }
  }
  return settings;
}

// ---- sections ------------------------------------------------------------------------------------

/** The id of the implicit section of a page that has strokes and no sections yet. */
export const IMPLICIT_SECTION = "all-ink";
/** Its order key: the middle, so sections can go before and after it. */
export const IMPLICIT_ORDER = "V";
export const DEFAULT_SHOW: SectionShow = { as: "typed" };

/** A section as the page gets it: the payload's own fields, with times, and implicit when it is the page's implicit ink section. */
export interface Section {
  readonly id: string;
  readonly page: string;
  readonly order: string;
  readonly kind: SectionKind;
  readonly ink?: InkContent;
  readonly text?: TextContent;
  readonly explainer?: ExplainerContent;
  readonly show: SectionShow;
  /** Epoch milliseconds, as the writing device gave them. */
  readonly created: number;
  readonly updated: number;
  readonly implicit?: true;
}

export interface FoldedSections {
  /** Live sections, in order; the implicit one when the page has strokes and no section entries. */
  readonly sections: readonly Section[];
  /** Whether any section entry names the page: then there is no implicit section. */
  readonly written: boolean;
  /** Every id an add has used on the page, removed ones too. */
  readonly used: ReadonlySet<string>;
  readonly skipped: number;
}

interface LiveSection {
  id: string;
  page: string;
  order: string;
  content: SectionContent;
  show: SectionShow;
  created: number;
  updated: number;
  removed: boolean;
}

function toSection(s: LiveSection): Section {
  return { id: s.id, page: s.page, order: s.order, ...contentFields(s.content), show: s.show, created: s.created, updated: s.updated } as Section;
}

/** Folds a page's entries into its sections. Pure. */
export function foldSections(entries: readonly LoggedEntry[], page: string, readStroke: ReadStroke<BoardStroke> = outlineStroke): FoldedSections {
  const byId = new Map<string, LiveSection>();
  let written = false;
  let skipped = 0;
  for (const { entry } of entries) {
    if (entry.kind !== KIND_SECTION_ADD && entry.kind !== KIND_SECTION_SET && entry.kind !== KIND_SECTION_REMOVE) continue;
    let change;
    try {
      change = readChange(entry.kind, entry.payload);
    } catch {
      skipped += 1;
      continue;
    }
    if (change.kind !== "section.add" && change.kind !== "section.set" && change.kind !== "section.remove") continue;
    if (change.page !== page) continue;
    written = true;
    const old = byId.get(change.section);
    if (change.kind === "section.add") {
      if (old) continue;
      byId.set(change.section, { id: change.section, page, order: change.order, content: change.content, show: change.show, created: entry.time, updated: entry.time, removed: false });
    } else if (change.kind === "section.set") {
      if (!old || old.removed) continue;
      if (change.content && change.content.kind !== old.content.kind) continue;
      if (change.order !== undefined) old.order = change.order;
      if (change.content) old.content = change.content;
      if (change.show) old.show = change.show;
      old.updated = entry.time;
    } else if (old) old.removed = true;
  }
  const live = [...byId.values()].filter((s) => !s.removed).sort(compareSections);
  let sections: Section[] = live.map(toSection);
  if (!written) {
    const strokes = foldStrokes(entries, page, readStroke).strokes;
    if (strokes.length > 0) {
      const times = entries.filter((e) => e.entry.kind === "stroke.add").map((e) => e.entry.time);
      sections = [
        {
          id: IMPLICIT_SECTION,
          page,
          order: IMPLICIT_ORDER,
          kind: "ink",
          ink: { strokeIds: strokes.map((s) => s.id) },
          show: DEFAULT_SHOW,
          created: Math.min(...times),
          updated: Math.max(...times),
          implicit: true,
        },
      ];
    }
  }
  return { sections, written, used: new Set(byId.keys()), skipped };
}

// ---- pages ---------------------------------------------------------------------------------------

export interface PageSummary {
  readonly id: string;
  readonly title: string;
  /** Epoch milliseconds. */
  readonly created: number;
  readonly updated: number;
  /** Visible strokes. */
  readonly strokes: number;
  /** Two devices renamed the page, neither having seen the other's name: both names are kept here. */
  readonly conflict?: { readonly versions: readonly TitleVersion[] };
}

/** One name of a page in a conflict: the entry that wrote it. */
export interface TitleVersion {
  readonly id: string;
  readonly title: string;
  readonly device: string;
  readonly time: number;
}

/** What the page fold needs of an entry: the server keeps these in its index. */
export interface PageRow {
  readonly id: string;
  readonly time: number;
  readonly kind: string;
  readonly page: string | null;
  readonly targets: readonly string[];
  /** The writer, for the last-writer order (page-life.ts); the server's index rows carry them. */
  readonly device?: string;
  readonly seq?: number;
  /** A stroke.add whose stroke is a purged stub: the purge of that stroke (kinds.ts isPurgedStubAdd). */
  readonly stub?: boolean;
}

/** The page an entry's payload names, or null. */
export function pageOfEntry(entry: Entry): string | null {
  const p = entry.payload;
  if (typeof p !== "object" || p === null || Array.isArray(p)) return null;
  const page = (p as Record<string, unknown>).page;
  return typeof page === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(page) ? page : null;
}

/** The rows of entries, as the server's index holds them. */
export function pageRowsOf(entries: readonly LoggedEntry[]): PageRow[] {
  return entries.map(({ entry }) => ({ id: entry.id, time: entry.time, kind: entry.kind, page: pageOfEntry(entry), targets: entryTargets(entry), device: entry.device, seq: entry.seq, ...(isPurgedStubAdd(entry.kind, entry.payload) ? { stub: true } : {}) }));
}

interface PageFold {
  created: number;
  updated: number;
  title: string | null;
  added: Set<string>;
  hidden: Set<string>;
  /** Each stroke's deciding hide or show so far. */
  toggled: Map<string, PageRow>;
  purged: Set<string>;
  heads: Map<string, TitleVersion & { seq: number }>;
  replaced: Set<string>;
  removed: boolean;
  /** Whether some entry of the page is more than the stub of one deleted for good (purge.ts). */
  real: boolean;
}

/** A removed page, for "Recently deleted": its summary and when it was removed. */
export interface RemovedPage extends PageSummary {
  /** Epoch milliseconds: when the deciding remove was written. */
  readonly removed: number;
}

/** Folds rows and the page entries (create and rename) into summaries, newest page first. Pure. */
export function foldPages(options: { rows: readonly PageRow[]; titled: readonly Entry[] }): PageSummary[] {
  return foldPageList(options).pages;
}

/** Every page a log names: the live ones, the removed ones, and the ids of those deleted for good (purge.ts). */
export interface PageList {
  readonly pages: PageSummary[];
  readonly removed: RemovedPage[];
  /** Ids alone, so a device can clear what it keeps of them; nothing else is left to say. */
  readonly purged: string[];
}

/**
 * The live pages and the removed ones, from rows and the page entries: create and rename for the titles, and remove
 * entries for their upto (page-life.ts; a remove not given counts as one without). Newest page first. Pure.
 */
export function foldPageList(options: { rows: readonly PageRow[]; titled: readonly Entry[] }): PageList {
  const lives = pageLives(options.rows, options.titled.filter((e) => isPageMark(e.kind)));
  const byPage = new Map<string, PageFold>();
  const fold = (page: string, time: number): PageFold => {
    let f = byPage.get(page);
    if (!f) byPage.set(page, (f = { created: time, updated: time, title: null, added: new Set(), hidden: new Set(), toggled: new Map(), purged: new Set(), heads: new Map(), replaced: new Set(), removed: false, real: false }));
    return f;
  };
  const titles = new Map<string, Entry>();
  for (const e of options.titled) titles.set(e.id, e);
  for (const row of options.rows) {
    if (row.page === null) continue;
    const f = fold(row.page, row.time);
    if (row.kind !== KIND_PURGED) f.real = true;
    f.created = Math.min(f.created, row.time);
    f.updated = Math.max(f.updated, row.time);
    const prefix = "stroke:" + row.page + "/";
    const ids = row.targets.filter((t) => t.startsWith(prefix));
    if (row.kind === "stroke.add") {
      for (const t of ids) f.added.add(t);
      // A stub is the stroke's purge (kinds.ts isPurgedStubAdd).
      if (row.stub === true) for (const t of ids) (f.purged.add(t), f.hidden.add(t));
    } else if (row.kind === "stroke.hide" || row.kind === "stroke.show") {
      for (const t of ids) {
        const had = f.toggled.get(t);
        if (had !== undefined && writerOrder(had, row) > 0) continue;
        f.toggled.set(t, row);
        if (row.kind === "stroke.hide") f.hidden.add(t);
        else if (!f.purged.has(t)) f.hidden.delete(t);
      }
    } else if (row.kind === KIND_STROKE_PURGE) for (const t of ids) (f.purged.add(t), f.hidden.add(t));
    else if (row.kind === KIND_PAGE_REMOVE) f.removed = lives.get(row.page)?.removed === true;
    else if (row.kind === KIND_PAGE_CREATE || row.kind === KIND_PAGE_RENAME) {
      const e = titles.get(row.id);
      if (e !== undefined) {
        const p = e.payload as { title: string; base?: unknown };
        const base = row.kind === KIND_PAGE_RENAME && Array.isArray(p.base) ? (p.base as string[]) : undefined;
        keepVersion(f.heads, f.replaced, { id: e.id, title: p.title, device: e.device, time: e.time, seq: e.seq }, base);
        if (f.heads.has(e.id)) f.title = p.title;
      }
    }
  }
  const out: PageSummary[] = [];
  const removed: RemovedPage[] = [];
  for (const [id, f] of byPage) {
    let strokes = 0;
    for (const t of f.added) if (!f.hidden.has(t)) strokes += 1;
    const conflict = f.heads.size > 1 ? { conflict: { versions: [...f.heads.values()].sort(byTime).map(({ seq: _seq, ...v }) => v) } } : {};
    const summary: PageSummary = { id, title: f.title ?? id, created: f.created, updated: f.updated, strokes, ...conflict };
    const life = lives.get(id);
    // Deleted for good: in neither list (purge.ts). Stubs alone are the same page to a device whose pull has not reached
    // the purge yet: never a blank note named by its id.
    if (life?.purged === true || !f.real) continue;
    if (life?.removed === true) removed.push({ ...summary, removed: life.removedAt ?? f.updated });
    else out.push(summary);
  }
  const order = (a: PageSummary, b: PageSummary): number => b.created - a.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const purged = [...lives].flatMap(([id, l]) => (l.purged === true ? [id] : [])).sort();
  return { pages: out.sort(order), removed: removed.sort((a, b) => b.removed - a.removed || order(a, b)), purged };
}

/** The names of a page no rename has replaced yet: what a device that renames it now has seen, so its base. */
export function titleHeads(titled: readonly Entry[], page: string): string[] {
  const heads = new Map<string, { id: string; device: string; seq: number }>();
  const replaced = new Set<string>();
  for (const e of titled) {
    if (pageOfEntry(e) !== page || (e.kind !== KIND_PAGE_CREATE && e.kind !== KIND_PAGE_RENAME)) continue;
    const base = (e.payload as { base?: unknown }).base;
    keepVersion(heads, replaced, { id: e.id, device: e.device, seq: e.seq }, e.kind === KIND_PAGE_RENAME && Array.isArray(base) ? (base as string[]) : undefined);
  }
  return [...heads.keys()];
}

/** The pages of a whole log of entries. */
export function foldPagesOf(entries: readonly LoggedEntry[]): PageSummary[] {
  return foldPageListOf(entries).pages;
}

/** The entries foldPageList reads whole: create and rename for titles, remove and restore for the page's life. */
export const isTitledKind = (kind: string): boolean => kind === KIND_PAGE_CREATE || kind === KIND_PAGE_RENAME || isPageMark(kind);

/** The live and removed pages of a whole log of entries. */
export function foldPageListOf(entries: readonly LoggedEntry[]): PageList {
  const rows = pageRowsOf(entries);
  const titled = entries.filter(({ entry }) => isTitledKind(entry.kind) && pageOfEntry(entry) !== null).map((e) => e.entry);
  return foldPageList({ rows, titled });
}

// ---- the hand ------------------------------------------------------------------------------------

/** The last hand.save that reads: the blobs of the hand and of the progress saved with it. */
export interface HandSave {
  readonly hand: string;
  readonly handBytes: number;
  readonly progress?: string;
  readonly progressBytes?: number;
}

/**
 * The hand as it stands: the last save's hand, and the last progress saved (a save without
 * progress leaves the progress before it).
 */
export function foldHand(entries: readonly LoggedEntry[]): HandSave | null {
  let hand: HandSave | null = null;
  let progress: { progress: string; progressBytes: number } | null = null;
  for (const { entry } of entries) {
    if (entry.kind !== KIND_HAND_SAVE) continue;
    try {
      const change = readChange(KIND_HAND_SAVE, entry.payload);
      if (change.kind !== "hand.save") continue;
      hand = { hand: change.hand, handBytes: change.handBytes };
      if (change.progress !== undefined && change.progressBytes !== undefined) progress = { progress: change.progress, progressBytes: change.progressBytes };
    } catch {
      // A save that does not read changes nothing.
    }
  }
  return hand === null ? null : { ...hand, ...(progress ?? {}) };
}
