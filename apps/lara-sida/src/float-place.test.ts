import { describe, expect, test } from "bun:test";
import { besidePill, besideSelection, inside } from "./float-place.ts";

const area = { x: 0, y: 0, w: 1000, h: 800 };

describe("inside", () => {
  test("pulled back inside with a margin", () => {
    expect(inside({ x: -50, y: 790 }, { w: 100, h: 40 }, area)).toEqual({ x: 8, y: 752 });
  });
  test("larger than the area: top left at the margin", () => {
    expect(inside({ x: 300, y: 300 }, { w: 2000, h: 40 }, area)).toEqual({ x: 8, y: 300 });
  });
});

describe("besidePill", () => {
  const size = { w: 240, h: 200 };
  test("a pill standing on the left: the panel to its right, level with the button", () => {
    expect(besidePill(size, { x: 12, y: 380, w: 44, h: 44 }, { x: 8, y: 300, w: 54, h: 250 }, area)).toEqual({ x: 70, y: 302 });
  });
  test("a pill standing on the right: the panel to its left", () => {
    expect(besidePill(size, { x: 940, y: 380, w: 44, h: 44 }, { x: 936, y: 300, w: 54, h: 250 }, area).x).toBe(936 - 8 - 240);
  });
  test("a pill lying at the bottom: the panel above it, centred on the button", () => {
    expect(besidePill(size, { x: 478, y: 740, w: 44, h: 44 }, { x: 400, y: 736, w: 200, h: 54 }, area)).toEqual({ x: 380, y: 736 - 8 - 200 });
  });
  test("near an edge it stays whole on the screen", () => {
    const at = besidePill(size, { x: 12, y: 10, w: 44, h: 44 }, { x: 8, y: 4, w: 54, h: 250 }, area);
    expect(at.y).toBe(8);
  });
});

describe("besideSelection", () => {
  const bar = { w: 300, h: 52 };
  test("under the selection, centred on it", () => {
    expect(besideSelection(bar, { x: 300, y: 100, w: 200, h: 100 }, area)).toEqual({ x: 250, y: 212 });
  });
  test("over it when there is no room under it", () => {
    expect(besideSelection(bar, { x: 300, y: 600, w: 200, h: 180 }, area)).toEqual({ x: 250, y: 600 - 12 - 52 });
  });
  test("a selection filling the screen: the bar inside it, at the bottom", () => {
    expect(besideSelection(bar, { x: 0, y: 0, w: 1000, h: 800 }, area).y).toBe(800 - 8 - 52);
  });
});
