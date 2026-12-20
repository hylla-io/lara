import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import type { Glyph, Hand } from "./form.ts";
import { isMathKey, mathKey, mathView, scaleGlyph, smallRatio, textKeyOf, withScript } from "./roles.ts";
import { write } from "./write.ts";

const dot = (x: number, y: number): Glyph => ({ paths: [[{ x, y }, { x: x + 0.1, y: y - 0.3 }]], advance: 0.4 });
const hand = (glyphs: Record<string, readonly Glyph[]>): Hand => ({ ...BUILTIN_HAND, glyphs: { ...BUILTIN_HAND.glyphs, ...glyphs } });

describe("maths and text roles", () => {
  test("keys", () => {
    expect(mathKey("x")).toBe("math:x");
    expect(mathKey("math:x")).toBe("math:x");
    expect(isMathKey("math:integral")).toBe(true);
    expect(isMathKey("x")).toBe(false);
    expect(textKeyOf("math:x")).toBe("x");
    expect(textKeyOf("x")).toBe("x");
  });

  test("a maths x differs from a text x; maths falls back to text where it has no shape", () => {
    const h = hand({ x: [dot(0, 0)], "math:x": [dot(0.2, 0)] });
    const m = mathView(h);
    expect(m.glyphs.x).toEqual([dot(0.2, 0)]);
    expect(h.glyphs.x).toEqual([dot(0, 0)]);
    expect(m.glyphs.y).toBe(h.glyphs.y!);
    expect(mathView(BUILTIN_HAND)).toBe(BUILTIN_HAND);
    // Text writing never sees the maths shape.
    const a = write("x", h, { seed: 1, size: 10 }).strokes[0]!.samples[0]!;
    const b = write("x", m, { seed: 1, size: 10 }).strokes[0]!.samples[0]!;
    expect(a.x).not.toBe(b.x);
  });
});

describe("all caps", () => {
  test("scaleGlyph scales about the baseline and the left edge", () => {
    const g = scaleGlyph({ ...dot(0.5, -1), entry: { x: 0.5, y: -1 } }, 0.5);
    expect(g.paths[0]![0]).toEqual({ x: 0.25, y: -0.5 });
    expect(g.advance).toBe(0.2);
    expect(g.entry).toEqual({ x: 0.25, y: -0.5 });
  });

  test("an untrained small letter is the capital made smaller; a trained one is kept", () => {
    const A = dot(0, 0);
    const own = dot(0.3, 0);
    const h = hand({ A: [A], b: [own] });
    const caps = withScript(h, { allCaps: true, own: ["A", "b"] });
    expect(caps.glyphs.a).toEqual([scaleGlyph(A, smallRatio(h))]);
    expect(caps.glyphs.b).toEqual([own]);
    // A capital not yet written: the built-in capital, smaller.
    expect(caps.glyphs.z).toEqual(BUILTIN_HAND.glyphs.Z!.map((g) => scaleGlyph(g, smallRatio(h))));
    // Twice is the same as once.
    expect(withScript(caps, { allCaps: true, own: ["A", "b"] })).toEqual(caps);
  });

  test("turning all caps off gives the built-in small letters back, and keeps trained ones", () => {
    const h = withScript(hand({ b: [dot(0.3, 0)] }), { allCaps: true, own: ["b"] });
    const off = withScript(h, { allCaps: false, own: ["b"] });
    expect(off.glyphs.a).toBe(BUILTIN_HAND.glyphs.a!);
    expect(off.glyphs.b).toEqual([dot(0.3, 0)]);
  });

  test("written back: a capital is drawn larger than the small letter of the same shape", () => {
    const caps = withScript(BUILTIN_HAND, { allCaps: true, own: [] });
    const height = (t: string): number => {
      const ys = write(t, caps, { seed: 3, size: 100, settings: { jitterScale: 0 } }).strokes.flatMap((s) => s.samples.map((q) => q.y));
      return Math.max(...ys) - Math.min(...ys);
    };
    expect(height("E")).toBeGreaterThan(height("e") * 1.2);
    expect(height("e") / height("E")).toBeCloseTo(smallRatio(BUILTIN_HAND), 1);
  });
});
