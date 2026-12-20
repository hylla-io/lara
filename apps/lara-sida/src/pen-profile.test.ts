import { describe, expect, test } from "bun:test";
import { defaultDevicePressure, defaultProfiles, type Sample, strokePath } from "linje";
import { DEFAULT_PEN, parsePenProfile, pathOptions, penWords, pressureCurve, steadySamples, strokeStyle, widthProfile } from "./pen-profile.ts";

describe("the pen profile", () => {
  test("reads what it can and defaults the rest", () => {
    expect(parsePenProfile(null)).toEqual(DEFAULT_PEN);
    expect(parsePenProfile("not json")).toEqual(DEFAULT_PEN);
    expect(parsePenProfile('{"tip":"pencil","width":4.23,"pressure":"firm","steady":2}')).toEqual({ tip: "pencil", width: 4.2, pressure: "firm", steady: 1, predict: false });
    expect(parsePenProfile({ tip: "brush", width: 99, pressure: "hard", steady: -1 })).toEqual({ tip: "pen", width: 6, pressure: "even", steady: 0, predict: false });
    expect(parsePenProfile({ predict: true }).predict).toBe(true);
  });

  test("each tip is one of linje's width models", () => {
    expect(widthProfile("pen")).toBe(defaultProfiles.pen);
    expect(widthProfile("pencil")).toBe(defaultProfiles.pencil);
    const f = widthProfile("fineliner");
    expect(f).toBe(defaultProfiles.marker);
    expect(f.maxScale - f.minScale).toBeLessThan(defaultProfiles.pen.maxScale - defaultProfiles.pen.minScale);
    // The tip rides in the stroke's own meta, so it draws the same everywhere.
    expect(strokeStyle({ ...DEFAULT_PEN, tip: "fineliner" }, "#000").tool).toBe("marker");
    expect(strokeStyle({ ...DEFAULT_PEN, tip: "pencil", width: 4 }, "#111")).toEqual({ tool: "pencil", color: "#111", baseWidth: 4, snap: false });
  });

  test("a light touch counts for more, a firm press for less", () => {
    expect(pressureCurve("even")).toBe(defaultDevicePressure);
    expect(pressureCurve("light").gamma).toBeLessThan(defaultDevicePressure.gamma);
    expect(pressureCurve("firm").gamma).toBeGreaterThan(defaultDevicePressure.gamma);
  });

  test("the same stroke draws wider at a light press with the light curve", () => {
    const samples: Sample[] = Array.from({ length: 12 }, (_, i) => ({ x: i * 4, y: 0, t: i * 8, pressure: 0.2 }));
    const stroke = { meta: { id: "s", tool: "pen" as const, color: "#000", baseWidth: 3, seed: 1, device: "pencil" as const }, samples };
    const h = (p: "light" | "firm"): number => {
      const b = strokePath(stroke, pathOptions({ ...DEFAULT_PEN, pressure: p })).bounds!;
      return b.maxY - b.minY;
    };
    expect(h("light")).toBeGreaterThan(h("firm"));
  });

  test("steadying smooths the wobble and ends where the pen lifted", () => {
    const zig: Sample[] = Array.from({ length: 20 }, (_, i) => ({ x: i * 5, y: i % 2 === 0 ? 0 : 4, t: i * 8, pressure: 0.5 }));
    const wobble = (s: readonly Sample[]): number => s.slice(2, -2).reduce((a, q, i) => a + Math.abs(q.y - s[i + 1]!.y), 0);
    const out = steadySamples(zig, 0.8);
    expect(wobble(out)).toBeLessThan(wobble(zig) / 2);
    expect(out[out.length - 1]).toEqual(zig[zig.length - 1]!);
    expect(out[0]).toEqual(zig[0]!);
    expect(steadySamples(zig, 0)).toEqual(zig);
  });

  test("in one line", () => {
    // The width in points on the glass (a point is 1/72 inch), never pixels.
    expect(penWords(DEFAULT_PEN)).toBe("Pen, 1.6 pt, even, a little steadied");
  });
});
