import { describe, expect, test } from "bun:test";
import { freeFromGround, groundOf, inkKeptLine, inkRemovedLine, isEmptySection, movePlan, nearView, outlineStyle, sectionChrome, sectionsInLasso, segmentsMeet, selectionWords } from "./section-objects.ts";

const rest = { marking: false, chosen: false, open: false, hot: false };

describe("what of a section shows", () => {
  const cases: [string, Parameters<typeof sectionChrome>[0], Partial<typeof rest>, ReturnType<typeof sectionChrome>][] = [
    ["a converted section at rest is only its content", { state: "converted" }, {}, { outline: "none", handle: false }],
    ["selected, it has a plain frame and its handle", { state: "converted" }, { chosen: true }, { outline: "plain", handle: true }],
    ["its card open, the same", { state: "converted" }, { open: true }, { outline: "plain", handle: true }],
    ["its handle focused, the same", { state: "converted" }, { hot: true }, { outline: "plain", handle: true }],
    ["being read, its status stays in sight", { state: "converting" }, {}, { outline: "busy", handle: true }],
    ["failed, its status stays in sight", { state: "failed" }, {}, { outline: "faint", handle: true }],
    ["changed on two devices, it says so", { state: "converted", conflict: { versions: [] } }, {}, { outline: "faint", handle: true }],
    ["not converted, at rest: only its ink", { state: "ink" }, {}, { outline: "none", handle: false }],
    ["not converted, while marking: a faint outline and its handle", { state: "ink" }, { marking: true }, { outline: "faint", handle: true }],
    ["converted, while marking: still only its content", { state: "converted" }, { marking: true }, { outline: "none", handle: false }],
  ];
  for (const [name, r, ctx, want] of cases) test(name, () => expect(sectionChrome(r, { ...rest, ...ctx })).toEqual(want));
  test("no outline at rest is drawn at all", () => {
    expect(outlineStyle("none")).toBeNull();
    expect(outlineStyle("plain")?.accent).toBe(true);
  });
});

describe("an empty section", () => {
  test("has no ink and no result and is not converted", () => {
    expect(isEmptySection({ state: "ink", strokeIds: [] })).toBe(true);
    expect(isEmptySection({ state: "ink", strokeIds: ["a"] })).toBe(false);
    expect(isEmptySection({ state: "converted", strokeIds: [], result: { kind: "text", text: "typed" } })).toBe(false);
    expect(isEmptySection({ state: "converting", strokeIds: [] })).toBe(false);
  });
  test("with the page's ink known, a section whose strokes are all gone is empty", () => {
    expect(isEmptySection({ state: "ink", strokeIds: ["gone"] }, () => false)).toBe(true);
    expect(isEmptySection({ state: "ink", strokeIds: ["gone", "here"] }, (id) => id === "here")).toBe(false);
  });
});

describe("a lasso takes sections whole", () => {
  const sections = [
    { id: "a", rect: { x: 100, y: 100, w: 50, h: 40 } },
    { id: "b", rect: { x: 300, y: 100, w: 50, h: 40 } },
  ];
  const tap = { area: 64, radius: 12 };
  const square = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  test("around it", () => expect(sectionsInLasso(square(80, 80, 200, 200), sections, tap)).toEqual(["a"]));
  test("over one corner only", () => expect(sectionsInLasso(square(140, 130, 220, 220), sections, tap)).toEqual(["a"]));
  test("inside it", () => expect(sectionsInLasso(square(110, 110, 120, 120), sections, tap)).toEqual(["a"]));
  test("an edge crossing it, no point inside either", () => expect(sectionsInLasso([{ x: 90, y: 120 }, { x: 160, y: 118 }, { x: 160, y: 300 }, { x: 90, y: 300 }], sections, tap)).toEqual(["a"]));
  test("both", () => expect(sectionsInLasso(square(0, 0, 500, 500), sections, tap)).toEqual(["a", "b"]));
  test("near but apart: none", () => expect(sectionsInLasso(square(160, 80, 290, 200), sections, tap)).toEqual([]));
  test("a tap takes the one under it", () => expect(sectionsInLasso([{ x: 305, y: 95 }], sections, tap)).toEqual(["b"]));
  test("segments that touch meet; parallel apart do not", () => {
    expect(segmentsMeet({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 5 })).toBe(true);
    expect(segmentsMeet({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 })).toBe(false);
  });
});

describe("a mixed selection", () => {
  test("is named in plain words", () => {
    expect(selectionWords(1, 0)).toBe("1 section selected");
    expect(selectionWords(2, 3)).toBe("2 sections and 3 strokes selected");
    expect(selectionWords(0, 1)).toBe("1 stroke selected");
    expect(selectionWords(0, 0)).toBe("");
  });
  test("loose strokes alone move on the page; with a section, or a stroke a section holds, as one turn", () => {
    expect(movePlan({ sections: [], strokes: ["s1"] }, new Set())).toEqual({ via: "page", refs: ["stroke:s1"] });
    expect(movePlan({ sections: ["r1"], strokes: ["s1"] }, new Set())).toEqual({ via: "turn", refs: ["section:r1", "stroke:s1"] });
    expect(movePlan({ sections: [], strokes: ["s1"] }, new Set(["s1"])).via).toBe("turn");
  });
});

test("near the view: within a margin of the screen, on any side", () => {
  const screen = { width: 1000, height: 800 };
  expect(nearView({ x: 100, y: 100, w: 10, h: 10 }, screen, 0)).toBe(true);
  expect(nearView({ x: -1500, y: 100, w: 10, h: 10 }, screen, 1000)).toBe(false);
  expect(nearView({ x: -900, y: 100, w: 10, h: 10 }, screen, 1000)).toBe(true);
  expect(nearView({ x: 100, y: 2900, w: 10, h: 10 }, screen, 800)).toBe(false);
});

test("the words for the original ink", () => {
  expect(inkRemovedLine(30)).toBe("The original ink was removed after 30 days.");
  expect(inkRemovedLine(1)).toBe("The original ink was removed after 1 day.");
  expect(inkKeptLine("7d", false)).toBe("Your original ink is removed 7 days after converting.");
  expect(inkKeptLine("7d", true)).toBe("Your original ink is kept.");
  expect(inkKeptLine("forever", false)).toBe("Your original ink is kept, within Keep at most.");
  expect(inkKeptLine("1y", false)).toBe("Your original ink is removed 1 year after converting.");
  expect(inkKeptLine("90d", false)).toBe("Your original ink is removed 90 days after converting.");
  expect(inkRemovedLine(365)).toBe("The original ink was removed after 1 year.");
  // "Do not keep it": one choice in Settings › Storage, said plainly where it shows.
  expect(inkKeptLine("0d", false)).toBe("Your original ink is removed once converted.");
  expect(inkRemovedLine(0)).toBe("The original ink was removed once converted, as Settings › Storage says.");
  expect(inkRemovedLine(3, "size")).toBe("The original ink was removed to keep your notes within Keep at most (Settings › Storage).");
});

describe("a picture kept with the old paper's colour", () => {
  const px = (rgba: number[][]): number[] => rgba.flat();
  const CREAM = [246, 239, 220, 255];
  test("its ground is the colour of its four opaque corners", () => {
    expect(groundOf(px([CREAM, CREAM, CREAM, CREAM]), 2, 2)).toEqual([246, 239, 220]);
    expect(groundOf(px([CREAM, [0, 0, 0, 0], CREAM, CREAM]), 2, 2)).toBeNull();
    expect(groundOf(px([CREAM, [0, 0, 0, 255], CREAM, CREAM]), 2, 2)).toBeNull();
  });
  test("the ground goes clear, the ink is shown as the paper says, an edge keeps part of its opacity", () => {
    const data = px([CREAM, [40, 40, 60, 255], [200, 195, 180, 255], CREAM]);
    freeFromGround(data, [246, 239, 220], (c) => [255 - c[0], 255 - c[1], 255 - c[2]]);
    expect(data.slice(0, 4)).toEqual([246, 239, 220, 0]);
    expect(data.slice(4, 8)).toEqual([215, 215, 195, 255]);
    expect(data[11]!).toBeGreaterThan(0);
    expect(data[11]!).toBeLessThan(255);
    expect(data.slice(12, 16)).toEqual([246, 239, 220, 0]);
  });
  test("with no ground, only the colours change", () => {
    const data = px([[0, 0, 0, 0], [10, 20, 30, 200]]);
    freeFromGround(data, null, () => [1, 2, 3]);
    expect(data).toEqual([0, 0, 0, 0, 1, 2, 3, 200]);
  });
});
