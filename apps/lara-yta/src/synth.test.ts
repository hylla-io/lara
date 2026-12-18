import { describe, expect, test } from "bun:test";
import { validateStroke } from "linje";
import { synthPage } from "./synth.ts";

describe("synthetic handwriting", () => {
  test("is the same for a seed, valid, and sampled at the rate", () => {
    const a = synthPage({ words: 5, rate: 230, tool: "pen", seed: 1 });
    const b = synthPage({ words: 5, rate: 230, tool: "pen", seed: 1 });
    expect(a).toEqual(b);
    for (const s of a) validateStroke(s);
    const s = a[0]!.samples;
    expect(s[1]!.t - s[0]!.t).toBeCloseTo(1000 / 230);
  });
});
