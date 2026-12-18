import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { compactGlyph } from "./compact.ts";
import { type Hand, HandError } from "./form.ts";
import { validateStroke } from "./linje.ts";
import { strokesAt, write } from "./write.ts";

const still = { jitterScale: 0, slant: 0 };

describe("write", () => {
  test("the same seed writes the same strokes", () => {
    const a = write("Hello, world 42", BUILTIN_HAND, { seed: 9 });
    const b = write("Hello, world 42", BUILTIN_HAND, { seed: 9 });
    expect(a).toEqual(b);
  });

  test("another seed writes another instance of the same text", () => {
    const a = write("hello", BUILTIN_HAND, { seed: 1 });
    const b = write("hello", BUILTIN_HAND, { seed: 2 });
    expect(a.strokes.length).toBe(b.strokes.length);
    expect(a.strokes[0]!.samples).not.toEqual(b.strokes[0]!.samples);
  });

  test("with no jitter and no slant, an l's stem stands where the glyph says", () => {
    const w = write("l", BUILTIN_HAND, { seed: 3, x: 100, y: 200, size: 100, settings: still });
    const first = w.strokes[0]!.samples[0]!;
    expect(first.x).toBeCloseTo(114, 6);
    expect(first.y).toBeCloseTo(125, 6);
  });

  test("slant leans tall strokes forward", () => {
    const w = write("l", BUILTIN_HAND, { seed: 3, size: 100, settings: { jitterScale: 0, slant: 10 } });
    const top = w.strokes[0]!.samples[0]!;
    expect(top.x).toBeCloseTo(14 + 75 * Math.tan((10 * Math.PI) / 180), 6);
  });

  test("the jitter is smooth: it moves neighbouring points by nearly the same amount", () => {
    const opts = { seed: 11, size: 100 };
    const ideal = write("minimum", BUILTIN_HAND, { ...opts, settings: { jitterScale: 0 } });
    const loose = write("minimum", BUILTIN_HAND, { ...opts, settings: { jitterScale: 1, baselineWander: 0 } });
    let biggest = 0;
    let biggestStep = 0;
    ideal.strokes.forEach((s, k) => {
      const other = loose.strokes[k]!.samples;
      expect(other.length).toBe(s.samples.length);
      let prev: [number, number] | undefined;
      s.samples.forEach((q, i) => {
        const d: [number, number] = [other[i]!.x - q.x, other[i]!.y - q.y];
        biggest = Math.max(biggest, Math.hypot(...d));
        if (prev) biggestStep = Math.max(biggestStep, Math.hypot(d[0] - prev[0], d[1] - prev[1]));
        prev = d;
      });
    });
    expect(biggest).toBeGreaterThan(0.3);
    expect(biggestStep).toBeLessThan(biggest / 2);
  });

  test("every stroke is a valid linje stroke with time running forward", () => {
    const w = write("Ab9 ∫x", BUILTIN_HAND, { seed: 5 });
    for (const s of w.strokes) expect(() => validateStroke(s)).not.toThrow();
    w.timeline.forEach((span, i) => {
      expect(span.end).toBeGreaterThan(span.start);
      if (i > 0) expect(span.start).toBe(w.timeline[i - 1]!.end + BUILTIN_HAND.settings.liftMs);
    });
    expect(w.duration).toBe(w.timeline[w.timeline.length - 1]!.end);
  });

  test("pressure tapers at a stroke's ends and a firmer hand presses harder", () => {
    const soft = write("l", BUILTIN_HAND, { seed: 1, settings: { jitterScale: 0 }, tool: { ...pen(), pressure: 0.2 } });
    const firm = write("l", BUILTIN_HAND, { seed: 1, settings: { jitterScale: 0 }, tool: { ...pen(), pressure: 0.8 } });
    const s = soft.strokes[0]!.samples;
    const mid = s[Math.floor(s.length / 2)]!.pressure;
    expect(s[0]!.pressure).toBeLessThan(mid);
    expect(firm.strokes[0]!.samples[Math.floor(s.length / 2)]!.pressure).toBeGreaterThan(mid);
  });

  test("boxes: one per character, advancing, with a new baseline after a line break", () => {
    const w = write("ab c\nd", BUILTIN_HAND, { seed: 1, size: 10, settings: { jitterScale: 0 } });
    expect(w.boxes.map((b) => b.char)).toEqual(["a", "b", " ", "c", "\n", "d"]);
    expect(w.boxes[1]!.x).toBeGreaterThan(w.boxes[0]!.x);
    expect(w.boxes[0]!.key).toBe("a");
    expect(w.boxes[2]!.key).toBeUndefined();
    expect(w.boxes[5]!.baseline).toBeCloseTo(BUILTIN_HAND.settings.lineHeight * 10, 6);
    expect(w.boxes[5]!.x).toBe(0);
    expect(w.boxes[0]!.ink).toBeDefined();
    expect(w.boxes[2]!.ink).toBeUndefined();
  });

  test("a character the hand lacks is a gap and is reported", () => {
    const w = write("a☃b", BUILTIN_HAND, { seed: 1 });
    expect(w.missing).toEqual(["☃"]);
    expect(w.boxes[1]!.width).toBeGreaterThan(0);
  });

  test("variants are picked by seed, and every variant shows up across seeds", () => {
    const one = compactGlyph({ data: "0,0 10,-50 20,0", advance: 30 });
    const two = compactGlyph({ data: "0,-50 10,0 20,-50", advance: 30 });
    const hand: Hand = { ...BUILTIN_HAND, glyphs: { v: [one, two] } };
    const firstY = (seed: number): number => write("v", hand, { seed, settings: still }).strokes[0]!.samples[0]!.y;
    const seen = new Set(Array.from({ length: 20 }, (_, s) => firstY(s)));
    expect(seen.size).toBe(2);
    expect(firstY(4)).toBe(firstY(4));
  });

  test("joined writing joins where exit meets entry, and only then", () => {
    const hump = compactGlyph({ data: "0,0 10,-50 20,-20 30,0", advance: 30, joins: true });
    const hand: Hand = { ...BUILTIN_HAND, glyphs: { n: [hump] } };
    const apart = write("nnn", hand, { seed: 1, settings: { ...still, joined: false } });
    const joined = write("nnn", hand, { seed: 1, settings: { ...still, joined: true } });
    expect(apart.strokes.length).toBe(3);
    expect(joined.strokes.length).toBe(1);
    expect(joined.boxes.map((b) => b.joined)).toEqual([false, true, true]);
    const split = write("n n", hand, { seed: 1, settings: { ...still, joined: true } });
    expect(split.strokes.length).toBe(2);
  });

  test("a seed outside 32 bits is refused", () => {
    expect(() => write("a", BUILTIN_HAND, { seed: -1 })).toThrow(HandError);
    expect(() => write("a", BUILTIN_HAND, { seed: 1.5 })).toThrow(HandError);
  });
});

describe("strokesAt", () => {
  test("replays: nothing at the start, part-way in the middle, all at the end", () => {
    const w = write("hi", BUILTIN_HAND, { seed: 2 });
    expect(strokesAt(w, -1)).toEqual([]);
    const mid = strokesAt(w, w.timeline[0]!.end / 2);
    expect(mid.length).toBe(1);
    expect(mid[0]!.samples.length).toBeLessThan(w.strokes[0]!.samples.length);
    expect(strokesAt(w, w.duration)).toEqual([...w.strokes]);
  });
});

function pen() {
  return { kind: "pen" as const, width: 0.05, handAngle: 60, azimuth: 200, pressure: 0.5, inkLevel: 1, leadSharpness: 1, color: "#000" };
}
