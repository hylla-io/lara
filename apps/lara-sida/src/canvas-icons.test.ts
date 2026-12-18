import { expect, test } from "bun:test";
import { ICON_NAMES, iconShapes } from "./canvas-icons.ts";

test("every notebook icon has at least one shape, each with its geometry", () => {
  expect(ICON_NAMES.length).toBeGreaterThan(10);
  for (const n of ICON_NAMES) {
    const shapes = iconShapes(n);
    expect(shapes.length).toBeGreaterThan(0);
    for (const [tag, attrs] of shapes) expect(tag === "path" ? "d" in attrs : tag === "rect" ? "width" in attrs : "r" in attrs).toBe(true);
  }
});
