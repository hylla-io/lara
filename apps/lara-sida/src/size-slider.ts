/**
 * A size set by dragging, as in Procreate: a slider the finger or the Pencil drags to any size, with
 * a live circle of the real size in the middle of the screen while it moves. Arrow keys, Page keys,
 * Home and End work on it, and a screen reader hears its value in words. Changes while dragging
 * are shown at once; the size is kept (`set(v, true)`) when the drag ends or a key is pressed.
 */
import { el } from "./dom.ts";

export interface SizeSliderOptions {
  readonly label: string;
  readonly className?: string;
  value(): number;
  /** `done` is true when the person let go (or pressed a key): keep it then. */
  set(v: number, done: boolean): void;
  /** A fraction of the track (0 small end, 1 large end) to a size, and back. */
  at(f: number): number;
  fractionOf(v: number): number;
  /** The new size for a key, or null for a key that does not change it. */
  key(key: string, v: number): number | null;
  /** The value in words, for a screen reader, and short, beside it. */
  words(v: number): string;
  /** The circle's width on the screen, in CSS pixels, for a size. */
  px(v: number): number;
  readonly min: number;
  readonly max: number;
}

export interface SizeSlider {
  readonly element: HTMLElement;
  /** Shows the value as it now is. */
  sync(): void;
}

/** The ring shown at the screen's middle while a size is dragged: one for the page. */
function ring(): HTMLElement {
  let r = document.querySelector<HTMLElement>(".size-ring");
  if (!r) {
    r = el("div", { class: "size-ring", attrs: { "aria-hidden": "true" } });
    r.hidden = true;
    document.body.append(r);
  }
  return r;
}

export function sizeSlider(o: SizeSliderOptions): SizeSlider {
  const thumb = el("span", { class: "size-thumb", attrs: { "aria-hidden": "true" } });
  const track = el("span", { class: "size-track", attrs: { "aria-hidden": "true" } }, [thumb]);
  const node = el("div", { class: "size-slider" + (o.className ? " " + o.className : ""), attrs: { role: "slider", tabindex: "0", "aria-label": o.label, "aria-orientation": "vertical", "aria-valuemin": String(o.min), "aria-valuemax": String(o.max) } }, [track]);
  const show = (v: number): void => {
    node.setAttribute("aria-valuenow", String(v));
    node.setAttribute("aria-valuetext", o.words(v));
    thumb.style.bottom = (o.fractionOf(v) * 100).toFixed(2) + "%";
    const d = Math.max(6, Math.min(28, o.px(v)));
    thumb.style.width = d + "px";
    thumb.style.height = d + "px";
  };
  const live = (v: number | null): void => {
    const r = ring();
    r.hidden = v === null;
    if (v === null) return;
    const d = o.px(v);
    r.style.width = d + "px";
    r.style.height = d + "px";
    r.dataset.size = String(v);
  };
  let dragging: number | null = null;
  const fromPointer = (e: PointerEvent): number => {
    const r = track.getBoundingClientRect();
    return o.at(1 - (e.clientY - r.top) / Math.max(1, r.height));
  };
  node.addEventListener("pointerdown", (e) => {
    dragging = e.pointerId;
    try {
      node.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be gone.
    }
    e.preventDefault();
    const v = fromPointer(e);
    o.set(v, false);
    show(v);
    live(v);
  });
  node.addEventListener("pointermove", (e) => {
    if (dragging !== e.pointerId) return;
    const v = fromPointer(e);
    o.set(v, false);
    show(v);
    live(v);
  });
  const end = (e: PointerEvent): void => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    live(null);
    o.set(o.value(), true);
    show(o.value());
  };
  node.addEventListener("pointerup", end);
  node.addEventListener("pointercancel", end);
  node.addEventListener("keydown", (e) => {
    const v = o.key(e.key, o.value());
    if (v === null) return;
    e.preventDefault();
    e.stopPropagation();
    o.set(v, true);
    show(v);
  });
  node.addEventListener("blur", () => live(null));
  return { element: node, sync: () => show(o.value()) };
}
