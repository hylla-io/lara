/**
 * The walk's one small tool cluster, on the side away from the writing hand: the pen (its tip's
 * own icon; pressed again, it opens the pen: tip, width, steadiness and the writing size), the
 * eraser (a stroke eraser; while it is the tool, its size is dragged on a slider beside it, any
 * size in points), Undo and Redo. A control shows only when it can do something: the eraser and
 * Undo once there is ink, Redo once something was undone. Cleaning up letter shapes is not offered:
 * the hand must be the person's own, so a letter is erased and written again; the one smoothing
 * there is, "Steady the line", is the pen's own and is in the pen.
 */
import { canvasIcon } from "./canvas-icons.ts";
import { el } from "./dom.ts";
import { clampEraserPt, ERASER_PT, eraserPx, fractionOf, keySize, ptAt, ptShort, ptWords } from "./eraser-size.ts";
import { clampZoom, penPt, sizeWords, ZOOM } from "./hand-surface.ts";
import { PEN_TIPS, PEN_WIDTH, type PenProfile, TIP_WORDS } from "./pen-profile.ts";
import { sizeSlider } from "./size-slider.ts";
import { tipIcon } from "./tip-icons.ts";

export type WalkTool = "pen" | "eraser";

export interface WalkToolsHost {
  tool(): WalkTool;
  setTool(t: WalkTool): void;
  pen(): PenProfile;
  setPen(p: PenProfile): void;
  eraserPt(): number;
  /** `done` when the drag ended or a key was pressed: keep it then. */
  setEraserPt(pt: number, done: boolean): void;
  zoom(): number;
  setZoom(z: number, done: boolean): void;
  undo(): void;
  redo(): void;
}

export interface WalkTools {
  readonly element: HTMLElement;
  /** Shows what can be done now. */
  sync(o: { readonly ink: boolean; readonly canUndo: boolean; readonly canRedo: boolean }): void;
  /** Closes the pen if it is open; true when it was. */
  closePanel(): boolean;
}

export function mountWalkTools(host: WalkToolsHost): WalkTools {
  const penBtn = el("button", { class: "walk-tool walk-pen", attrs: { type: "button", "aria-pressed": "true", "aria-expanded": "false", "aria-controls": "walk-pen-panel", "aria-keyshortcuts": "P" } });
  const eraserBtn = el("button", { class: "walk-tool walk-eraser", attrs: { type: "button", "aria-label": "Eraser", "aria-pressed": "false", "aria-keyshortcuts": "E" } });
  eraserBtn.append(canvasIcon("eraser"));
  const undoBtn = el("button", { class: "walk-tool walk-undo", attrs: { type: "button", "aria-label": "Undo", "aria-keyshortcuts": "Control+Z Meta+Z" } });
  undoBtn.append(canvasIcon("undo"));
  const redoBtn = el("button", { class: "walk-tool walk-redo", attrs: { type: "button", "aria-label": "Redo", "aria-keyshortcuts": "Control+Shift+Z Meta+Shift+Z" } });
  redoBtn.append(canvasIcon("redo"));

  const size = sizeSlider({
    label: "Eraser size",
    className: "walk-eraser-size",
    min: ERASER_PT.min,
    max: ERASER_PT.max,
    value: () => host.eraserPt(),
    set: (v, done) => host.setEraserPt(clampEraserPt(v), done),
    at: ptAt,
    fractionOf,
    key: keySize,
    words: ptWords,
    px: eraserPx,
  });
  const sizeOut = el("span", { class: "walk-size-num", attrs: { "aria-hidden": "true" } });
  const sizeBox = el("div", { class: "walk-size-box" }, [size.element, sizeOut]);

  // ---- the pen, opened on request ----
  const tipButtons = PEN_TIPS.map((tip) => {
    const b = el("button", { class: "walk-tip", attrs: { type: "button", "aria-pressed": "false" } }, [tipIcon(tip), el("span", { text: TIP_WORDS[tip] })]);
    b.dataset.tip = tip;
    b.addEventListener("click", () => host.setPen({ ...host.pen(), tip }));
    return b;
  });
  const range = (id: string, label: string, min: number, max: number, step: number): { input: HTMLInputElement; out: HTMLElement; row: HTMLElement } => {
    const input = el("input", { attrs: { type: "range", id, min: String(min), max: String(max), step: String(step) } });
    const out = el("span", { class: "num", attrs: { "aria-hidden": "true" } });
    return { input, out, row: el("div", { class: "hand-slider walk-range" }, [el("label", { text: label, attrs: { for: id } }), input, out]) };
  };
  const width = range("walk-pen-width", "Width", PEN_WIDTH.min, PEN_WIDTH.max, PEN_WIDTH.step);
  const dot = el("span", { class: "width-dot" });
  const widthNum = el("span");
  width.out.classList.add("width-num");
  width.out.replaceChildren(dot, widthNum);
  const steady = range("walk-pen-steady", "Steady the line", 0, 1, 0.05);
  const zoom = range("walk-zoom", "Writing size", ZOOM.min, ZOOM.max, 0.05);
  width.input.addEventListener("input", () => host.setPen({ ...host.pen(), width: Number(width.input.value) }));
  steady.input.addEventListener("input", () => host.setPen({ ...host.pen(), steady: Number(steady.input.value) }));
  zoom.input.addEventListener("input", () => host.setZoom(clampZoom(Number(zoom.input.value)), false));
  zoom.input.addEventListener("change", () => host.setZoom(clampZoom(Number(zoom.input.value)), true));
  const panel = el("div", { class: "walk-panel", attrs: { id: "walk-pen-panel", role: "group", "aria-label": "Pen" } }, [
    el("div", { class: "walk-tips", attrs: { role: "group", "aria-label": "Tip" } }, tipButtons),
    width.row,
    steady.row,
    zoom.row,
    el("p", { class: "small muted", text: "Pinch the page to change the writing size too." }),
  ]);
  panel.hidden = true;

  const setPanel = (on: boolean): void => {
    panel.hidden = !on;
    penBtn.setAttribute("aria-expanded", String(on));
    if (on) sync();
  };
  penBtn.addEventListener("click", () => {
    if (host.tool() !== "pen") {
      host.setTool("pen");
      setPanel(false);
    } else setPanel(panel.hidden !== false);
  });
  eraserBtn.addEventListener("click", () => {
    setPanel(false);
    host.setTool(host.tool() === "eraser" ? "pen" : "eraser");
  });
  undoBtn.addEventListener("click", () => host.undo());
  redoBtn.addEventListener("click", () => host.redo());

  const element = el("div", { class: "walk-tools", attrs: { role: "toolbar", "aria-label": "Tools", "aria-orientation": "vertical" } }, [penBtn, eraserBtn, sizeBox, undoBtn, redoBtn, panel]);

  let shown = { ink: false, canUndo: false, canRedo: false };
  function sync(): void {
    const p = host.pen();
    const tool = host.tool();
    penBtn.replaceChildren(tipIcon(p.tip));
    penBtn.setAttribute("aria-label", "Write with the " + TIP_WORDS[p.tip].toLowerCase());
    penBtn.setAttribute("aria-pressed", String(tool === "pen"));
    eraserBtn.setAttribute("aria-pressed", String(tool === "eraser"));
    eraserBtn.hidden = !shown.ink && tool !== "eraser";
    sizeBox.hidden = tool !== "eraser";
    size.sync();
    sizeOut.textContent = ptShort(host.eraserPt());
    undoBtn.hidden = !shown.canUndo;
    redoBtn.hidden = !shown.canRedo;
    for (const b of tipButtons) b.setAttribute("aria-pressed", String(b.dataset.tip === p.tip));
    if (document.activeElement !== width.input) width.input.value = String(p.width);
    widthNum.textContent = penPt(p.width) + " pt";
    width.input.setAttribute("aria-valuetext", penPt(p.width) + " points");
    dot.style.width = dot.style.height = p.width + "px";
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
    sync(o) {
      shown = { ...o };
      sync();
    },
    closePanel() {
      if (panel.hidden) return false;
      setPanel(false);
      return true;
    },
  };
}
