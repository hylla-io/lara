import { describe, expect, test } from "bun:test";
import {
  backToInk, chooseKind, closeOpen, failConverting, finishConverting, joinOpen, membersOf, newSection, rasterise,
  RasterError, type RasterTarget, sectionRect, SectionStateError, startConverting, strokeInRegion, type Surface2D,
} from "./sections.ts";
import { line, strokeOf } from "./test-support.ts";

const inside = strokeOf("in", line([10, 10], [40, 10], 10));
const half = strokeOf("half", line([40, 20], [80, 20], 11)); // 6 of 11 samples at x <= 60
const grazing = strokeOf("graze", line([55, 30], [120, 30], 10));
const rect = { kind: "rect" as const, rect: { minX: 0, minY: 0, maxX: 60, maxY: 60 } };

describe("membership", () => {
  test("a stroke belongs when at least half its samples are inside", () => {
    expect(strokeInRegion(rect, inside)).toBe(true);
    expect(strokeInRegion(rect, half)).toBe(true);
    expect(strokeInRegion(rect, grazing)).toBe(false);
    expect(membersOf(rect, [inside, half, grazing])).toEqual(["in", "half"]);
  });
  test("a lasso uses the same rule", () => {
    const lasso = { kind: "lasso" as const, points: [{ x: 0, y: 0 }, { x: 61, y: 0 }, { x: 61, y: 60 }, { x: 0, y: 60 }] };
    expect(membersOf(lasso, [inside, half, grazing])).toEqual(["in", "half"]);
  });
  test("an open section takes strokes as drawn and closes to their box", () => {
    let s = newSection("s", { kind: "open", anchor: { x: 10, y: 10 } });
    expect(strokeInRegion(s.region, inside)).toBe(false);
    s = joinOpen(joinOpen(s, "in"), "in");
    expect(s.strokeIds).toEqual(["in"]);
    const closed = closeOpen(s, (id) => (id === "in" ? inside : undefined));
    expect(closed.region.kind).toBe("rect");
    expect(sectionRect(closed, () => inside)).toEqual({ minX: 8, minY: 8, maxX: 42, maxY: 12 });
    expect(() => joinOpen(closed, "x")).toThrow(SectionStateError);
  });
});

describe("states", () => {
  test("ink, converting, converted, back to ink", () => {
    const s = chooseKind(newSection("s", rect, ["in"]), "latex");
    const c = startConverting(s, "png:1");
    expect(c.status).toEqual({ state: "converting", to: "latex", pngKey: "png:1" });
    const done = finishConverting(c, { kind: "latex", latex: "x^2" });
    expect(done.status).toEqual({ state: "converted", result: { kind: "latex", latex: "x^2" }, pngKey: "png:1" });
    expect(backToInk(done).status).toEqual({ state: "ink" });
  });
  test("wrong moves are refused", () => {
    const s = newSection("s", rect, ["in"]);
    expect(() => startConverting(s, "k")).toThrow(SectionStateError);
    const c = startConverting(chooseKind(s, "text"), "k");
    expect(() => startConverting(c, "k")).toThrow(SectionStateError);
    expect(() => finishConverting(c, { kind: "lean", lean: "" })).toThrow(SectionStateError);
    expect(() => finishConverting(s, { kind: "text", text: "" })).toThrow(SectionStateError);
    expect(failConverting(c, "x".repeat(900)).status).toMatchObject({ state: "failed", to: "text" });
    expect(() => startConverting(chooseKind(newSection("o", { kind: "open", anchor: { x: 0, y: 0 } }), "text"), "k")).toThrow(SectionStateError);
  });
});

/** A fake 2D surface that writes down every call. */
function fakeSurface(): { make: (w: number, h: number) => RasterTarget; calls: string[]; size: { w: number; h: number } } {
  const calls: string[] = [];
  const size = { w: 0, h: 0 };
  const make = (w: number, h: number): RasterTarget => {
    size.w = w;
    size.h = h;
    const context: Surface2D = {
      fillStyle: "",
      globalAlpha: 1,
      setTransform: (...m) => calls.push("transform " + m.map((v) => v.toFixed(2)).join(" ")),
      fillRect: (x, y, ww, hh) => calls.push(`rect ${x} ${y} ${ww} ${hh} ${context.fillStyle}`),
      fillPath: (d) => calls.push("path " + (d.length > 0) + " " + context.fillStyle),
    };
    return { context, png: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]) };
  };
  return { make, calls, size };
}

describe("rasterise", () => {
  const strokes = new Map([["in", inside], ["half", half]]);
  const s = newSection("s", rect, ["in", "half"]);
  test("draws the ground, then each stroke in order, at the scale", async () => {
    const f = fakeSurface();
    const r = await rasterise(s, (id) => strokes.get(id), { scale: 2, background: "#fff", ink: () => "#000" }, f.make);
    expect(r.scale).toBe(2);
    expect(r.png[0]).toBe(0x89);
    expect(f.calls[1]).toBe(`rect 0 0 ${r.width} ${r.height} #fff`);
    expect(f.calls.filter((c) => c.startsWith("path true #000")).length).toBe(2);
    expect(r.width).toBe(f.size.w);
  });
  test("the size cap lowers the scale", async () => {
    const f = fakeSurface();
    const r = await rasterise(s, (id) => strokes.get(id), { scale: 100, background: null, maxSide: 500 }, f.make);
    expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(500);
    expect(r.scale).toBeLessThan(100);
    expect(f.calls.some((c) => c.startsWith("rect"))).toBe(false);
  });
  test("the pixel cap holds too", async () => {
    const f = fakeSurface();
    const r = await rasterise(s, (id) => strokes.get(id), { scale: 100, background: null, maxPixels: 10_000 }, f.make);
    expect(r.width * r.height).toBeLessThanOrEqual(10_000);
  });
  test("an empty section or a bad scale is refused", async () => {
    const f = fakeSurface();
    await expect(rasterise(newSection("e", rect), () => undefined, { scale: 1, background: null }, f.make)).rejects.toThrow(RasterError);
    await expect(rasterise(s, (id) => strokes.get(id), { scale: 0, background: null }, f.make)).rejects.toThrow(RasterError);
  });
});

describe("rasterise an area: the whole marked box, not the strokes' box", () => {
  test("a picture of an area is the area's size at the scale, its ground filled, ink crossing the edge cut there", async () => {
    const strokes = new Map([["in", inside], ["half", half]]);
    const s = newSection("s", rect, ["in", "half"]);
    const f = fakeSurface();
    const area = { minX: -50, minY: -40, maxX: 450, maxY: 260 };
    const r = await rasterise(s, (id) => strokes.get(id), { scale: 2, background: "#f7f1e3", padding: 0, area }, f.make);
    expect([r.width, r.height]).toEqual([1000, 600]);
    expect(f.calls[1]).toBe("rect 0 0 1000 600 #f7f1e3");
    expect(f.calls.filter((c) => c.startsWith("path")).length).toBe(2);
  });
  test("an area with no ink in it is still a picture of the paper", async () => {
    const f = fakeSurface();
    const r = await rasterise(newSection("e", rect), () => undefined, { scale: 2, background: "#fff", padding: 0, area: { minX: 0, minY: 0, maxX: 10, maxY: 5 } }, f.make);
    expect([r.width, r.height]).toEqual([20, 10]);
  });
});
