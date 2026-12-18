import { describe, expect, test } from "bun:test";
import { createLiveOutline, type LivePiece, livePiecePath } from "./live.ts";
import { dedupe, resample, smooth } from "./geometry.ts";
import { strokePath } from "./render.ts";
import { createRandom } from "./slump.ts";
import type { Sample, Stroke, Tool } from "./stroke.ts";
import { strokeWidths } from "./width.ts";

/** A wandering pen line with uneven spacing, repeats and pressure, tilt and timing that vary. */
function wander(count: number, seed: number): Sample[] {
  const r = createRandom(seed);
  const out: Sample[] = [];
  let x = 0;
  let y = 0;
  let a = 0;
  let t = 0;
  for (let i = 0; i < count; i++) {
    // About one in ten readings repeats the position before it, as a resting pen does.
    if (i === 0 || r.next() > 0.1) {
      a += r.range(-0.6, 0.6);
      const step = r.range(0.2, 4);
      x += Math.cos(a) * step;
      y += Math.sin(a) * step;
    }
    t += r.range(2, 9);
    out.push({ x, y, t, pressure: r.range(0.02, 0.7), altitude: r.range(0.3, 1.5), azimuth: r.range(0, 6) });
  }
  return out;
}

function strokeOf(samples: readonly Sample[], tool: Tool, baseWidth: number, seed: number): Stroke {
  return { meta: { id: "x", tool, color: "black", baseWidth, seed, device: "pencil" }, samples };
}

/** Feeds the samples in chunks of random size, drawing the tail each time, as a page does per frame. */
function feed(samples: readonly Sample[], tool: Tool, baseWidth: number, seed: number) {
  const live = createLiveOutline(tool, { baseWidth, seed });
  const r = createRandom(seed + 1000);
  const pieces: LivePiece[] = [];
  for (let i = 0; i < samples.length; ) {
    const k = 1 + Math.floor(r.next() * 4);
    pieces.push(live.push(samples.slice(i, i + k)));
    live.tail();
    i += k;
  }
  return { live, pieces };
}

describe("live outline", () => {
  // The stated tolerance: finish() gives the very path strokePath gives, character for character,
  // and the opacity to 1e-12, for any way the samples arrive.
  const cases: { name: string; tool: Tool; baseWidth: number; count: number; seed: number }[] = [
    { name: "a long pen line", tool: "pen", baseWidth: 2.6, count: 400, seed: 1 },
    { name: "a pencil line with grain and tilt", tool: "pencil", baseWidth: 3, count: 300, seed: 2 },
    { name: "a marker line", tool: "marker", baseWidth: 8, count: 120, seed: 3 },
    { name: "three samples", tool: "pen", baseWidth: 2.6, count: 3, seed: 4 },
    { name: "two samples", tool: "pen", baseWidth: 2.6, count: 2, seed: 5 },
    { name: "one sample", tool: "pen", baseWidth: 2.6, count: 1, seed: 6 },
  ];
  for (const c of cases) {
    test(`finish equals strokePath of the whole stroke: ${c.name}`, () => {
      const samples = wander(c.count, c.seed);
      const { live } = feed(samples, c.tool, c.baseWidth, c.seed);
      const want = strokePath(strokeOf(samples, c.tool, c.baseWidth, c.seed));
      const got = live.finish();
      expect(got.d).toBe(want.d);
      expect(got.centerline).toBe(want.centerline);
      expect(got.bounds).toEqual(want.bounds!);
      expect(Math.abs(got.opacity - want.opacity)).toBeLessThan(1e-12);
    });
  }

  test("a resting pen, the same point many times, ends as strokePath does", () => {
    const samples: Sample[] = [{ x: 0, y: 0, t: 0, pressure: 0.3 }, ...Array.from({ length: 20 }, (_, i) => ({ x: 1, y: 1, t: i + 1, pressure: 0.3 + i / 100 }))];
    const { live } = feed(samples, "pen", 2.6, 9);
    expect(live.finish().d).toBe(strokePath(strokeOf(samples, "pen", 2.6, 9)).d);
  });

  test("pieces are the final points at the final widths, so nothing jumps on lift", () => {
    const samples = wander(200, 11);
    const { pieces } = feed(samples, "pencil", 3, 11);
    // The points and widths strokePath outlines, made the same way it makes them.
    const points = resample(smooth(dedupe(samples), { segments: 4 }), { spacing: 0.75 });
    const { halfWidths } = strokeWidths({ meta: strokeOf(samples, "pencil", 3, 11).meta, samples: points });
    const discs = pieces.flatMap((p) => p.discs);
    // Only the last captured gap waits for finish(): its curve needs the point after it.
    expect(discs.length).toBeGreaterThan(points.length - 12);
    discs.forEach((d, i) => {
      expect(d).toEqual({ x: points[i]!.x, y: points[i]!.y, r: halfWidths[i]! });
    });
  });

  test("the cost of a push does not grow with the stroke's length", () => {
    const perPush = (count: number): number[] => {
      const live = createLiveOutline("pen", { baseWidth: 2.6 });
      const costs: number[] = [];
      for (let i = 0; i < count; i++) {
        const before = live.work;
        // An even step, so each push resamples the same number of points.
        live.push([{ x: i * 1.3, y: Math.sin(i / 10) * 5, t: i * 8, pressure: 0.4 }]);
        live.tail([{ x: i * 1.3 + 2, y: 0, t: i * 8 + 8, pressure: 0.4 }]);
        costs.push(live.work - before);
      }
      return costs;
    };
    const short = perPush(100);
    const long = perPush(5000);
    const worst = (xs: number[]) => Math.max(...xs);
    expect(worst(long)).toBeLessThanOrEqual(worst(short) + 2);
    expect(worst(long.slice(-100))).toBeLessThanOrEqual(worst(long.slice(0, 100)) + 2);
    expect(worst(long)).toBeLessThan(40);
  });

  test("each point is given out once, each piece joins the last: one band links two pushes", () => {
    const samples = wander(60, 12).filter((_, i, all) => i === 0 || all[i - 1]!.x !== all[i]!.x);
    const { pieces } = feed(samples, "pen", 2.6, 12);
    const discs = pieces.flatMap((p) => p.discs);
    const quads = pieces.flatMap((p) => p.quads);
    expect(quads.length).toBeLessThanOrEqual(discs.length - 1);
    expect(quads.length).toBeGreaterThanOrEqual(discs.length - 3);
    const keys = discs.map((d) => `${d.x},${d.y}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("the tail covers the not yet final end and the predicted points, and is drawn fresh each time", () => {
    const live = createLiveOutline("pen", { baseWidth: 2.6 });
    live.push([{ x: 0, y: 0, t: 0, pressure: 0.4 }, { x: 5, y: 0, t: 8, pressure: 0.4 }, { x: 10, y: 0, t: 16, pressure: 0.4 }]);
    const tail = live.tail([{ x: 20, y: 0, t: 24, pressure: 0.4 }]);
    const xs = tail.discs.map((d) => d.x);
    expect(Math.max(...xs)).toBe(20);
    expect(xs).toContain(10);
    expect(live.tail().discs.map((d) => d.x)).not.toContain(20);
  });

  test("a dot is drawn live and kept as a filled dot", () => {
    const live = createLiveOutline("pen", { baseWidth: 2.6 });
    expect(live.push([{ x: 4, y: 4, t: 0, pressure: 0.05 }]).discs).toEqual([]);
    const tail = live.tail();
    expect(tail.discs).toHaveLength(1);
    expect(tail.discs[0]!.r).toBeGreaterThanOrEqual(0.52 - 1e-9);
    const final = live.finish();
    expect(final.d.endsWith("Z")).toBe(true);
    expect(final.bounds!.maxX - final.bounds!.minX).toBeCloseTo(2 * tail.discs[0]!.r, 9);
  });

  test("piece path text is plain numbers and commands", () => {
    const { pieces } = feed(wander(20, 13), "pen", 2.6, 13);
    const d = pieces.map((p) => livePiecePath(p)).join("");
    expect(/^[MLAZ0-9 .\-]+$/.test(d)).toBe(true);
    expect(livePiecePath({ discs: [{ x: 1, y: 2, r: 1 }], quads: [], opacity: 1 })).toBe("M2 2A1 1 0 1 0 0 2A1 1 0 1 0 2 2Z");
  });

  test("push after finish is refused", () => {
    const live = createLiveOutline("pen", { baseWidth: 2 });
    live.finish();
    expect(() => live.push([{ x: 0, y: 0, t: 0, pressure: 0.5 }])).toThrow();
  });
});
