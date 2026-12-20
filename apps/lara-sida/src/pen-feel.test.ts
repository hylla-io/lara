import { describe, expect, test } from "bun:test";
import { defaultDevicePressure, devicePressure, type Sample, strokePath } from "linje";
import { createPenFeel, keptSample, penStyle, storedPressure } from "./pen-feel.ts";
import { DEFAULT_PEN, pathOptions, pressureCurve, steadySamples } from "./pen-profile.ts";

const wobble = (n: number): Sample[] => Array.from({ length: n }, (_, i) => ({ x: i * 3 + (i % 3), y: Math.sin(i * 0.7) * 6 + (i % 2 ? 1.5 : -1.5), t: i * 8, pressure: 0.05 + 0.6 * Math.abs(Math.sin(i * 0.3)) }));

describe("the stored pressure", () => {
  test("linje's default curve reads it as the chosen curve reads the raw reading", () => {
    for (const choice of ["light", "firm"] as const) {
      for (let k = 0; k <= 100; k++) {
        const raw = k / 100;
        const kept = storedPressure(raw, choice);
        expect(kept).toBeGreaterThanOrEqual(0);
        expect(kept).toBeLessThanOrEqual(1);
        expect(devicePressure(kept, defaultDevicePressure)).toBeCloseTo(devicePressure(raw, pressureCurve(choice)), 9);
      }
    }
    expect(storedPressure(0.3, "even")).toBe(0.3);
  });

  test("a stroke kept with the curve draws as training draws it with that curve", () => {
    const raw = wobble(30);
    const meta = { id: "s", tool: "pen" as const, color: "#000", baseWidth: 3, seed: 2, device: "pencil" as const };
    for (const pressure of ["light", "firm"] as const) {
      const kept = raw.map((s) => keptSample(s, { pressure }, "pencil"));
      const trained = strokePath({ meta, samples: raw }, pathOptions({ ...DEFAULT_PEN, pressure }));
      const notebook = strokePath({ meta, samples: kept });
      // The same widths at the readings; between them linje blends pressures before its curve, so
      // a resampled point may differ by a few hundredths of a pixel.
      const nums = (d: string): number[] => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
      const a = nums(trained.d);
      const b = nums(notebook.d);
      expect(b.length).toBe(a.length);
      for (let i = 0; i < a.length; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThanOrEqual(0.05);
    }
  });

  test("a finger or a mouse keeps its pressure", () => {
    const s = { x: 1, y: 2, t: 0, pressure: 0.3 };
    expect(keptSample(s, { pressure: "firm" }, "touch")).toBe(s);
  });
});

describe("the pen's readings as they come", () => {
  for (const steady of [0, 0.25, 0.9]) {
    test(`kept one at a time, they are steadySamples of the whole at the lift (steady ${steady})`, () => {
      const raw = wobble(40);
      const feel = createPenFeel({ pressure: "even", steady }, "pencil");
      let fixedBefore: Sample[] = [];
      for (let n = 1; n <= raw.length; n += 1 + (n % 3)) {
        feel.take(raw.slice(0, n));
        // What was final stays final: a frame never redraws an older piece differently.
        expect(feel.fixed.slice(0, fixedBefore.length)).toEqual(fixedBefore);
        fixedBefore = [...feel.fixed];
        expect(feel.all()).toEqual(steadySamples(raw.slice(0, n), steady));
      }
      feel.take(raw);
      expect(feel.all()).toEqual(steadySamples(raw, steady));
      expect(feel.pending).toEqual(raw[raw.length - 1]!);
    });
  }

  test("the readings are kept through the chosen curve too", () => {
    const raw = wobble(10);
    const feel = createPenFeel({ pressure: "light", steady: 0 }, "pencil");
    feel.take(raw);
    expect(feel.all().map((s) => s.pressure)).toEqual(raw.map((s) => storedPressure(s.pressure, "light")));
  });
});

describe("the style", () => {
  test("the Pen takes the profile's tip and width; the Pencil stays a pencil", () => {
    expect(penStyle("pen", { tip: "fineliner", width: 3 }, 1, 1)).toEqual({ tool: "marker", baseWidth: 3 });
    expect(penStyle("pen", { tip: "pen", width: 3 }, 0.5, 2)).toEqual({ tool: "pen", baseWidth: 0.75 });
    expect(penStyle("pencil", { tip: "fineliner", width: 4 }, 1, 1)).toEqual({ tool: "pencil", baseWidth: 4 });
  });
});
