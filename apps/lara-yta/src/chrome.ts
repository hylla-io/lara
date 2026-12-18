/**
 * The page's chrome as a state machine. In zen mode the canvas has the whole screen and one
 * small round menu button, the three-line sign, sits in a corner; the person may drag it to
 * any corner, where it snaps and stays. In standard mode a normal toolbar shows.
 */

export const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
export type Corner = (typeof CORNERS)[number];

export type ChromeMode = "zen" | "standard";

export interface ChromeState {
  readonly mode: ChromeMode;
  /** Whether the tools and navigation panel shows. */
  readonly open: boolean;
  readonly corner: Corner;
  /** A press on the menu button in progress, in screen pixels. */
  readonly drag: { readonly startX: number; readonly startY: number; readonly x: number; readonly y: number; readonly moved: boolean } | null;
}

export const INITIAL_CHROME: ChromeState = { mode: "zen", open: false, corner: "top-left", drag: null };

/** The button's side, in CSS pixels: big enough for a finger. */
export const BUTTON_SIZE = 44;
/** Room between the button and the screen's (safe) edge. */
export const BUTTON_MARGIN = 12;
/** A press that moves less than this is a tap. */
export const DRAG_SLOP = 8;

export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

export type ChromeEvent =
  | { readonly type: "press"; readonly x: number; readonly y: number }
  | { readonly type: "drag"; readonly x: number; readonly y: number }
  | { readonly type: "release"; readonly x: number; readonly y: number; readonly viewport: Viewport }
  /** A click with no press before it: Enter or Space on the focused button. */
  | { readonly type: "activate" }
  | { readonly type: "escape" }
  | { readonly type: "cancel" }
  | { readonly type: "mode"; readonly mode: ChromeMode };

/** The corner nearest a screen point. */
export function nearestCorner(x: number, y: number, viewport: Viewport): Corner {
  const right = x > viewport.width / 2;
  const bottom = y > viewport.height / 2;
  return bottom ? (right ? "bottom-right" : "bottom-left") : right ? "top-right" : "top-left";
}

export function chromeStep(s: ChromeState, e: ChromeEvent): ChromeState {
  switch (e.type) {
    case "press":
      return { ...s, drag: { startX: e.x, startY: e.y, x: e.x, y: e.y, moved: false } };
    case "drag": {
      if (!s.drag) return s;
      const moved = s.drag.moved || Math.hypot(e.x - s.drag.startX, e.y - s.drag.startY) >= DRAG_SLOP;
      return { ...s, drag: { ...s.drag, x: e.x, y: e.y, moved } };
    }
    case "release": {
      if (!s.drag) return s;
      if (s.drag.moved) return { ...s, drag: null, corner: nearestCorner(e.x, e.y, e.viewport) };
      return { ...s, drag: null, open: !s.open };
    }
    case "activate":
      return s.drag ? s : { ...s, open: !s.open };
    case "escape":
      return { ...s, open: false, drag: null };
    case "cancel":
      return { ...s, drag: null };
    case "mode":
      return { ...s, mode: e.mode, open: false, drag: null };
  }
}

/**
 * Where the button's top-left corner goes: in its corner, inside the safe area, so it never sits
 * under a notch, a rounded corner or the home indicator. While dragged it follows the finger,
 * kept on the screen.
 */
export function buttonPosition(s: ChromeState, viewport: Viewport, insets: Insets): { x: number; y: number } {
  const size = BUTTON_SIZE;
  const minX = insets.left + BUTTON_MARGIN;
  const minY = insets.top + BUTTON_MARGIN;
  const maxX = Math.max(minX, viewport.width - insets.right - BUTTON_MARGIN - size);
  const maxY = Math.max(minY, viewport.height - insets.bottom - BUTTON_MARGIN - size);
  if (s.drag?.moved) {
    return {
      x: Math.min(maxX, Math.max(minX, s.drag.x - size / 2)),
      y: Math.min(maxY, Math.max(minY, s.drag.y - size / 2)),
    };
  }
  return {
    x: s.corner.endsWith("left") ? minX : maxX,
    y: s.corner.startsWith("top") ? minY : maxY,
  };
}

/** What is remembered between visits: the mode and the corner. */
export function saveChrome(s: ChromeState): string {
  return JSON.stringify({ mode: s.mode, corner: s.corner });
}

/** Reads what saveChrome wrote; anything else gives the first-visit state. */
export function loadChrome(text: string | null): ChromeState {
  if (text === null) return INITIAL_CHROME;
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v !== "object" || v === null) return INITIAL_CHROME;
    const o = v as Record<string, unknown>;
    const mode: ChromeMode = o.mode === "standard" ? "standard" : "zen";
    const corner = (CORNERS as readonly unknown[]).includes(o.corner) ? (o.corner as Corner) : INITIAL_CHROME.corner;
    return { ...INITIAL_CHROME, mode, corner };
  } catch {
    return INITIAL_CHROME;
  }
}
