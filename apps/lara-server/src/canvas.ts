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
  type Canvas,
  type CanvasPortal,
  type CanvasRegion,
  type CanvasView,
  ContractError,
  type ConvertWant,
  cursorAt,
  type Entry,
  foldCanvas,
  type FoldedCanvas,
  foldSettings,
  inkOriginalOf,
  inkPurgeDue,
  isChangeKind,
  isPageId,
  type Json,
  KIND_SETTINGS_SET,
  MAX_PAYLOAD_BYTES,
  payloadBytes,
  type PortalShape,
  originalDays,
  readChange,
  type RegionImage,
  type RegionResult,
  type RegionShape,
  type RegionState,
  type Settings,
  type SettingsPatch,
  DEFAULT_SETTINGS,
} from "lara-delat";
import type { ChangeLog, LocalTurn } from "./changelog.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export type Region = CanvasRegion;
export type Portal = CanvasPortal;
export type { Canvas, FoldedCanvas };
/** The fold is lara-delat's (board.ts), shared with the page inside Zephium. */
export { foldCanvas, foldSettings };

/** A request the canvas refuses; the server answers 400 bad-request with the message. */
export class CanvasInputError extends Error {
  override name = "CanvasInputError";
}

/** A region or portal id that was removed; the server answers 409 removed. */
export class CanvasRemovedError extends Error {
  override name = "CanvasRemovedError";
}

/** What a state change sets; the fields its state carries (see lara-delat's checkStateFields). */
export interface StateChange {
  readonly state: RegionState;
  readonly want?: ConvertWant;
  readonly image?: RegionImage;
  readonly result?: RegionResult;
  readonly error?: string;
  /** With converting: one plain line of how it goes. */
  readonly progress?: string;
  readonly by?: "reader" | "person";
  /** With by "reader": the model that read it. */
  readonly model?: string;
  /** With by "reader": who served the reading, and what it cost in US dollars, when it said. */
  readonly via?: string;
  readonly cost?: number;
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
  setState(page: string, id: string, change: StateChange, options?: { hideStrokes?: boolean; entryId?: string }): Promise<Region | null>;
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

/** stroke.purge is read too: a section whose original ink was removed says so. */
const CANVAS_KINDS = new Set(["canvas.region.set", "canvas.region.remove", "canvas.region.state", "canvas.portal.set", "canvas.portal.remove", "canvas.view.set", "stroke.purge"]);

export function createCanvasStore(options: { log: ChangeLog; now: () => number; newId: () => string }): CanvasStore {
  const { log } = options;
  const checkPage = (page: string): void => {
    if (!isPageId(page)) throw new CanvasInputError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
  };
  const entry = (turn: LocalTurn, kind: string, payload: Record<string, Json>, id?: string): Entry => ({
    id: id ?? options.newId(),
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

  /**
   * The original ink of each converted section past the kept time (settings ink.original, 30 days by default), removed
   * for good by one stroke.purge entry each, which every device folds the same. Done by the Mac when the page is read;
   * the clock is the store's own (options.now), so a test gives it.
   */
  const purgeDue = async (page: string, f: FoldedCanvas): Promise<FoldedCanvas> => {
    const original = inkOriginalOf(await settings());
    const days = originalDays(original);
    if (days === null) return f;
    const now = options.now();
    const due = f.regions.filter((r) => inkPurgeDue(r, original, now));
    if (due.length === 0) return f;
    await log.appendLocal((turn) => due.map((r) => entry(turn, "stroke.purge", { page, ids: [...r.strokeIds], region: r.id, days })));
    return fold(page);
  };

  return {
    async get(page) {
      checkPage(page);
      const f = await purgeDue(page, await fold(page));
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
      const folded = await fold(page);
      // A converted result names the versions the Mac has seen as replaced (board.ts keepVersion): every one it holds.
      const withBase = change.state === "converted" && change.result !== undefined ? { base: [...(folded.heads.get(id) ?? [])] } : {};
      const payload = { page, region: id, ...(change as unknown as Record<string, Json>), ...withBase };
      checked("canvas.region.state", payload);
      const before = folded.regions.find((r) => r.id === id);
      if (before === undefined) return null;
      const hide = opts.hideStrokes === true && before.strokeIds.length > 0;
      // An entry id given by a device: the same change may also arrive by its sync, and the log keeps one.
      await log.appendLocal((turn) => [
        ...(opts.entryId !== undefined && turn.hasId(opts.entryId) ? [] : [entry(turn, "canvas.region.state", payload, opts.entryId)]),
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
