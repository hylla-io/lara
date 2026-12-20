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

test("the pen, the pencil and the fineliner each have an icon of their own", () => {
  const key = (n: "pen" | "pencil" | "fineliner") => JSON.stringify(iconShapes(n));
  expect(new Set([key("pen"), key("pencil"), key("fineliner")]).size).toBe(3);
  // The pen is a nib standing up; the pencil and fineliner lie at a slant: they differ in outline, not in a detail.
  expect(iconShapes("pen")[0]![1].d).not.toBe(iconShapes("pencil")[0]![1].d);
});
