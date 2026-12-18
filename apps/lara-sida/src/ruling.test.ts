import { expect, test } from "bun:test";
import { paperHeight, parseRuling } from "./ruling.ts";

test("the ruling setting reads back, and anything else is lines", () => {
  expect(["none", "lines", "grid", "dots", "zigzag", null].map(parseRuling)).toEqual(["none", "lines", "grid", "dots", "lines", "lines"]);
});

test("the paper is a screen taller than the ink, never less than two screens", () => {
  expect(paperHeight({ inkBottom: 0, viewport: 800 })).toBe(1600);
  expect(paperHeight({ inkBottom: 2000.2, viewport: 800 })).toBe(2801);
});
