/**
 * What the Pen and the Eraser offer, one module for every place they open: the notebook's pill
 * (pill-pops.ts), ≡ › More › Pen and "My hand" › Pen and tip (hand-try-view.ts mountPen), and the
 * training walk's tool cluster (hand-walk-tools.ts). So a tip, a width and an eraser look and answer
 * the same wherever they are met.
 * - The pen: its width dragged in points (size-slider.ts) beside its three tips, each its own icon,
 *   its name and a short line written with it (tip-icons.ts); the chosen one is framed and ticked,
 *   never marked by colour alone. A host adds its own rows below the tips (colour, steadiness…).
 * - The eraser: its size dragged in points beside its two ways, precise or whole strokes (erase.ts).
 */
import { canvasIcon } from "./canvas-icons.ts";
import { el } from "./dom.ts";
import { PEN_TIPS, PEN_WIDTH, type PenProfile, type PenTip, TIP_WORDS } from "./pen-profile.ts";
import { mountSizeSlider } from "./size-slider.ts";
import { tipIcon, tipSample } from "./tip-icons.ts";
import { ERASER_MODE_NOTES, ERASER_MODE_WORDS, ERASER_MODES, ERASER_SIZE, type EraserMode, PEN_SIZE, ptOfPx, pxOfPt } from "./tool-sizes.ts";

export interface Panel {
  readonly element: HTMLElement;
  /** Shows what the host holds now. */
  paint(): void;
}

export interface PenPanelHost {
  pen(): PenProfile;
  /** A new tip or width; `done` once a drag is let go or a tip chosen (then it is kept). */
  setPen(p: PenProfile, done: boolean): void;
  /** A pen line of this many points on the glass, in CSS pixels (a host may widen it); points as pixels unless given. */
  linePx?(pt: number): number;
}

/** A width in points as the pen profile keeps it: CSS pixels, to a tenth, in its range. */
const widthPx = (pt: number): number => Math.min(PEN_WIDTH.max, Math.max(PEN_WIDTH.min, Math.round(pxOfPt(pt) * 10) / 10));

/** The pen's panel: Line thickness (dragged, in points) beside Tip; `extra` rows sit under the tips. */
export function penPanel(id: string, host: PenPanelHost, extra: readonly HTMLElement[] = []): Panel {
  const tips = PEN_TIPS.map((tip) => {
    const b = el("button", { class: "tip", attrs: { type: "button", "data-tip": tip, "aria-pressed": "false" } }, [tipIcon(tip), el("span", { class: "tip-name", text: TIP_WORDS[tip] }), el("span", { class: "tip-line", attrs: { "aria-hidden": "true" } }), canvasIcon("check", true)]);
    b.addEventListener("click", () => {
      host.setPen({ ...host.pen(), tip }, true);
      paint();
    });
    return b;
  });
  const paintSamples = (): void => {
    const p = host.pen();
    for (const b of tips) b.querySelector(".tip-line")!.replaceChildren(tipSample(b.dataset.tip as PenTip, p));
  };
  const setWidth = (v: number, done: boolean): void => {
    host.setPen({ ...host.pen(), width: widthPx(v) }, done);
    paintSamples();
  };
  const width = mountSizeSlider({
    id,
    // "Line thickness", not "Width": the walk's pen also has a Writing size, and two "sizes" side by side read as one.
    label: "Line thickness",
    range: PEN_SIZE,
    kind: "pen",
    value: () => ptOfPx(host.pen().width),
    input: (v) => setWidth(v, false),
    change: (v) => setWidth(v, true),
    px: (v) => (host.linePx ? host.linePx(v) : pxOfPt(v)),
  });
  const paint = (): void => {
    const p = host.pen();
    for (const b of tips) b.setAttribute("aria-pressed", String(b.dataset.tip === p.tip));
    width.paint();
    paintSamples();
  };
  const element = el("div", { class: "tool-panel pen-panel" }, [width.element, el("div", { class: "pop-col" }, [el("div", { class: "tips", attrs: { role: "group", "aria-label": "Tip" } }, tips), ...extra])]);
  paint();
  return { element, paint };
}

export interface EraserPanelHost {
  size(): number;
  setSize(v: number, done: boolean): void;
  mode(): EraserMode;
  setMode(m: EraserMode): void;
}

/** The eraser's panel: Size (dragged, in points, its ring shown for real) beside its two ways. */
export function eraserPanel(id: string, host: EraserPanelHost, extra: readonly HTMLElement[] = [], className = ""): Panel {
  const size = mountSizeSlider({ id, label: "Size", range: ERASER_SIZE, kind: "eraser", className, value: host.size, input: (v) => host.setSize(v, false), change: (v) => host.setSize(v, true), px: pxOfPt });
  const modes = ERASER_MODES.map((m) => {
    const b = el("button", { class: "tip", attrs: { type: "button", "data-eraser-mode": m, "aria-pressed": "false" } }, [el("span", { class: "tip-name" }, [el("b", { text: ERASER_MODE_WORDS[m] }), el("span", { class: "small muted", text: ERASER_MODE_NOTES[m] })]), canvasIcon("check", true)]);
    b.addEventListener("click", () => {
      host.setMode(m);
      paint();
    });
    return b;
  });
  const paint = (): void => {
    for (const b of modes) b.setAttribute("aria-pressed", String(b.dataset.eraserMode === host.mode()));
    size.paint();
  };
  const element = el("div", { class: "tool-panel eraser-panel" }, [size.element, el("div", { class: "pop-col" }, [el("div", { class: "tips", attrs: { role: "group", "aria-label": "Eraser" } }, modes), ...extra])]);
  paint();
  return { element, paint };
}
