import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { HandError, type Hand } from "./form.ts";
import { fittedHand } from "./test-hands.ts";
import { write } from "./write.ts";

/** Mean distance of every sample from where the ideal writing puts it, over several seeds. */
function meanFromIdeal(hand: Hand, text: string, clean: number): number {
  let sum = 0;
  let n = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const ideal = write(text, hand, { seed, size: 100, settings: { jitterScale: 0 } });
    const w = write(text, hand, { seed, size: 100, clean });
    w.strokes.forEach((s, i) =>
      s.samples.forEach((q, j) => {
        const r = ideal.strokes[i]!.samples[j]!;
        sum += Math.hypot(q.x - r.x, q.y - r.y);
        n += 1;
      }),
    );
  }
  return sum / n;
}

const STEPS = [1, 0.75, 0.5, 0.25, 0];

describe("clean", () => {
  test("left out, it writes exactly as clean 1", () => {
    const a = write("hello there", BUILTIN_HAND, { seed: 7 });
    expect(write("hello there", BUILTIN_HAND, { seed: 7, clean: 1 })).toEqual(a);
  });

  test("the writing strays further from the ideal at every step toward 0, on a drawn hand", () => {
    const d = STEPS.map((c) => meanFromIdeal(BUILTIN_HAND, "handwriting is minimum", c));
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeGreaterThan(d[i - 1]!);
    expect(d[4]!).toBeGreaterThan(1.5 * d[0]!);
  });

  test("and on a fitted letter, where the shape modes carry the person's spread", () => {
    const hand = fittedHand();
    expect(hand.glyphs.l![0]!.modes!.length).toBeGreaterThan(0);
    const d = STEPS.map((c) => meanFromIdeal(hand, "l l l l l l", c));
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeGreaterThan(d[i - 1]!);
  });

  test("clean 1 with no jitter is the ideal itself", () => {
    const hand = { ...BUILTIN_HAND, settings: { ...BUILTIN_HAND.settings, jitterScale: 0 } };
    expect(meanFromIdeal(hand, "abc", 1)).toBe(0);
    expect(meanFromIdeal(hand, "abc", 0)).toBeGreaterThan(0);
  });

  test("a value outside 0..1 is refused", () => {
    for (const clean of [-0.1, 1.5, Number.NaN]) expect(() => write("a", BUILTIN_HAND, { seed: 1, clean })).toThrow(HandError);
  });
});
