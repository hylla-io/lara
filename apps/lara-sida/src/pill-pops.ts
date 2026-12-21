/**
 * The tool pill's two small panels, opened by tapping the Pen or the Eraser again. Their content is
 * the one Pen and Eraser panel (tool-panels.ts): the pen's width and tips, here with its colour; the
 * eraser's size and its way. A panel sits beside the pill, takes Escape and a tap outside to close,
 * and gives the focus back to its button.
 */
import { el } from "./dom.ts";
import { besidePill } from "./float-place.ts";
import type { PenProfile } from "./pen-profile.ts";
import { eraserPanel, type Panel, penPanel } from "./tool-panels.ts";
import type { EraserMode } from "./tool-sizes.ts";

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
    // Opened from the menu with the tools off the page, the panel sits by the button that opened it.
    const p = pill.hidden || pill.getClientRects().length === 0 ? b : pill.getBoundingClientRect();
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
  /** A pen line of this many points on the glass, in CSS pixels. */
  linePx(pt: number): number;
  /** What a change did, and its one offer (writing-offer.ts). */
  readonly said: HTMLElement;
  /** "All pen settings": the pen's whole view (pressure, steadiness, drawing ahead, a pad to try it), ≡ › More › Pen. */
  readonly more?: () => void;
}

/** The pen's panel: Width and Tip (tool-panels.ts), and Colour; the pill's, and the same in ≡ › More › Pen with the pill off (id tells them apart). */
export function penPopBody(d: PenPopDeps, id = "pen-size"): Panel {
  const swatches = d.inks.map((c) => {
    const b = el("button", { class: "sw", attrs: { type: "button", "data-pop-ink": c.id, "aria-pressed": "false", "aria-label": c.label } }, [el("i", { attrs: { "data-ink": c.id } })]);
    b.addEventListener("click", () => {
      d.pickInk(c.id);
      paint();
    });
    return b;
  });
  const all = d.more === undefined ? [] : [Object.assign(el("button", { class: "btn link", text: "All pen settings", attrs: { type: "button", "data-act": "pen-all" } }), { onclick: d.more })];
  const panel = penPanel(id, d, [el("div", { class: "pop-swatches", attrs: { role: "group", "aria-label": "Colour" } }, swatches), d.said, ...all]);
  const paint = (): void => {
    for (const b of swatches) b.setAttribute("aria-pressed", String(b.dataset.popInk === d.ink()));
    panel.paint();
  };
  paint();
  return { element: panel.element, paint };
}

export interface EraserPopDeps {
  size(): number;
  setSize(v: number, done: boolean): void;
  mode(): EraserMode;
  setMode(m: EraserMode): void;
  readonly said: HTMLElement;
}

/** The eraser's panel: Size and its way (tool-panels.ts). */
export function eraserPopBody(d: EraserPopDeps): Panel {
  return eraserPanel("eraser-size", d, [d.said]);
}
