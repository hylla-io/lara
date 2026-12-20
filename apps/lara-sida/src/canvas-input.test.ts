import { expect, test } from "bun:test";
import { createCaptureCore, type PointerRecord } from "linje/pen";
import {
  CANVAS_PALM, canvasRecord, canvasStyle, escapeTarget, keyAction, keyRectShape, keyRectStart, keyRectStep, PAN_STEP, routePointer, routesOnPenDown, sectionShape, viewAfterKey, viewCentre,
} from "./canvas-input.ts";

const route = (pointerType: string, o: Partial<{ penSeen: boolean; panKey: boolean; drawing: boolean; fingers: number }> = {}) =>
  routePointer({ pointerType, penSeen: false, panKey: false, drawing: false, fingers: 0, ...o });

test("the Pencil always works the tool, fingers move the canvas once a pen is about, and a mouse pans only with Space", () => {
  const cases: [string, Parameters<typeof route>[1], string][] = [
    ["pen", {}, "draw"],
    ["pen", { penSeen: true, drawing: true }, "draw"],
    ["touch", { penSeen: true }, "pan"],
    ["touch", { penSeen: true, drawing: true }, "constrain"],
    ["touch", { penSeen: false }, "draw"],
    ["touch", { penSeen: false, fingers: 1 }, "pan"],
    ["touch", { penSeen: false, drawing: true }, "pan"],
    // After a second finger cancelled a finger stroke both pan; a third finger joins them, never draws.
    ["touch", { penSeen: false, fingers: 2 }, "pan"],
    ["mouse", {}, "draw"],
    ["mouse", { panKey: true }, "pan"],
    ["kinect", {}, "ignore"],
  ];
  for (const [type, o, want] of cases) expect({ type, o, got: route(type, o) }).toEqual({ type, o, got: want as never });
});

test("pointer readings become canvas units, coalesced and predicted readings too", () => {
  const view = { x: 100, y: 50, scale: 2 };
  const r: PointerRecord = { kind: "move", pointerId: 1, pointerType: "pen", x: 20, y: 40, timeStamp: 5, pressure: 0.4, coalesced: [{ x: 10, y: 10, timeStamp: 4, pressure: 0.3 }], predicted: [{ x: 30, y: 40, timeStamp: 6, pressure: 0.4 }] };
  const c = canvasRecord(view, r);
  expect([c.x, c.y]).toEqual([110, 70]);
  expect(c.coalesced?.map((p) => [p.x, p.y])).toEqual([[105, 55]]);
  expect(c.predicted?.map((p) => [p.x, p.y])).toEqual([[115, 70]]);
  expect(c.pressure).toBe(0.4);
});

test("a stroke's width is screen pixels at the zoom it is drawn at; only the pen and pencil may snap", () => {
  expect(canvasStyle("pen", 2, true)).toEqual({ tool: "pen", color: "currentColor", baseWidth: 1.3, snap: true });
  expect(canvasStyle("pencil", 0.5, true).baseWidth).toBe(6);
  expect(canvasStyle("pen", 1, false).snap).toBe(false);
  expect(canvasStyle("eraser", 1, true).snap).toBe(false);
  for (const t of ["select", "section", "portal"] as const) expect(canvasStyle(t, 1, true).snap).toBe(false);
  // A cancelled ink stroke keeps its ink (linje's default); a cancelled mark is dropped.
  expect(canvasStyle("pen", 1, true).cancel).toBeUndefined();
  for (const t of ["select", "section", "portal"] as const) expect(canvasStyle(t, 1, true).cancel).toBe("discard");
  expect(canvasStyle("pen", 1e-9, true).baseWidth).toBeLessThanOrEqual(1000);
});

test("the picked ink colour and width go to the pen and pencil; the eraser and the marks keep their own", () => {
  const pick = { color: "var(--pen-red)", widthFactor: 2 };
  expect(canvasStyle("pen", 2, true, pick)).toEqual({ tool: "pen", color: "var(--pen-red)", baseWidth: 2.6, snap: true });
  expect(canvasStyle("pencil", 1, true, pick).color).toBe("var(--pen-red)");
  expect(canvasStyle("eraser", 1, true, pick)).toEqual(canvasStyle("eraser", 1, true));
  for (const t of ["select", "section", "portal", "text"] as const) expect(canvasStyle(t, 1, true, pick)).toEqual(canvasStyle(t, 1, true));
  // A width factor that is not a positive number is taken as 1.
  expect(canvasStyle("pen", 1, true, { color: "currentColor", widthFactor: Number.NaN }).baseWidth).toBe(canvasStyle("pen", 1, true).baseWidth);
});

const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  keyAction({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

test("arrows pan, plus and minus zoom, 0 fits, and Command-Z undoes", () => {
  expect(key("ArrowRight")).toEqual({ kind: "pan", dx: -PAN_STEP, dy: 0 });
  expect(key("ArrowUp", { shiftKey: true })).toEqual({ kind: "pan", dx: 0, dy: PAN_STEP * 4 });
  expect(key("+")).toEqual({ kind: "zoom", factor: 1.25 });
  expect(key("=")).toEqual({ kind: "zoom", factor: 1.25 });
  expect(key("-")).toEqual({ kind: "zoom", factor: 0.8 });
  expect(key("0")).toEqual({ kind: "fit" });
  expect(key("z", { metaKey: true })).toEqual({ kind: "undo" });
  expect(key("Z", { ctrlKey: true, shiftKey: true })).toEqual({ kind: "redo" });
  expect(key("y", { ctrlKey: true })).toEqual({ kind: "redo" });
  expect(key("0", { metaKey: true })).toBeNull();
  expect(key("a")).toBeNull();
});

test("the view after a key: the right arrow shows what lies to the right, zoom keeps the centre, 0 fits all", () => {
  const size = { width: 800, height: 600 };
  const v = { x: 0, y: 0, scale: 1 };
  expect(viewAfterKey(v, { kind: "pan", dx: -80, dy: 0 }, size, null).x).toBe(80);
  const z = viewAfterKey(v, { kind: "zoom", factor: 2 }, size, null);
  expect([z.x + 400 / z.scale, z.y + 300 / z.scale]).toEqual([400, 300]);
  const fit = viewAfterKey(v, { kind: "fit" }, size, { minX: 1000, minY: 1000, maxX: 1200, maxY: 1100 });
  expect(fit.x).toBeLessThan(1000);
  expect(fit.x + 800 / fit.scale).toBeGreaterThan(1200);
  expect(viewAfterKey({ x: 5, y: 5, scale: 3 }, { kind: "fit" }, size, null)).toEqual({ x: 0, y: 0, scale: 1 });
});

test("a section drag is a rectangle, a closed loop is a lasso, and a tap is nothing", () => {
  expect(sectionShape([{ x: 10, y: 10 }, { x: 50, y: 30 }, { x: 110, y: 70 }], 8)).toEqual({ rect: { x: 10, y: 10, w: 100, h: 60 } });
  const loop = Array.from({ length: 40 }, (_, i) => ({ x: 100 + 50 * Math.cos((i / 39) * 2 * Math.PI), y: 100 + 30 * Math.sin((i / 39) * 2 * Math.PI) }));
  const l = sectionShape(loop, 8);
  expect(l?.lasso?.length).toBe(40);
  expect(l?.rect.w).toBeCloseTo(100, 0);
  expect(sectionShape([{ x: 0, y: 0 }, { x: 3, y: 2 }], 8)).toBeNull();
  expect(sectionShape([], 8)).toBeNull();
});


test("one Escape closes one thing: the panel when the focus is in it, else the section menu, then a portal, then the selection", () => {
  const base = { chromeOpen: false, focusInChrome: false, regionMenuOpen: false, cardOpen: false, keyRect: false, portalPending: false, selection: false };
  const cases: [Partial<typeof base>, string | null][] = [
    // The bug: a section menu left open took the Escape pressed on the menu button, and the panel stayed open.
    [{ chromeOpen: true, focusInChrome: true, regionMenuOpen: true }, "chrome"],
    [{ chromeOpen: true, focusInChrome: false, regionMenuOpen: true }, "region-menu"],
    [{ chromeOpen: true }, "chrome"],
    [{ keyRect: true, portalPending: true }, "key-rect"],
    [{ regionMenuOpen: true, keyRect: true }, "region-menu"],
    [{ regionMenuOpen: true, portalPending: true }, "region-menu"],
    [{ portalPending: true, selection: true }, "portal"],
    // A section's open card closes before the selection or a portal, and after the panel the focus is in.
    [{ cardOpen: true, selection: true, portalPending: true }, "card"],
    [{ chromeOpen: true, focusInChrome: false, cardOpen: true }, "card"],
    [{ chromeOpen: true, focusInChrome: true, cardOpen: true }, "chrome"],
    [{ selection: true }, "selection"],
    [{}, null],
  ];
  for (const [o, want] of cases) expect({ o, got: escapeTarget({ ...base, ...o }) }).toEqual({ o, got: want as never });
});

test("when the Pencil goes down, fingers already resting stop panning until they lift", () => {
  const next = routesOnPenDown(new Map([[1, "finger"], [2, "core"], [3, "mouse-pan"], [4, "palm"]] as const));
  expect([...next]).toEqual([[1, "palm"], [2, "core"], [3, "mouse-pan"], [4, "palm"]]);
  // A finger waiting while the pen is in use is the resting hand too.
  expect([...routesOnPenDown(new Map([[5, "held"]] as const))]).toEqual([[5, "palm"]]);
});

test("a section can be marked by keyboard: a box at the centre of the view, sized by arrows, never below 12 pixels", () => {
  const view = { x: 100, y: 50, scale: 2 };
  const size = { width: 800, height: 600 };
  const r = keyRectStart(view, size);
  expect(r).toEqual({ cx: 300, cy: 200, w: 120, h: 80 });
  expect(viewCentre(view, size)).toEqual({ x: 300, y: 200 });
  expect(keyRectStep(r, "ArrowRight", false, 2)).toEqual({ ...r, w: 128 });
  expect(keyRectStep(r, "ArrowDown", true, 2)).toEqual({ ...r, h: 112 });
  let small = r;
  for (let i = 0; i < 40; i++) small = keyRectStep(small, "ArrowLeft", true, 2)!;
  expect(small.w).toBe(6);
  expect(keyRectStep(r, "Enter", false, 2)).toBeNull();
  expect(keyRectShape(r)).toEqual({ rect: { x: 240, y: 160, w: 120, h: 80 } });
});

test("a finger the page routes to draw is drawn at once after the pen: the page's palm guard is the only palm rule", () => {
  const core = createCaptureCore({ style: () => canvasStyle("pen", 1, false), seed: 1, palm: CANVAS_PALM });
  const rec = (kind: PointerRecord["kind"], pointerType: string, pointerId: number, timeStamp: number): PointerRecord => ({ kind, pointerType, pointerId, timeStamp, x: timeStamp, y: 0, pressure: 0.5 });
  core.handle(rec("down", "pen", 1, 0));
  core.handle(rec("up", "pen", 1, 10));
  // 600 ms after the pen: past the page's half second, inside the core's own default grace.
  expect(core.handle(rec("down", "touch", 7, 610)).map((e) => e.type)).toEqual(["start"]);
});
