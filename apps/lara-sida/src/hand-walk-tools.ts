/**
 * The walk's tools, as the notebook's pill (lara.css .toolpill and .tool, the same look): the pen
 * (its tip's own icon), the eraser, Undo and Redo, on the side away from the writing hand, and on a
 * phone along the bottom. The pen or the eraser pressed again opens its panel, the same panel the
 * notebook's pill opens (tool-panels.ts): the pen's line thickness and tips, here with steadiness
 * and the writing size; the eraser's size and its way (precise or whole strokes). The panels are
 * kept apart from the pill (`panels`) so the walk places them below the prompt's band, never over
 * it. A control shows only when it can do something: the eraser and Undo once there is ink, Redo
 * once something was undone. Cleaning up letter shapes is not offered: the hand must be the
 * person's own, so a letter is erased and written again; the one smoothing there is, "Steady the
 * line", is the pen's own and is in the pen.
 */
import { canvasIcon } from "./canvas-icons.ts";
import { el } from "./dom.ts";
import { clampZoom, sizeWords, ZOOM } from "./hand-surface.ts";
import { type PenProfile, TIP_WORDS } from "./pen-profile.ts";
import { tipIcon } from "./tip-icons.ts";
import { eraserPanel, penPanel } from "./tool-panels.ts";
import type { EraserMode } from "./tool-sizes.ts";

export type WalkTool = "pen" | "eraser";

export interface WalkToolsHost {
  tool(): WalkTool;
  setTool(t: WalkTool): void;
  pen(): PenProfile;
  setPen(p: PenProfile): void;
  eraserPt(): number;
  /** `done` when the drag ended or a key was pressed: keep it then. */
  setEraserPt(pt: number, done: boolean): void;
  eraserMode(): EraserMode;
  setEraserMode(m: EraserMode): void;
  zoom(): number;
  setZoom(z: number, done: boolean): void;
  undo(): void;
  redo(): void;
}

export interface WalkTools {
  /** The pill. */
  readonly element: HTMLElement;
  /** The pen's and the eraser's panels, for the walk to place. */
  readonly panels: HTMLElement;
  /** Down the side, or along the bottom on a phone. */
  orient(o: "vertical" | "horizontal"): void;
  /** Shows what can be done now. */
  sync(o: { readonly ink: boolean; readonly canUndo: boolean; readonly canRedo: boolean }): void;
  /** Closes the pen's or the eraser's panel if one is open; true when one was. */
  closePanel(): boolean;
}

export function mountWalkTools(host: WalkToolsHost): WalkTools {
  const penBtn = el("button", { class: "tool walk-tool walk-pen", attrs: { type: "button", "aria-pressed": "true", "aria-expanded": "false", "aria-controls": "walk-pen-panel", "aria-keyshortcuts": "P" } });
  const eraserBtn = el("button", { class: "tool walk-tool walk-eraser", attrs: { type: "button", "aria-label": "Eraser", "aria-pressed": "false", "aria-keyshortcuts": "E" } });
  eraserBtn.append(canvasIcon("eraser"));
  const undoBtn = el("button", { class: "tool walk-tool walk-undo", attrs: { type: "button", "aria-label": "Undo", "aria-keyshortcuts": "Control+Z Meta+Z" } });
  undoBtn.append(canvasIcon("undo"));
  const redoBtn = el("button", { class: "tool walk-tool walk-redo", attrs: { type: "button", "aria-label": "Redo", "aria-keyshortcuts": "Control+Shift+Z Meta+Shift+Z" } });
  redoBtn.append(canvasIcon("redo"));

  // ---- the pen's and the eraser's panels, opened on request (tool-panels.ts) ----
  /** The pen while its width is dragged: shown at once, kept when let go. */
  let livePen: PenProfile | null = null;
  const range = (id: string, label: string, min: number, max: number, step: number): { input: HTMLInputElement; out: HTMLElement; row: HTMLElement } => {
    const input = el("input", { attrs: { type: "range", id, min: String(min), max: String(max), step: String(step) } });
    const out = el("span", { class: "num", attrs: { "aria-hidden": "true" } });
    return { input, out, row: el("div", { class: "hand-slider walk-range" }, [el("label", { text: label, attrs: { for: id } }), input, out]) };
  };
  const steady = range("walk-pen-steady", "Steady the line", 0, 1, 0.05);
  const zoom = range("walk-zoom", "Writing size", ZOOM.min, ZOOM.max, 0.05);
  steady.input.addEventListener("input", () => host.setPen({ ...host.pen(), steady: Number(steady.input.value) }));
  zoom.input.addEventListener("input", () => host.setZoom(clampZoom(Number(zoom.input.value)), false));
  zoom.input.addEventListener("change", () => host.setZoom(clampZoom(Number(zoom.input.value)), true));
  const pen = penPanel("walk-pen-width", {
    pen: () => livePen ?? host.pen(),
    setPen(p, done) {
      livePen = done ? null : p;
      if (done) host.setPen(p);
      else sync();
    },
  }, [steady.row, zoom.row]);
  const panel = el("div", { class: "walk-panel", attrs: { id: "walk-pen-panel", role: "group", "aria-label": "Pen" } }, [pen.element]);
  panel.hidden = true;
  /** The eraser's size while it is dragged. */
  const eraser = eraserPanel("walk-eraser-size", {
    size: () => host.eraserPt(),
    setSize: (v, done) => host.setEraserPt(v, done),
    mode: () => host.eraserMode(),
    setMode: (m) => host.setEraserMode(m),
  }, [], "walk-eraser-size");
  const eraserBox = el("div", { class: "walk-panel walk-eraser-panel", attrs: { id: "walk-eraser-panel", role: "group", "aria-label": "Eraser" } }, [eraser.element]);
  eraserBox.hidden = true;
  penBtn.setAttribute("aria-controls", "walk-pen-panel");
  eraserBtn.setAttribute("aria-controls", "walk-eraser-panel");
  eraserBtn.setAttribute("aria-expanded", "false");

  const setPanel = (on: boolean): void => {
    panel.hidden = !on;
    penBtn.setAttribute("aria-expanded", String(on));
    if (on) setEraserPanel(false);
    if (on) sync();
  };
  const setEraserPanel = (on: boolean): void => {
    eraserBox.hidden = !on;
    eraserBtn.setAttribute("aria-expanded", String(on));
    if (on) {
      setPanel(false);
      eraser.paint();
    }
  };
  penBtn.addEventListener("click", () => {
    if (host.tool() !== "pen") {
      host.setTool("pen");
      setPanel(false);
    } else setPanel(panel.hidden !== false);
  });
  // The eraser chosen; pressed again, its panel opens (as the pen's does).
  eraserBtn.addEventListener("click", () => {
    setPanel(false);
    if (host.tool() !== "eraser") {
      host.setTool("eraser");
      setEraserPanel(false);
    } else setEraserPanel(eraserBox.hidden !== false);
  });
  undoBtn.addEventListener("click", () => host.undo());
  redoBtn.addEventListener("click", () => host.redo());

  const sep = el("span", { class: "sep", attrs: { "aria-hidden": "true" } });
  const element = el("div", { class: "toolpill walk-tools", attrs: { role: "toolbar", "aria-label": "Tools", "aria-orientation": "vertical" } }, [penBtn, eraserBtn, sep, undoBtn, redoBtn]);
  const panels = el("div", { class: "walk-pops" }, [panel, eraserBox]);

  let shown = { ink: false, canUndo: false, canRedo: false };
  function sync(): void {
    const p = livePen ?? host.pen();
    const tool = host.tool();
    penBtn.replaceChildren(tipIcon(p.tip));
    penBtn.setAttribute("aria-label", "Write with the " + TIP_WORDS[p.tip].toLowerCase());
    penBtn.setAttribute("aria-pressed", String(tool === "pen"));
    eraserBtn.setAttribute("aria-pressed", String(tool === "eraser"));
    eraserBtn.hidden = !shown.ink && tool !== "eraser";
    if (tool !== "eraser" && !eraserBox.hidden) setEraserPanel(false);
    undoBtn.hidden = !shown.canUndo;
    redoBtn.hidden = !shown.canRedo;
    sep.hidden = undoBtn.hidden && redoBtn.hidden;
    pen.paint();
    if (document.activeElement !== steady.input) steady.input.value = String(p.steady);
    const s = p.steady === 0 ? "as written" : Math.round(p.steady * 100) + "%";
    steady.out.textContent = s;
    steady.input.setAttribute("aria-valuetext", s);
    const z = host.zoom();
    if (document.activeElement !== zoom.input) zoom.input.value = String(z);
    zoom.out.textContent = sizeWords(z).replace("small letters ", "");
    zoom.input.setAttribute("aria-valuetext", sizeWords(z));
  }
  return {
    element,
    panels,
    orient(o) {
      element.setAttribute("aria-orientation", o);
    },
    sync(o) {
      shown = { ...o };
      sync();
    },
    closePanel() {
      if (panel.hidden && eraserBox.hidden) return false;
      // The focus inside a panel going away goes back to its button.
      const from = panel.contains(document.activeElement) ? penBtn : eraserBox.contains(document.activeElement) ? eraserBtn : null;
      setPanel(false);
      setEraserPanel(false);
      from?.focus({ preventScroll: true });
      return true;
    },
  };
}
