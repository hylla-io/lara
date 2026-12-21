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
  inkCapOf,
  inkHeldBack,
  inkKept,
  type KeepPlan,
  keepPlan,
  keptSince,
  KIND_PAGE_RESTORE,
  type KeptSection,
  isChangeKind,
  isPageId,
  type Json,
  KIND_SETTINGS_SET,
  MAX_PAYLOAD_BYTES,
  payloadBytes,
  type PortalShape,
  readChange,
  type RegionImage,
  type RegionResult,
  type RegionShape,
  type RegionState,
  type Settings,
  type SettingsPatch,
  DEFAULT_SETTINGS,
  type InkCap,
  type InkOriginal,
  capBytes,
  erasedGroups,
  isPageMark,
  LARA_FORMAT,
  isPagePurged,
  isPageRemoved,
  originalDays,
} from "lara-delat";
import type { ChangeLog, IndexRow, LocalTurn } from "./changelog.ts";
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
   * Changes a live region's state; null when there is none. A converted region keeps its ink: removing it is the kept-ink
   * sweep's (sweepInk), by Settings › Storage.
   */
  setState(page: string, id: string, change: StateChange, options?: { entryId?: string }): Promise<Region | null>;
  setPortal(page: string, shape: PortalShape): Promise<Portal>;
  removePortal(page: string, id: string): Promise<boolean>;
  setView(page: string, view: CanvasView): Promise<void>;
  settings(): Promise<Settings>;
  patchSettings(patch: SettingsPatch): Promise<Settings>;
  /** Every region on any page whose state is "converting". */
  converting(): Promise<Region[]>;
  /** Whether a region's image (on any page, now or before) names this blob. */
  hasBlob(key: string): Promise<boolean>;
  /**
   * Removes for good the kept original ink that is due, on every page: past the kept time, then, while the rest is over
   * "Keep at most", the oldest not pinned (lara-delat keepPlan). One stroke.purge for each section. The Mac alone does
   * this: when a page is opened, and once a day. Resolves how many sections lost their ink.
   */
  sweepInk(): Promise<number>;
  /** The kept ink now, by the same plan: its size, the pinned part, and when the next goes. */
  keptInk(): Promise<KeepPlan & { readonly cap: ReturnType<typeof inkCapOf>; readonly original: ReturnType<typeof inkOriginalOf> }>;
  /** The strokes of a page that a converted section keeps out of sight, by stroke id: the section's id. */
  heldInk(page: string): Promise<Map<string, string>>;
  /** What the kept-ink choices given would remove now (the rest as set): asked before a choice that keeps less is made. */
  purgePreview(choice: { readonly original?: InkOriginal; readonly cap?: InkCap }): Promise<{ readonly sections: number; readonly bytes: number }>;
}

/** No kept ink is removed this soon after the server starts: a clock or a setting that is wrong can still be seen to. */
export const PURGE_AFTER_START_MS = 10 * 60_000;
/** A setting that keeps less ink waits this long, from when the Mac first saw it, before the sweep uses it. */
export const SETTING_HOLD_MS = 86_400_000;
/** How often one sweep plans again when an entry lands between its plan and its write; then it leaves the ink for the next. */
const SWEEP_TRIES = 5;

/** The choice that keeps more of two: the longer kept time, the larger cap ("forever" and "none" keep the most). */
export function looserOriginal(a: InkOriginal, b: InkOriginal): InkOriginal {
  const da = originalDays(a);
  const db = originalDays(b);
  return da === null ? a : db === null ? b : da >= db ? a : b;
}
export function looserCap(a: InkCap, b: InkCap): InkCap {
  const ba = capBytes(a);
  const bb = capBytes(b);
  return ba === null ? a : bb === null ? b : ba >= bb ? a : b;
}

/** stroke.purge is read too: a section whose original ink was removed says so. */
const CANVAS_KINDS = new Set(["canvas.region.set", "canvas.region.remove", "canvas.region.state", "canvas.portal.set", "canvas.portal.remove", "canvas.view.set", "stroke.purge"]);

export function createCanvasStore(options: {
  log: ChangeLog;
  now: () => number;
  newId: () => string;
  /** A stroke's bytes as the log holds them (its add's line); given in tests to stand for large ink. */
  inkBytes?: (row: IndexRow) => number;
  /** Whether the Mac holds a picture's bytes: a section kept as a picture keeps its ink until it does. */
  blobHeld?: (key: string) => boolean;
  /**
   * The sweep's guards (see sweepInk): no purge in the first afterStartMs after this store is made, and a setting that
   * keeps less is used only holdMs after this server first saw it (until then, the looser of it and the one before).
   */
  guard?: { readonly afterStartMs?: number; readonly holdMs?: number };
}): CanvasStore {
  const inkBytes = options.inkBytes ?? ((row: IndexRow) => row.bytes);
  const { log } = options;
  const startedAt = options.now();
  const afterStartMs = options.guard?.afterStartMs ?? PURGE_AFTER_START_MS;
  const holdMs = options.guard?.holdMs ?? SETTING_HOLD_MS;
  /** When this server first saw each settings entry (by its position); those in the log at the start, at the start. */
  const settingsSeen = new Map<number, number>();
  let seenUpTo = 0;
  const noteSettingsSeen = (): void => {
    const rows = log.rows();
    const t = options.now();
    for (let i = rows.length - 1; i >= 0 && rows[i]!.at > seenUpTo; i--) if (rows[i]!.kind === KIND_SETTINGS_SET && !settingsSeen.has(rows[i]!.at)) settingsSeen.set(rows[i]!.at, t);
    seenUpTo = rows.at(-1)?.at ?? 0;
  };
  noteSettingsSeen();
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

  /**
   * A change to something a page does not hold: on a page deleted for good it goes to the log's own refusal, which keeps
   * it in the safety copy (page-guard.ts); on any other page nothing is written.
   */
  const lateOn = async (page: string, kind: string, payload: Record<string, Json>): Promise<void> => {
    if (isPagePurged(log.rows(), page)) await log.appendLocal((turn) => [entry(turn, kind, payload)]);
  };

  const settings = async (): Promise<Settings> => {
    noteSettingsSeen();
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
   * Every page's kept original ink (lara-delat inkKept), with its bytes as the log holds its strokes: read again only
   * when the log has grown. The bytes of a stroke are the length of its first add's line.
   */
  let keptAt = -1;
  let keptCache: { kept: KeptSection[]; strokes: Map<string, readonly string[]> } = { kept: [], strokes: new Map() };
  /** Each page's kept sections, folded again only when the page's canvas entries changed. */
  const keptByPage = new Map<string, { at: number; regions: readonly Region[] }>();
  const kept = async (): Promise<typeof keptCache> => {
    const head = log.head();
    if (head === keptAt) return keptCache;
    const rows = log.rows();
    const lastAt = new Map<string, number>();
    const bytes = new Map<string, number>();
    // A device's clock may be behind: a section's converted time counts from no earlier than the newest time the Mac
    // itself had written before that result arrived (its arrival is later than that), so a wrong clock never ages ink.
    const floors = new Map<number, number>();
    /** Each page's last restore, by the same floor: a restore gives its kept ink the full time again (keptSince). */
    const restored = new Map<string, number>();
    /** Each stroke's last show, by the same floor: ink shown again after it was erased has the full time again too. */
    const shown = new Map<string, number>();
    const inkRows = new Map<string, IndexRow[]>();
    let macTime = 0;
    for (const r of rows) {
      if (r.page !== null && r.kind.startsWith("stroke.")) {
        const list = inkRows.get(r.page);
        if (list === undefined) inkRows.set(r.page, [r]);
        else list.push(r);
      }
      if (r.kind === "stroke.show") for (const t of r.targets) shown.set(t, Math.max(shown.get(t) ?? 0, r.time, macTime));
      if (r.kind === KIND_PAGE_RESTORE && r.page !== null) restored.set(r.page, Math.max(restored.get(r.page) ?? 0, r.time, macTime));
      if (r.page !== null && CANVAS_KINDS.has(r.kind)) lastAt.set(r.page, r.at);
      if (r.kind === "stroke.add") for (const t of r.targets) if (!bytes.has(t)) bytes.set(t, inkBytes(r));
      if (r.kind === "canvas.region.state" && r.time < macTime) floors.set(r.at, macTime);
      if (r.device === MAC_PAGE_DEVICE && r.time > macTime) macTime = r.time;
    }
    // A page in the trash can be restored: its kept ink waits until it is (lara-delat page-life.ts).
    const marks = (await log.select((r) => r.page !== null && isPageMark(r.kind))).map((x) => x.entry);
    const out: KeptSection[] = [];
    const strokes = new Map<string, readonly string[]>();
    for (const [page, at] of [...lastAt].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      let had = keptByPage.get(page);
      if (had === undefined || had.at !== at) {
        const list = await log.select((row) => row.page === page && CANVAS_KINDS.has(row.kind));
        const fair = list.map((x) => (floors.has(x.at) ? { at: x.at, entry: { ...x.entry, time: floors.get(x.at)! } } : x));
        keptByPage.set(page, (had = { at, regions: foldCanvas(fair, page).regions.filter((r) => inkKept(r)) }));
      }
      if (marks.length > 0 && isPageRemoved(rows, marks, page)) continue;
      if (had.regions.length === 0) continue;
      // Ink rubbed out or undone is never kept original ink: it stays, Undo and Erased ink offer it back, and it counts
      // there and not here (storage.ts erasedInkSize). It goes only with a note deleted for good.
      const erased = new Set(erasedGroups(inkRows.get(page) ?? [], page).flatMap((g) => g.ids));
      for (const r of had.regions) {
        const ids = r.strokeIds.filter((id) => !erased.has(id));
        if (ids.length === 0 && r.strokeIds.length > 0) continue;
        // A picture is drawn from its ink until the Mac holds the picture itself.
        if (r.result?.kind === "image" && (r.image === undefined || (options.blobHeld !== undefined && !options.blobHeld(r.image.blob)))) continue;
        let n = 0;
        let since = keptSince({ converted: r.converted!, reconverted: r.reconverted, restored: restored.get(page) });
        for (const id of ids) {
          n += bytes.get("stroke:" + page + "/" + id) ?? 0;
          since = Math.max(since, shown.get("stroke:" + page + "/" + id) ?? 0);
        }
        out.push({ page, region: r.id, converted: r.converted!, since, bytes: n, pinned: r.keepInk === true });
        strokes.set(page + "/" + r.id, ids);
      }
    }
    keptCache = { kept: out, strokes };
    keptAt = head;
    return keptCache;
  };
  /** The rules the sweep uses: the settings, except that one keeping less waits holdMs from when it was first seen. */
  const rules = async (s: Settings): Promise<{ original: InkOriginal; cap: InkCap }> => {
    noteSettingsSeen();
    const now = options.now();
    const before = foldSettings(await log.select((row) => row.kind === KIND_SETTINGS_SET && (settingsSeen.get(row.at) ?? now) <= now - holdMs));
    return { original: looserOriginal(inkOriginalOf(s), inkOriginalOf(before)), cap: looserCap(inkCapOf(s), inkCapOf(before)) };
  };
  const plan = async (): Promise<{ plan: KeepPlan; strokes: Map<string, readonly string[]>; s: Settings }> => {
    const s = await settings();
    const k = await kept();
    return { plan: keepPlan(k.kept, await rules(s), options.now()), strokes: k.strokes, s };
  };
  // One sweep at a time: a page opened during the daily sweep waits for it, and never writes a purge twice.
  let sweeping: Promise<number> | null = null;
  const sweepInk = (): Promise<number> =>
    // Outside the one-at-a-time promise: a run that ended before its first await would never let go of it.
    options.now() - startedAt < afterStartMs || log.format() > LARA_FORMAT
      ? Promise.resolve(0)
      : (sweeping ??= (async () => {
      try {
        for (let tries = 0; tries < SWEEP_TRIES; tries++) {
          const head = log.head();
          const { plan: p, strokes } = await plan();
          if (p.due.length === 0) return 0;
          let written = false;
          await log.appendLocal((turn) => {
            // What landed since the plan was made (Keep this ink, a page deleted, a longer kept time) may change it: planned again.
            if (turn.head !== head) return [];
            written = true;
            return p.due.map((d) => entry(turn, "stroke.purge", { page: d.page, ids: [...(strokes.get(d.page + "/" + d.region) ?? [])], region: d.region, days: d.days, ...(d.why === "size" ? { why: "size" } : {}) }));
          });
          if (written) return p.due.length;
        }
        // Written on all the while: the ink is kept until the next sweep.
        return 0;
      } finally {
        sweeping = null;
      }
    })());

  return {
    async get(page) {
      checkPage(page);
      // The Mac decides what kept ink goes, when a page is opened (and once a day): what is due goes before it is read.
      await sweepInk();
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
      if (!(await fold(page)).regions.some((r) => r.id === id)) return await lateOn(page, "canvas.region.remove", { page, region: id }), false;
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
      if (before === undefined) return await lateOn(page, "canvas.region.state", payload), null;
      // An entry id given by a device: the same change may also arrive by its sync, and the log keeps one.
      await log.appendLocal((turn) => [
        ...(opts.entryId !== undefined && turn.hasId(opts.entryId) ? [] : [entry(turn, "canvas.region.state", payload, opts.entryId)]),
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
      if (!(await fold(page)).portals.some((p) => p.id === id)) return await lateOn(page, "canvas.portal.remove", { page, portal: id }), false;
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
    sweepInk,
    async purgePreview(choice) {
      const s = await settings();
      const k = await kept();
      const p = keepPlan(k.kept, { original: choice.original ?? inkOriginalOf(s), cap: choice.cap ?? inkCapOf(s) }, options.now());
      const size = new Map(k.kept.map((x) => [x.page + "/" + x.region, x.bytes]));
      return { sections: p.due.length, bytes: p.due.reduce((n, d) => n + (size.get(d.page + "/" + d.region) ?? 0), 0) };
    },
    async keptInk() {
      const { plan: p, s } = await plan();
      return { ...p, cap: inkCapOf(s), original: inkOriginalOf(s) };
    },
    async heldInk(page) {
      checkPage(page);
      const out = new Map<string, string>();
      for (const r of (await fold(page)).regions) if (inkHeldBack(r)) for (const id of r.strokeIds) out.set(id, r.id);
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
