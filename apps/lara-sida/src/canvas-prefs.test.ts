import { expect, test } from "bun:test";
import { routePointer } from "./canvas-input.ts";
import { clearQuestion, fingerDraws, PAPER_STEP, paperMarks, parseFinger, parsePaper, touchPenSeen, paperStep, parseOneFingerPan, parsePenInUse } from "./canvas-prefs.ts";

const rect = { minX: 0, minY: 0, maxX: 100, maxY: 70 };

test("paper is plain unless a ruling was chosen", () => {
  expect(parsePaper(null)).toBe("plain");
  expect(parsePaper("grid")).toBe("grid");
  expect(parsePaper("wallpaper")).toBe("plain");
  expect(paperMarks("plain", rect, 1)).toEqual({ step: PAPER_STEP, lines: [], dots: [] });
});

test("lines, grid and dots fall on the same canvas places whatever the view, so they move with the ink", () => {
  expect(paperMarks("lines", rect, 1).lines).toEqual([[0, 0, 100, 0], [0, 32, 100, 32], [0, 64, 100, 64]]);
  const shifted = paperMarks("lines", { minX: 10, minY: 10, maxX: 110, maxY: 80 }, 1).lines.map((l) => l[1]);
  expect(shifted).toEqual([32, 64]);
  const grid = paperMarks("grid", rect, 1).lines;
  expect(grid.filter((l) => l[0] === l[2]).map((l) => l[0])).toEqual([0, 32, 64, 96]);
  expect(paperMarks("dots", rect, 1).dots).toEqual([[0, 0], [32, 0], [64, 0], [96, 0], [0, 32], [32, 32], [64, 32], [96, 32], [0, 64], [32, 64], [64, 64], [96, 64]]);
});

test("zoomed far out, the ruling thins so lines stay apart on screen, and a huge view stays under the cap", () => {
  expect(paperMarks("lines", rect, 0.1).step).toBe(128);
  const far = paperMarks("dots", { minX: 0, minY: 0, maxX: 1e6, maxY: 1e6 }, 1);
  expect(far.dots.length).toBeLessThanOrEqual(12_000);
});

test("finger draws: as chosen; when not chosen, on a phone only", () => {
  expect(parseFinger("on")).toBe("on");
  expect(parseFinger("maybe")).toBeNull();
  // [setting, phone, draws]
  const cases: [ReturnType<typeof parseFinger>, boolean, boolean][] = [
    [null, true, true],
    [null, false, false],
    ["on", false, true],
    ["on", true, true],
    ["off", true, false],
    ["off", false, false],
  ];
  for (const [setting, phone, draws] of cases) expect(fingerDraws(setting, phone)).toBe(draws);
});

test("with finger draws on, one finger draws even after a pen; off, it moves the canvas; a stroke in progress keeps the device's rule", () => {
  const route = (fd: boolean, drawing = false): string =>
    routePointer({ pointerType: "touch", penSeen: touchPenSeen({ penSeen: true, fingerDraws: fd, drawing }), panKey: false, drawing, fingers: 0 });
  expect(route(true)).toBe("draw");
  expect(route(false)).toBe("pan");
  expect(route(true, true)).toBe("constrain");
  // A second finger on a finger's own stroke pans, even where a pen was seen: it never shapes a finger's stroke.
  expect(routePointer({ pointerType: "touch", penSeen: touchPenSeen({ penSeen: true, fingerDraws: true, drawing: true, fingerDrawing: true }), panKey: false, drawing: true, fingers: 1 })).toBe("pan");
});

test("clearing asks first, in plain words", () => {
  expect(clearQuestion(1)).toBe("Clear all 1 stroke from this page? Undo brings them back.");
  expect(clearQuestion(12)).toContain("12 strokes");
});

test("a few tiles drawn again line up with the ruling of the whole view", () => {
  // A view with too many dots at the finest spacing takes a wider one.
  const view = { minX: 0, minY: 0, maxX: 8000, maxY: 6000 };
  const step = paperStep("dots", view, 1);
  expect(step).toBeGreaterThan(PAPER_STEP);
  const tile = { minX: 256, minY: 256, maxX: 512, maxY: 512 };
  // Alone, the tile would take the finer spacing; given the view's, its dots are the view's dots.
  expect(paperMarks("dots", tile, 1).step).toBe(PAPER_STEP);
  const part = paperMarks("dots", tile, 1, step);
  const whole = paperMarks("dots", view, 1);
  const inTile = whole.dots.filter(([x, y]) => x >= 256 && x <= 512 && y >= 256 && y <= 512);
  expect(part.dots).toEqual(inTile);
});

test("one finger moves the page while writing: off unless chosen", () => {
  expect(parseOneFingerPan(null)).toBe(false);
  expect(parseOneFingerPan("off")).toBe(false);
  expect(parseOneFingerPan("on")).toBe(true);
});

test("how long the pen counts as in use: 8 seconds unless one of the choices was made", () => {
  expect(parsePenInUse(null)).toBe(8);
  expect(parsePenInUse("15")).toBe(15);
  expect(parsePenInUse("9")).toBe(8);
  expect(parsePenInUse("abc")).toBe(8);
});
