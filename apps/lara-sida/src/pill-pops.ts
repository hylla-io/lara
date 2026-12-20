/**
 * The tool pill's two small panels, opened by tapping the Pen or the Eraser again: the pen's tip
 * (each with its icon, its name and a sample of its line), its width and its colour; the eraser's
 * size and its way (precise or whole strokes). Sizes are dragged (size-slider.ts). A panel sits
 * beside the pill, takes Escape and a tap outside to close, and gives the focus back to its button.
 */
import { strokePath, type Sample } from "linje";
import { canvasIcon, type IconName } from "./canvas-icons.ts";
import { el } from "./dom.ts";
import { besidePill } from "./float-place.ts";
import { pathOptions, PEN_TIPS, type PenProfile, type PenTip, TIP_WORDS, toolOf } from "./pen-profile.ts";
import { mountSizeSlider, type SizeSlider } from "./size-slider.ts";
import { ERASER_MODE_WORDS, ERASER_MODES, ERASER_SIZE, type EraserMode, PEN_SIZE } from "./tool-sizes.ts";

const SVG = "http://www.w3.org/2000/svg";
export const TIP_ICONS: Readonly<Record<PenTip, IconName>> = { pen: "pen", pencil: "pencil", fineliner: "fineliner" };

/** A short wave as the tip writes it at this width: drawn by linje, as the page draws ink. */
export function tipSample(p: PenProfile): SVGSVGElement {
  const samples: Sample[] = Array.from({ length: 25 }, (_, i) => ({ x: 6 + i * 2.5, y: 14 + Math.sin(i / 3.2) * 5, t: i * 8, pressure: 0.35 + 0.4 * Math.sin((Math.PI * i) / 24) }));
  const sp = strokePath({ meta: { id: "sample", tool: toolOf(p.tip), color: "currentColor", baseWidth: p.width, seed: 7, device: "pencil" }, samples }, pathOptions(p));
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 72 28");
  svg.setAttribute("class", "tip-sample");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", sp.d);
  path.setAttribute("fill", "currentColor");
  path.setAttribute("opacity", String(sp.opacity));
  svg.append(path);
  return svg;
}

export interface Pop {
  readonly element: HTMLElement;
  readonly isOpen: boolean;
  open(button: HTMLElement): void;
  close(focus: boolean): void;
}

/** A panel beside the pill: one at a time, closed by Escape, a tap outside, or its button again. */
export function mountPop(id: string, label: string, body: HTMLElement, pill: HTMLElement, host: HTMLElement, onOpen: () => void): Pop {
  const element = el("div", { class: "tool-pop", attrs: { id, role: "dialog", "aria-label": label } }, [body]);
  element.hidden = true;
  let from: HTMLElement | null = null;
  const place = (): void => {
    if (!from) return;
    const a = host.getBoundingClientRect();
    const b = from.getBoundingClientRect();
    const p = pill.getBoundingClientRect();
    // Beside a pill standing up, the panel is never wider than the room on that side: on a phone it narrows, never covers the pill.
    if (p.height > p.width) {
      const right = p.left + p.width / 2 < a.left + a.width / 2;
      const room = right ? a.right - p.right - 16 : p.left - a.left - 16;
      element.style.maxWidth = Math.max(220, Math.floor(room)) + "px";
    } else element.style.maxWidth = "";
    const at = besidePill({ w: element.offsetWidth, h: element.offsetHeight }, { x: b.left - a.left, y: b.top - a.top, w: b.width, h: b.height }, { x: p.left - a.left, y: p.top - a.top, w: p.width, h: p.height }, { x: 0, y: 0, w: a.width, h: a.height });
    element.style.transform = "translate(" + Math.round(at.x) + "px," + Math.round(at.y) + "px)";
  };
  const outside = (e: PointerEvent): void => {
    const t = e.target as Node | null;
    if (t && (element.contains(t) || from?.contains(t))) return;
    pop.close(false);
  };
  const keys = (e: KeyboardEvent): void => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    pop.close(true);
  };
  const pop: Pop = {
    element,
    get isOpen() {
      return !element.hidden;
    },
    open(button) {
      from = button;
      onOpen();
      element.hidden = false;
      button.setAttribute("aria-expanded", "true");
      place();
      document.addEventListener("pointerdown", outside, true);
      // Escape closes it wherever the focus is (a tap on a swatch need not move the focus).
      document.addEventListener("keydown", keys, true);
      element.querySelector<HTMLElement>("[aria-pressed='true'], [role='slider']")?.focus({ preventScroll: true });
    },
    close(focus) {
      if (element.hidden) return;
      element.hidden = true;
      from?.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", keys, true);
      if (focus) from?.focus({ preventScroll: true });
    },
  };
  host.append(element);
  return pop;
}

export interface PenPopDeps {
  pen(): PenProfile;
  /** A new tip or width; `done` once a drag is let go (then it is kept). */
  setPen(p: PenProfile, done: boolean): void;
  readonly inks: readonly { readonly id: string; readonly label: string }[];
  ink(): string;
  pickInk(id: string): void;
  preview(v: number | null): void;
  /** What a change did, and its one offer (writing-offer.ts). */
  readonly said: HTMLElement;
}

/** The pen's panel: Tip (icon, name and a sample each), Width (dragged), Colour. */
export function penPopBody(d: PenPopDeps): { readonly element: HTMLElement; paint(): void } {
  const tips = PEN_TIPS.map((tip) => {
    const b = el("button", { class: "tip", attrs: { type: "button", "data-tip": tip, "aria-pressed": "false" } }, [canvasIcon(TIP_ICONS[tip]), el("span", { class: "tip-name", text: TIP_WORDS[tip] }), el("span", { class: "tip-line" }), canvasIcon("check", true)]);
    b.addEventListener("click", () => {
      d.setPen({ ...d.pen(), tip }, true);
      paint();
    });
    return b;
  });
  const width: SizeSlider = mountSizeSlider({
    id: "pen-size",
    label: "Width",
    range: PEN_SIZE,
    value: () => d.pen().width,
    input: (v) => {
      d.setPen({ ...d.pen(), width: v }, false);
      paintSamples();
    },
    change: (v) => {
      d.setPen({ ...d.pen(), width: v }, true);
      paintSamples();
    },
    preview: d.preview,
  });
  const swatches = d.inks.map((c) => {
    const b = el("button", { class: "sw", attrs: { type: "button", "data-pop-ink": c.id, "aria-pressed": "false", "aria-label": c.label } }, [el("i", { attrs: { "data-ink": c.id } })]);
    b.addEventListener("click", () => {
      d.pickInk(c.id);
      paint();
    });
    return b;
  });
  const paintSamples = (): void => {
    const p = d.pen();
    for (const b of tips) b.querySelector(".tip-line")!.replaceChildren(tipSample({ ...p, tip: b.dataset.tip as PenTip }));
  };
  const paint = (): void => {
    const p = d.pen();
    for (const b of tips) b.setAttribute("aria-pressed", String(b.dataset.tip === p.tip));
    for (const b of swatches) b.setAttribute("aria-pressed", String(b.dataset.popInk === d.ink()));
    width.paint();
    paintSamples();
  };
  const element = el("div", { class: "pop-body" }, [
    width.element,
    el("div", { class: "pop-col" }, [
      el("div", { class: "tips", attrs: { role: "group", "aria-label": "Tip" } }, tips),
      el("div", { class: "pop-swatches", attrs: { role: "group", "aria-label": "Colour" } }, swatches),
      d.said,
    ]),
  ]);
  paint();
  return { element, paint };
}

export interface EraserPopDeps {
  size(): number;
  setSize(v: number, done: boolean): void;
  mode(): EraserMode;
  setMode(m: EraserMode): void;
  preview(v: number | null): void;
  readonly said: HTMLElement;
}

/** The eraser's panel: Size (dragged) and its way, precise or whole strokes. */
export function eraserPopBody(d: EraserPopDeps): { readonly element: HTMLElement; paint(): void } {
  const size = mountSizeSlider({ id: "eraser-size", label: "Size", range: ERASER_SIZE, value: d.size, input: (v) => d.setSize(v, false), change: (v) => d.setSize(v, true), preview: d.preview });
  const notes: Readonly<Record<EraserMode, string>> = { precise: "Rubs out only where it passes", stroke: "Takes each stroke it touches" };
  const modes = ERASER_MODES.map((m) => {
    const b = el("button", { class: "tip", attrs: { type: "button", "data-eraser-mode": m, "aria-pressed": "false" } }, [el("span", { class: "tip-name" }, [el("b", { text: ERASER_MODE_WORDS[m] }), el("span", { class: "small muted", text: notes[m] })]), canvasIcon("check", true)]);
    b.addEventListener("click", () => {
      d.setMode(m);
      paint();
    });
    return b;
  });
  const paint = (): void => {
    for (const b of modes) b.setAttribute("aria-pressed", String(b.dataset.eraserMode === d.mode()));
    size.paint();
  };
  const element = el("div", { class: "pop-body" }, [size.element, el("div", { class: "pop-col" }, [el("div", { class: "tips", attrs: { role: "group", "aria-label": "Eraser" } }, modes), d.said])]);
  paint();
  return { element, paint };
}
