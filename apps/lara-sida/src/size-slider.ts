/**
 * A size set by dragging, never from presets: a slim upright slider, as on a drawing app's side.
 * Dragged with a finger or the pen, it shows the size for real at the middle of the screen while it
 * moves; by keys, the arrows change it a little and Page Up and Page Down more, Home and End go to
 * the ends. It is one control with the slider role, its size said in points.
 */
import { el } from "./dom.ts";
import { fractionToSize, nudgeSize, ptWords, type SizeRange, sizeToFraction } from "./tool-sizes.ts";

export interface SizeSliderOptions {
  readonly id: string;
  /** The words naming it ("Eraser size"). */
  readonly label: string;
  readonly range: SizeRange;
  value(): number;
  /** The size while it moves; not yet kept. */
  input(v: number): void;
  /** The size let go of: kept. */
  change(v: number): void;
  /** The size shown for real at the middle of the screen; null takes it away. */
  preview(v: number | null): void;
}

export interface SizeSlider {
  readonly element: HTMLElement;
  /** Draws the value the host holds now. */
  paint(): void;
}

/** How long after the last key the size is kept and the preview goes. */
const KEY_SETTLE_MS = 600;

export function mountSizeSlider(o: SizeSliderOptions): SizeSlider {
  const labelId = o.id + "-label";
  const valueEl = el("span", { class: "size-value", attrs: { "aria-hidden": "true" } });
  const fill = el("span", { class: "size-fill" });
  const thumb = el("span", { class: "size-thumb" });
  const slider = el("div", {
    class: "size-slider",
    attrs: { id: o.id, role: "slider", tabindex: "0", "aria-orientation": "vertical", "aria-labelledby": labelId, "aria-valuemin": String(o.range.min), "aria-valuemax": String(o.range.max) },
  }, [el("span", { class: "size-track" }, [fill]), thumb]);
  const element = el("div", { class: "size-field" }, [el("span", { class: "size-label", text: o.label, attrs: { id: labelId } }), slider, valueEl]);
  let now = o.value();

  const paint = (v = o.value()): void => {
    now = v;
    const f = sizeToFraction(v, o.range);
    slider.style.setProperty("--f", f.toFixed(4));
    slider.setAttribute("aria-valuenow", String(v));
    slider.setAttribute("aria-valuetext", ptWords(v));
    valueEl.textContent = ptWords(v);
  };

  const at = (clientY: number): number => {
    const r = slider.getBoundingClientRect();
    const pad = 14;
    const f = 1 - (clientY - r.top - pad) / Math.max(1, r.height - 2 * pad);
    return fractionToSize(f, o.range);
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
    o.preview(v);
  });
  slider.addEventListener("pointermove", (e) => {
    if (dragging !== e.pointerId) return;
    const v = at(e.clientY);
    if (v === now) return;
    paint(v);
    o.input(v);
    o.preview(v);
  });
  const end = (e: PointerEvent): void => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    o.preview(null);
    o.change(now);
  };
  slider.addEventListener("pointerup", end);
  slider.addEventListener("pointercancel", end);

  let settle: ReturnType<typeof setTimeout> | null = null;
  const flush = (): void => {
    if (settle === null) return;
    clearTimeout(settle);
    settle = null;
    o.preview(null);
    o.change(now);
  };
  slider.addEventListener("keydown", (e) => {
    let v: number;
    switch (e.key) {
      case "ArrowUp":
      case "ArrowRight":
        v = nudgeSize(now, o.range, 1);
        break;
      case "ArrowDown":
      case "ArrowLeft":
        v = nudgeSize(now, o.range, -1);
        break;
      case "PageUp":
        v = nudgeSize(now, o.range, 1, true);
        break;
      case "PageDown":
        v = nudgeSize(now, o.range, -1, true);
        break;
      case "Home":
        v = o.range.min;
        break;
      case "End":
        v = o.range.max;
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    paint(v);
    o.input(v);
    o.preview(v);
    if (settle !== null) clearTimeout(settle);
    settle = setTimeout(flush, KEY_SETTLE_MS);
  });
  slider.addEventListener("blur", flush);

  paint();
  return { element, paint: () => paint() };
}
