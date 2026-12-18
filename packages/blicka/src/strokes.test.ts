import { expect, test } from "bun:test";
import { stroke, line } from "../../linje/src/test-fixtures.ts";
import { strokesToSvg } from "./strokes.ts";

test("draws each stroke as a filled path on a page of the given size", () => {
  const svg = strokesToSvg({ strokes: [stroke(line(5)), stroke(line(3), { tool: "eraser", id: "e" })], width: 200, height: 100 });
  expect(svg).toContain('viewBox="0 0 200 100"');
  expect(svg.match(/<path /g)?.length).toBe(2);
  expect(svg).toContain('fill="#223344"');
  expect(svg).toContain('fill="#ffffff" fill-opacity="1"');
});

test("escapes a hostile colour", () => {
  const svg = strokesToSvg({ strokes: [stroke(line(3), { color: '"/><script>' })], width: 10, height: 10 });
  expect(svg).not.toContain("<script>");
});

test("refuses a page with no size", () => {
  expect(() => strokesToSvg({ strokes: [], width: 0, height: 10 })).toThrow(RangeError);
});
