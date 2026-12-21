/**
 * How the person writes, one setting for every device: the pen (tip, width, pressure curve,
 * steadiness, drawing ahead; pen-profile.ts) and "I write in all caps". Synced like the paper for
 * new pages: kept in the Mac's settings (lara-delat Settings.writing), with "Only on this device" to
 * keep a device's own (under WRITING_HERE_KEY), and "Use everywhere" to share it again.
 *
 * The sizes of the eraser and the pen (in points, tool-sizes.ts), the eraser's way (precise or
 * whole strokes) and the kind the Select bar converts to at once (convert-direct.ts) ride in the same setting, so a size dragged in training or in the notebook is the
 * one every device uses. An older setting's `eraser` (its size in points) is read when there is no
 * toolSizes, so nothing kept is lost.
 *
 * Training ("My hand" › Pen and tip) and the notebook (≡ › More › Pen) read and write the same
 * setting, through the same view (hand-try-view.ts mountPen). Before a device has the setting, what
 * it kept on its own before (the pen under "lara-pen-profile", all caps under "hand.allCaps") is used.
 */
import { ALL_CAPS_KEY } from "./hand-caps.ts";
import { DEFAULT_PEN, parsePenProfile, PEN_PROFILE_KEY, type PenProfile } from "./pen-profile.ts";
import { ERASER_SIZE, parseEraserMode, parseEraserSize, ptOfPx, type EraserMode, type ToolSizes } from "./tool-sizes.ts";
import type { Want } from "./canvas-api.ts";
import { parseConvertKind } from "./convert-direct.ts";

export interface Writing {
  readonly pen: PenProfile;
  readonly allCaps: boolean;
  /** The eraser's and the pen's sizes in points (tool-sizes.ts); the pen's is its profile's width. */
  readonly toolSizes: ToolSizes;
  /** The eraser's way (tool-sizes.ts); precise unless chosen. */
  readonly eraserMode: EraserMode;
  /** The kind the Select bar converts to at once (convert-direct.ts): the last one chosen; absent until one is. */
  readonly convertKind?: Want;
}

export const DEFAULT_WRITING: Writing = withPen(DEFAULT_PEN, false);

/** A writing setting with this pen and all caps, the eraser as it starts. */
function withPen(pen: PenProfile, allCaps: boolean): Writing {
  return { pen, allCaps, toolSizes: { eraser: ERASER_SIZE.start, pen: ptOfPx(pen.width) }, eraserMode: "precise" };
}

/** This device's own writing setting, when it keeps one ("Only on this device"). */
export const WRITING_HERE_KEY = "lara.writing.thisDevice";
/** The shared setting as this device last heard it, so a page shows it before the Mac answers. */
export const WRITING_SHARED_KEY = "lara.writing.shared";

export function parseWriting(value: unknown): Writing {
  let v = value;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return DEFAULT_WRITING;
    }
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return DEFAULT_WRITING;
  const o = v as Record<string, unknown>;
  const pen = parsePenProfile(o.pen);
  const kind = parseConvertKind(o.convertKind);
  return { pen, allCaps: o.allCaps === true, toolSizes: { eraser: parseEraserSize(o.toolSizes, o.eraser), pen: ptOfPx(pen.width) }, eraserMode: parseEraserMode(o.eraserMode, o.eraser), ...(kind !== null ? { convertKind: kind } : {}) };
}

/** The setting as the Mac keeps it: a small JSON object. */
export function writingPart(w: Writing): { pen: PenProfile; allCaps: boolean; toolSizes: ToolSizes; eraserMode: EraserMode; convertKind?: Want } {
  return { pen: { ...w.pen }, allCaps: w.allCaps, toolSizes: { eraser: w.toolSizes.eraser, pen: ptOfPx(w.pen.width) }, eraserMode: w.eraserMode, ...(w.convertKind !== undefined ? { convertKind: w.convertKind } : {}) };
}

export interface LocalStore {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
}

const isObject = (v: unknown): boolean => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The setting this device writes with: its own when it keeps one, else the shared one, else what
 * it kept before there was a shared one, else the app's.
 */
export function effectiveWriting(shared: unknown, local: LocalStore): { readonly writing: Writing; readonly here: boolean } {
  const here = local.get(WRITING_HERE_KEY);
  if (here !== null) return { writing: parseWriting(here), here: true };
  if (isObject(shared)) return { writing: parseWriting(shared), here: false };
  const cached = local.get(WRITING_SHARED_KEY);
  if (cached !== null) return { writing: parseWriting(cached), here: false };
  const pen = local.get(PEN_PROFILE_KEY);
  return { writing: withPen(pen === null ? DEFAULT_PEN : parsePenProfile(pen), local.get(ALL_CAPS_KEY) === "true"), here: false };
}

export interface WritingSaid {
  readonly words: string;
  /** The one quiet offer after a change. */
  readonly offer: "only-here" | "everywhere" | null;
}

export interface WritingDeps {
  readonly local: LocalStore;
  /** The shared part as the page knows it now (the settings it loaded), undefined when it knows none. */
  shared(): unknown;
  /** Asks the Mac to keep the shared part (null forgets it); true when it did. */
  putShared(part: ReturnType<typeof writingPart> | null): Promise<boolean>;
}

export interface WritingStore {
  now(): Writing;
  /** True while this device keeps its own. */
  here(): boolean;
  set(next: Writing): Promise<WritingSaid>;
  onlyHere(): Promise<WritingSaid>;
  everywhere(): Promise<WritingSaid>;
}

export const SAVED_EVERYWHERE = "Saved for all your devices.";
export const SAVED_HERE = "Kept on this device only. Your other devices keep the one before.";
export const SAVED_HERE_STILL = "Kept on this device, which keeps its own.";
export const MAC_DID_NOT_KEEP = "Kept on this device only: your Mac did not keep it.";

export function createWritingStore(deps: WritingDeps): WritingStore {
  /** The shared part before the last change made here, for "Only on this device" to put back. */
  let before: unknown = undefined;
  const cache = (w: Writing | null): void => deps.local.set(WRITING_SHARED_KEY, w === null ? null : JSON.stringify(writingPart(w)));
  const now = (): Writing => effectiveWriting(deps.shared(), deps.local).writing;
  return {
    now,
    here: () => deps.local.get(WRITING_HERE_KEY) !== null,
    async set(next) {
      if (deps.local.get(WRITING_HERE_KEY) !== null) {
        deps.local.set(WRITING_HERE_KEY, JSON.stringify(writingPart(next)));
        return { words: SAVED_HERE_STILL, offer: "everywhere" };
      }
      const shared = deps.shared();
      before = isObject(shared) ? shared : null;
      cache(next);
      if (await deps.putShared(writingPart(next))) return { words: SAVED_EVERYWHERE, offer: "only-here" };
      // The Mac did not keep it: this device keeps it as its own, and says so.
      deps.local.set(WRITING_HERE_KEY, JSON.stringify(writingPart(next)));
      cache(before === null || before === undefined ? null : parseWriting(before));
      return { words: MAC_DID_NOT_KEEP, offer: "everywhere" };
    },
    async onlyHere() {
      const mine = now();
      deps.local.set(WRITING_HERE_KEY, JSON.stringify(writingPart(mine)));
      if (before !== undefined) {
        const back = before === null ? null : writingPart(parseWriting(before));
        cache(back === null ? null : parseWriting(back));
        await deps.putShared(back);
        before = undefined;
      }
      return { words: SAVED_HERE, offer: "everywhere" };
    },
    async everywhere() {
      const mine = now();
      deps.local.set(WRITING_HERE_KEY, null);
      cache(mine);
      if (await deps.putShared(writingPart(mine))) return { words: SAVED_EVERYWHERE, offer: null };
      deps.local.set(WRITING_HERE_KEY, JSON.stringify(writingPart(mine)));
      return { words: MAC_DID_NOT_KEEP, offer: "everywhere" };
    },
  };
}

/** localStorage as a LocalStore; a device with no room keeps nothing and says nothing. */
export const browserLocal = (): LocalStore => ({
  get(key) {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (value === null) globalThis.localStorage?.removeItem(key);
      else globalThis.localStorage?.setItem(key, value);
    } catch {
      // No room: the setting holds for this page only.
    }
  },
});
