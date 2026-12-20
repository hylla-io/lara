/**
 * A size set by dragging, never from presets, as in a drawing app: a slim upright slider the finger
 * or the Pencil drags to any size, with a circle of the real size at the middle of the screen while
 * it moves (one circle for the page). By keys the arrows change it a little, Page Up and Page Down
 * more, Home and End go to the ends. One control with the slider role, its size said in points.
 * The training walk (its eraser) and the notebook (the pill's Pen and Eraser panels, ≡ › More › Pen,
 * "My hand" › Pen and tip) use this one, so it looks and answers the same everywhere.
 */
import { el } from "./dom.ts";
import { fractionToSize, keySize, ptSpoken, ptWords, type SizeRange, sizeToFraction } from "./tool-sizes.ts";

export interface SizeSliderOptions {
  readonly id: string;
  /** The words naming it ("Width", "Size"). */
  readonly label: string;
  readonly range: SizeRange;
  /** A class for the slider itself, beside size-slider. */
  readonly className?: string;
  /** What the live circle shows: a pen's line (filled) or the eraser's ring. */
  readonly kind: "pen" | "eraser";
  value(): number;
  /** The size while it moves; not yet kept. */
  input(v: number): void;
  /** The size let go of, or set by a key: kept. */
  change(v: number): void;
  /** The circle's diameter on the glass, in CSS pixels, for a size. */
  px(v: number): number;
}

export interface SizeSlider {
  readonly element: HTMLElement;
  /** Draws the value the host holds now. */
  paint(): void;
}

/** How long the live circle stays after the last key. */
const KEY_SHOW_MS = 600;

/** The circle of the real size at the screen's middle: one for the page, made when first needed. */
function previewEl(): HTMLElement {
  let p = document.querySelector<HTMLElement>("body > .size-preview");
  if (!p) {
    p = el("div", { class: "size-preview", attrs: { "aria-hidden": "true" } });
    p.hidden = true;
    document.body.append(p);
  }
  return p;
}

export function mountSizeSlider(o: SizeSliderOptions): SizeSlider {
  const labelId = o.id + "-label";
  const valueEl = el("span", { class: "size-value", attrs: { "aria-hidden": "true" } });
  const fill = el("span", { class: "size-fill" });
  const thumb = el("span", { class: "size-thumb" });
  const slider = el("div", {
    class: "size-slider" + (o.className ? " " + o.className : ""),
    attrs: { id: o.id, role: "slider", tabindex: "0", "aria-orientation": "vertical", "aria-labelledby": labelId, "aria-valuemin": String(o.range.min), "aria-valuemax": String(o.range.max) },
  }, [el("span", { class: "size-track", attrs: { "aria-hidden": "true" } }, [fill]), thumb]);
  const element = el("div", { class: "size-field" }, [el("span", { class: "size-label", text: o.label, attrs: { id: labelId } }), slider, valueEl]);
  let now = o.value();

  const paint = (v = o.value()): void => {
    now = v;
    slider.style.setProperty("--f", sizeToFraction(v, o.range).toFixed(4));
    slider.setAttribute("aria-valuenow", String(v));
    slider.setAttribute("aria-valuetext", ptSpoken(v));
    valueEl.textContent = ptWords(v);
  };
  const show = (v: number | null): void => {
    const p = previewEl();
    p.hidden = v === null;
    if (v === null) return;
    p.dataset.kind = o.kind;
    p.style.width = p.style.height = o.px(v).toFixed(1) + "px";
  };

  const at = (clientY: number): number => {
    const r = slider.getBoundingClientRect();
    const pad = 14;
    return fractionToSize(1 - (clientY - r.top - pad) / Math.max(1, r.height - 2 * pad), o.range);
  };

  let dragging: number | null = null;
  slider.addEventListener("pointerdown", (e) => {
    if (dragging !== null) return;
    dragging = e.pointerId;
    try {
      slider.setPointerCapture(e.pointerId);
    } catch {
      // A pointer already gone: its up still ends the drag.
    }
    e.preventDefault();
    e.stopPropagation();
    slider.focus({ preventScroll: true });
    const v = at(e.clientY);
    paint(v);
    o.input(v);
    show(v);
  });
  slider.addEventListener("pointermove", (e) => {
    if (dragging !== e.pointerId) return;
    const v = at(e.clientY);
    if (v === now) return;
    paint(v);
    o.input(v);
    show(v);
  });
  const end = (e: PointerEvent): void => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    show(null);
    o.change(now);
  };
  slider.addEventListener("pointerup", end);
  slider.addEventListener("pointercancel", end);

  let shown: ReturnType<typeof setTimeout> | null = null;
  const hide = (): void => {
    if (shown !== null) clearTimeout(shown);
    shown = null;
    if (dragging === null) show(null);
  };
  slider.addEventListener("keydown", (e) => {
    const v = keySize(e.key, now, o.range);
    if (v === null) return;
    e.preventDefault();
    e.stopPropagation();
    paint(v);
    o.change(v);
    show(v);
    if (shown !== null) clearTimeout(shown);
    shown = setTimeout(hide, KEY_SHOW_MS);
  });
  slider.addEventListener("blur", hide);

  paint();
  return { element, paint: () => paint() };
}
