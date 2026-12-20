/**
 * The notebook's turnable sheet, the DOM side of notebook-turn.ts: the canvases and the overlay
 * move into one element (#sheet) that turns as a sheet of paper does, and a small "Upright" chip
 * shows only while it is turned. The stage's place is read only when the window changes, never in
 * a pointer handler; pointers are mapped with the cached numbers. The turn is this device's view of
 * the page (kept per page in localStorage), never synced.
 */
import { el } from "./dom.ts";
import { parseTurn, type Point, type Sheet, sheetCss, sheetFor, type Size, stageToSheet, turnStoreKey, turnText } from "./notebook-turn.ts";
import { angleWords } from "./surface-rotate.ts";

export interface SheetHost {
  readonly main: HTMLElement;
  readonly page: string;
  get(key: string): string | null;
  set(key: string, value: string | null): void;
  /** The sheet changed from one turn to another (or its size): the page keeps its view in place. */
  changed(before: Sheet, after: Sheet, at: Point | undefined): void;
  /** Plain words for a screen reader. */
  say(words: string): void;
}

export interface SheetControl {
  readonly element: HTMLElement;
  /** An unturned layer over the sheet, for what must stay upright on the screen (the convert sheet). */
  readonly top: HTMLElement;
  readonly upright: HTMLButtonElement;
  angle(): number;
  sheet(): Sheet;
  stage(): Size;
  /** The stage's top left on the screen, as last measured. */
  origin(): Point;
  /** Reads the stage's place and size again; call on resize and scroll, never in a pointer handler. */
  measure(): void;
  /** A screen point (clientX, clientY) on the stage. */
  onStage(x: number, y: number): Point;
  /** A screen point on the sheet. */
  onSheet(x: number, y: number): Point;
  /** Turns to an angle, keeping the page point under `at` (a stage point; the centre if none) in place. */
  turn(angle: number, at?: Point): void;
  /** Keeps the turn for this page on this device. */
  keep(): void;
}

/** Wraps the canvases and the overlay of `main` in the sheet; call once, before anything is measured. */
export function mountSheet(host: SheetHost, parts: readonly HTMLElement[]): SheetControl {
  const sheetEl = el("div", { attrs: { id: "sheet" } });
  const first = parts[0];
  if (first) host.main.insertBefore(sheetEl, first);
  sheetEl.append(...parts);
  const top = el("div", { attrs: { id: "overlay-top" } });
  host.main.append(top);
  const upright = el("button", { class: "chip upright-chip", text: "Upright", attrs: { type: "button", id: "upright", "aria-describedby": "upright-said" } });
  const said = el("span", { class: "sr", attrs: { id: "upright-said" } });
  upright.hidden = true;
  host.main.after(upright);
  upright.after(said);

  let stage: Size = { width: innerWidth, height: innerHeight };
  let origin: Point = { x: 0, y: 0 };
  let angle = parseTurn(host.get(turnStoreKey(host.page)));
  let sheet: Sheet = sheetFor(stage, angle);

  const place = (): void => {
    Object.assign(sheetEl.style, sheetCss(stage, sheet));
    upright.hidden = sheet.angle === 0;
    said.textContent = "The page is " + angleWords(sheet.angle) + ".";
    sheetEl.dataset.turn = sheet.angle.toFixed(4);
  };

  const control: SheetControl = {
    element: sheetEl,
    top,
    upright,
    angle: () => sheet.angle,
    sheet: () => sheet,
    stage: () => stage,
    origin: () => origin,
    measure() {
      const r = host.main.getBoundingClientRect();
      origin = { x: r.left, y: r.top };
      const next: Size = { width: r.width || innerWidth, height: r.height || innerHeight };
      if (next.width === stage.width && next.height === stage.height) return;
      const before = sheet;
      stage = next;
      sheet = sheetFor(stage, angle);
      place();
      host.changed(before, sheet, undefined);
    },
    onStage: (x, y) => ({ x: x - origin.x, y: y - origin.y }),
    onSheet: (x, y) => stageToSheet({ x: x - origin.x, y: y - origin.y }, sheet, stage),
    turn(next, at) {
      const before = sheet;
      angle = next;
      sheet = sheetFor(stage, angle);
      if (sheet.angle === before.angle && sheet.width === before.width) return;
      place();
      host.changed(before, sheet, at);
    },
    keep() {
      host.set(turnStoreKey(host.page), turnText(sheet.angle));
    },
  };
  place();
  upright.addEventListener("click", () => {
    control.turn(0);
    control.keep();
    host.say("The page is upright.");
    (host.main.querySelector("#ink") as HTMLElement | null)?.focus();
  });
  return control;
}
