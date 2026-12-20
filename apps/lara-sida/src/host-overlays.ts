/**
 * The host app's own controls drawn over this page (a floating button, say), which the page cannot
 * see in its DOM. A press that begins on one must never draw (touch-rules.ts, keep-out). The best
 * fix is the host's: it keeps the touches on its button, so the web view never gets them. Where it
 * cannot, it may tell the page where its controls are. That optional shape, which no host offers
 * yet, so it is feature-detected:
 *
 *   window.appletHost.overlays(): Promise<{ x: number; y: number; w: number; h: number }[]>
 *     every host control over the page now, each a rect in CSS pixels of this page's viewport
 *     (the space of PointerEvent.clientX and clientY), [] when none;
 *   window "overlayschange" (an Event; a CustomEvent may carry the same array as its detail)
 *     whenever one appears, goes, moves or changes size (rotation, a resize, a split view).
 *
 * The page asks once at start, again on each overlayschange without a usable detail, and on resize.
 * Bad rects (not finite, no area) are dropped, and at most MAX_OVERLAYS are kept.
 */
import type { KeepOutRect } from "./touch-rules.ts";

export const OVERLAYS_EVENT = "overlayschange";
export const MAX_OVERLAYS = 32;

/** The rects a host gave, checked: finite numbers, a positive width and height. Anything else is []. */
export function parseOverlays(v: unknown): KeepOutRect[] {
  if (!Array.isArray(v)) return [];
  const out: KeepOutRect[] = [];
  for (const r of v) {
    if (typeof r !== "object" || r === null) continue;
    const { x, y, w, h } = r as Record<string, unknown>;
    if (typeof x !== "number" || typeof y !== "number" || typeof w !== "number" || typeof h !== "number") continue;
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
    out.push({ x, y, w, h });
    if (out.length === MAX_OVERLAYS) break;
  }
  return out;
}

/** The part of a window this file uses. */
export interface OverlayScope {
  readonly appletHost?: unknown;
  addEventListener(type: string, fn: (e: Event) => void): void;
  removeEventListener(type: string, fn: (e: Event) => void): void;
}

export interface HostOverlays {
  /** The host's controls over the page as last told; [] when the host offers none. */
  rects(): readonly KeepOutRect[];
  /** Whether this host offers overlays() at all. */
  readonly offered: boolean;
  /** Asks the host again (resolves when the answer is in). */
  refresh(): Promise<void>;
  stop(): void;
}

type OverlaysFn = () => Promise<unknown>;

function overlaysOf(scope: OverlayScope): OverlaysFn | null {
  const h = scope.appletHost as { overlays?: unknown } | null | undefined;
  if (typeof h !== "object" || h === null || typeof h.overlays !== "function") return null;
  const fn = h.overlays as (this: unknown) => Promise<unknown>;
  return () => fn.call(h);
}

export function watchHostOverlays(scope: OverlayScope): HostOverlays {
  const ask = overlaysOf(scope);
  let rects: readonly KeepOutRect[] = [];
  if (ask === null) return { rects: () => rects, offered: false, refresh: () => Promise.resolve(), stop: () => undefined };
  // The newest answer wins: an older one that comes back late is dropped.
  let asked = 0;
  const refresh = async (): Promise<void> => {
    const n = ++asked;
    let got: unknown = [];
    try {
      got = await ask();
    } catch {
      // A host that refuses leaves the last answer as it was.
      return;
    }
    if (n === asked) rects = parseOverlays(got);
  };
  const onChange = (e: Event): void => {
    const detail = (e as Event & { detail?: unknown }).detail;
    if (Array.isArray(detail)) {
      asked++;
      rects = parseOverlays(detail);
      return;
    }
    void refresh();
  };
  const onResize = (): void => void refresh();
  scope.addEventListener(OVERLAYS_EVENT, onChange);
  scope.addEventListener("resize", onResize);
  void refresh();
  return {
    rects: () => rects,
    offered: true,
    refresh,
    stop() {
      scope.removeEventListener(OVERLAYS_EVENT, onChange);
      scope.removeEventListener("resize", onResize);
    },
  };
}
