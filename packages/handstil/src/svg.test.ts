import { expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { toSvg } from "./svg.ts";
import { write } from "./write.ts";

test("one path per stroke, a named picture, a finite view box", () => {
  const w = write("Hi", BUILTIN_HAND, { seed: 1 });
  const svg = toSvg({ strokes: w.strokes, title: "Hi <there> & \"you\"", profile: w.widthProfile });
  expect(svg.startsWith("<svg")).toBe(true);
  expect(svg.match(/<path /g)!.length).toBe(w.strokes.length);
  expect(svg).toContain('role="img"');
  expect(svg).toContain("<title id=\"handstil-title\">Hi &#60;there&#62; &#38; &#34;you&#34;</title>");
  const box = /viewBox="([^"]+)"/.exec(svg)![1]!.split(" ").map(Number);
  expect(box.every(Number.isFinite)).toBe(true);
  expect(box[2]!).toBeGreaterThan(0);
});

test("the same writing renders to the same string", () => {
  const a = write("same", BUILTIN_HAND, { seed: 4 });
  expect(toSvg({ strokes: a.strokes, title: "s" })).toBe(toSvg({ strokes: write("same", BUILTIN_HAND, { seed: 4 }).strokes, title: "s" }));
});

test("nothing written still gives a valid picture", () => {
  expect(toSvg({ strokes: [], title: "empty", background: "#fff" })).toContain('viewBox="-4 -4 8 8"');
});
