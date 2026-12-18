/**
 * The canvas of a page, folded from the change log: regions, portals and the last view, from
 * "canvas.*" entries (see lara-delat), written by device "mac-page" when the page asks and by any
 * device through sync. Also the person's settings, from "settings.set" entries.
 *
 * Folding, in arrival order:
 * - canvas.region.set makes a region (state "ink") or changes its shape; its state is left as it was;
 * - canvas.region.state changes a live region's state: converting keeps the last result until the
 *   new one comes; converted replaces the result; failed sets the error; any other state clears it;
 * - canvas.region.remove ends a region for good: its id is not used again (as for sections), so a
 *   late entry from another device cannot bring it back;
 * - portals are the same, without a state; the view is the last canvas.view.set.
 * Regions and portals are listed by creation time, then id.
 */
import {
  applySettingsPatch,
  type CanvasRect,
  type CanvasView,
  ContractError,
  type ConvertWant,
  cursorAt,
  DEFAULT_SETTINGS,
  type Entry,
  isChangeKind,
  isPageId,
  type Json,
  KIND_SETTINGS_SET,
  type LassoPoint,
  type LoggedEntry,
  MAX_PAYLOAD_BYTES,
  payloadBytes,
  type PortalFrom,
  type PortalShape,
  type PortalTo,
  readChange,
  type RegionImage,
  type RegionResult,
  type RegionShape,
  type RegionState,
  type Settings,
  type SettingsPatch,
} from "lara-delat";
import type { ChangeLog, LocalTurn } from "./changelog.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export interface Region {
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
  /** Epoch milliseconds, as the writing device gave them. */
  readonly created: number;
  readonly changed: number;
}

export interface Portal {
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
  readonly regions: readonly Region[];
  readonly portals: readonly Portal[];
  readonly view?: CanvasView;
}

export interface FoldedCanvas extends Canvas {
  /** Every region id a set has used on the page, removed ones too. */
  readonly usedRegions: ReadonlySet<string>;
  readonly usedPortals: ReadonlySet<string>;
  readonly skipped: number;
}

/** A request the canvas refuses; the server answers 400 bad-request with the message. */
export class CanvasInputError extends Error {
  override name = "CanvasInputError";
}

/** A region or portal id that was removed; the server answers 409 removed. */
export class CanvasRemovedError extends Error {
  override name = "CanvasRemovedError";
}

interface LiveRegion {
  shape: RegionShape;
  state: RegionState;
  image?: RegionImage;
  result?: RegionResult;
  error?: string;
  created: number;
  changed: number;
  removed: boolean;
}

interface LivePortal {
  shape: PortalShape;
  created: number;
  removed: boolean;
}

const byCreated = (a: { created: number; id: string }, b: { created: number; id: string }): number => a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function toRegion(page: string, r: LiveRegion): Region {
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
    created: r.created,
    changed: r.changed,
  };
}

function toPortal(page: string, p: LivePortal): Portal {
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
        if (old === undefined) regions.set(change.region.id, { shape: change.region, state: "ink", created: t, changed: t, removed: false });
        else if (!old.removed) {
          old.shape = change.region;
          old.changed = t;
        }
        break;
      }
      case "canvas.region.state": {
        const old = regions.get(change.region);
        if (old === undefined || old.removed) break;
        old.state = change.state;
        if (change.image !== undefined) old.image = change.image;
        if (change.state === "converted" && change.result !== undefined) old.result = change.result;
        if (change.state === "ink") {
          delete old.result;
          delete old.image;
        }
        if (change.state === "failed" && change.error !== undefined) old.error = change.error;
        else delete old.error;
        old.changed = t;
        break;
      }
      case "canvas.region.remove": {
        const old = regions.get(change.region);
        if (old !== undefined) old.removed = true;
        else regions.set(change.region, { shape: { id: change.region, rect: { x: 0, y: 0, w: 0, h: 0 }, strokeIds: [] }, state: "ink", created: t, changed: t, removed: true });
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
    usedRegions: new Set(regions.keys()),
    usedPortals: new Set(portals.keys()),
    skipped,
  };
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

/** What a state change sets; the fields its state carries (see lara-delat's checkStateFields). */
export interface StateChange {
  readonly state: RegionState;
  readonly want?: ConvertWant;
  readonly image?: RegionImage;
  readonly result?: RegionResult;
  readonly error?: string;
  readonly by?: "reader" | "person";
}

export interface CanvasStore {
  get(page: string): Promise<Canvas>;
  region(page: string, id: string): Promise<Region | null>;
  /** Makes a region or changes its shape; throws CanvasRemovedError for a removed id. */
  setRegion(page: string, shape: RegionShape): Promise<Region>;
  /** false when the page has no such region. */
  removeRegion(page: string, id: string): Promise<boolean>;
  /**
   * Changes a live region's state; null when there is none. hideStrokes also hides the region's
   * strokes in the same write (the "drop-after-convert" setting).
   */
  setState(page: string, id: string, change: StateChange, options?: { hideStrokes?: boolean }): Promise<Region | null>;
  setPortal(page: string, shape: PortalShape): Promise<Portal>;
  removePortal(page: string, id: string): Promise<boolean>;
  setView(page: string, view: CanvasView): Promise<void>;
  settings(): Promise<Settings>;
  patchSettings(patch: SettingsPatch): Promise<Settings>;
  /** Every region on any page whose state is "converting". */
  converting(): Promise<Region[]>;
  /** Whether a region's image (on any page, now or before) names this blob. */
  hasBlob(key: string): Promise<boolean>;
}

const CANVAS_KINDS = new Set(["canvas.region.set", "canvas.region.remove", "canvas.region.state", "canvas.portal.set", "canvas.portal.remove", "canvas.view.set"]);

export function createCanvasStore(options: { log: ChangeLog; now: () => number; newId: () => string }): CanvasStore {
  const { log } = options;
  const checkPage = (page: string): void => {
    if (!isPageId(page)) throw new CanvasInputError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
  };
  const entry = (turn: LocalTurn, kind: string, payload: Record<string, Json>): Entry => ({
    id: options.newId(),
    device: MAC_PAGE_DEVICE,
    seq: turn.nextSeq(MAC_PAGE_DEVICE),
    time: options.now(),
    kind,
    payload: { v: 1, ...payload, meta: { seen: cursorAt(turn.head) } },
  });
  /** Checks a payload the way every receiver will, so the log holds only entries that read. */
  const checked = (kind: string, payload: Record<string, Json>): void => {
    if (!isChangeKind(kind)) throw new Error("not a change kind: " + kind);
    try {
      readChange(kind, { v: 1, ...payload });
    } catch (e) {
      if (e instanceof ContractError) throw new CanvasInputError(e.message);
      throw e;
    }
    // The log reads back no entry over this, so a larger one would be lost at the next start.
    if (payloadBytes({ v: 1, ...payload, meta: { seen: cursorAt(Number.MAX_SAFE_INTEGER) } }) > MAX_PAYLOAD_BYTES) {
      throw new CanvasInputError("this is larger than one change may be (256 KB); keep less in it");
    }
  };
  // Only the page's canvas entries are read: a page of many strokes costs no more to fold.
  const fold = async (page: string): Promise<FoldedCanvas> => foldCanvas(await log.select((row) => row.page === page && CANVAS_KINDS.has(row.kind)), page);

  // The settings are read again only when a settings entry came: every stroke moves the head,
  // and a stroke write asks for them. The blob keys are kept until the log grows.
  let settingsAt = -1;
  let settingsCache: Settings = DEFAULT_SETTINGS;
  let blobsAt = -1;
  let blobsCache = new Set<string>();

  const settings = async (): Promise<Settings> => {
    const rows = log.rows();
    let last = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i]!.kind === KIND_SETTINGS_SET) {
        last = rows[i]!.at;
        break;
      }
    }
    if (last !== settingsAt) {
      settingsCache = foldSettings(await log.select((row) => row.kind === KIND_SETTINGS_SET));
      settingsAt = last;
    }
    return settingsCache;
  };

  return {
    async get(page) {
      checkPage(page);
      const f = await fold(page);
      return { page, regions: f.regions, portals: f.portals, ...(f.view !== undefined ? { view: f.view } : {}) };
    },
    async region(page, id) {
      checkPage(page);
      return (await fold(page)).regions.find((r) => r.id === id) ?? null;
    },
    async setRegion(page, shape) {
      checkPage(page);
      const payload = { page, region: shape as unknown as Json };
      checked("canvas.region.set", payload);
      const before = await fold(page);
      if (before.usedRegions.has(shape.id) && !before.regions.some((r) => r.id === shape.id)) throw new CanvasRemovedError("the region " + shape.id + " was removed; a removed id is not used again");
      await log.appendLocal((turn) => [entry(turn, "canvas.region.set", payload)]);
      return (await fold(page)).regions.find((r) => r.id === shape.id)!;
    },
    async removeRegion(page, id) {
      checkPage(page);
      if (!(await fold(page)).regions.some((r) => r.id === id)) return false;
      await log.appendLocal((turn) => [entry(turn, "canvas.region.remove", { page, region: id })]);
      return true;
    },
    async setState(page, id, change, opts = {}) {
      checkPage(page);
      const payload = { page, region: id, ...(change as unknown as Record<string, Json>) };
      checked("canvas.region.state", payload);
      const before = (await fold(page)).regions.find((r) => r.id === id);
      if (before === undefined) return null;
      const hide = opts.hideStrokes === true && before.strokeIds.length > 0;
      await log.appendLocal((turn) => [
        entry(turn, "canvas.region.state", payload),
        ...(hide ? [entry(turn, "stroke.hide", { page, ids: [...before.strokeIds] })] : []),
      ]);
      return (await fold(page)).regions.find((r) => r.id === id) ?? null;
    },
    async setPortal(page, shape) {
      checkPage(page);
      const payload = { page, portal: shape as unknown as Json };
      checked("canvas.portal.set", payload);
      const before = await fold(page);
      if (before.usedPortals.has(shape.id) && !before.portals.some((p) => p.id === shape.id)) throw new CanvasRemovedError("the portal " + shape.id + " was removed; a removed id is not used again");
      await log.appendLocal((turn) => [entry(turn, "canvas.portal.set", payload)]);
      return (await fold(page)).portals.find((p) => p.id === shape.id)!;
    },
    async removePortal(page, id) {
      checkPage(page);
      if (!(await fold(page)).portals.some((p) => p.id === id)) return false;
      await log.appendLocal((turn) => [entry(turn, "canvas.portal.remove", { page, portal: id })]);
      return true;
    },
    async setView(page, view) {
      checkPage(page);
      const payload = { page, view: view as unknown as Json };
      checked("canvas.view.set", payload);
      await log.appendLocal((turn) => [entry(turn, "canvas.view.set", payload)]);
    },
    settings,
    async patchSettings(patch) {
      const payload = { patch: patch as unknown as Json };
      checked("settings.set", payload);
      await log.appendLocal((turn) => [entry(turn, "settings.set", payload)]);
      return settings();
    },
    async converting() {
      const pages = new Set(log.rows().filter((r) => CANVAS_KINDS.has(r.kind) && r.page !== null).map((r) => r.page as string));
      const out: Region[] = [];
      for (const page of pages) out.push(...(await fold(page)).regions.filter((r) => r.state === "converting"));
      return out;
    },
    async hasBlob(key) {
      const head = log.head();
      if (head !== blobsAt) {
        const next = new Set<string>();
        for (const { entry: e } of await log.select((row) => row.kind === "canvas.region.state")) {
          try {
            const change = readChange("canvas.region.state", e.payload);
            if (change.kind === "canvas.region.state" && change.image !== undefined) next.add(change.image.blob);
          } catch {
            // An entry that does not read names no blob.
          }
        }
        blobsCache = next;
        blobsAt = head;
      }
      return blobsCache.has(key);
    },
  };
}
