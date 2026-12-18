import { describe, expect, test } from "bun:test";
import { demoScenesFor } from "../demo/all.ts";
import { createPen } from "../pen.ts";
import { sceneTimeline, type Scene } from "../scene.ts";
import { mapper } from "../vec.ts";
import { makeDerivative, makeLimit } from "./calculus.ts";
import { COMPACT_LAYOUT, layoutOf, placedLabels, WIDE_LAYOUT, type ExplainScene } from "./kit.ts";
import { makeMatrix } from "./linear.ts";
import { offLines, rectsMeet, segmentMeetsRect, type Rect } from "./place.ts";
import { MAKER_NAMES, MAKERS } from "./spec.ts";

const TIMES = [0, 0.2, 0.4, 0.6, 0.8, 1];
/** A phone held upright shows the stage across about this many CSS pixels. */
const PHONE_WIDTH = 374;

function frameOf(scene: Scene, p: number) {
  const stage = scene.stage ?? { width: 900, height: 520 };
  const pen = createPen({ map: mapper(scene.view ?? { origin: [stage.width / 2, stage.height / 2], scale: 75 }), timeline: sceneTimeline(scene), reducedMotion: false });
  scene.draw(pen, p);
  return { labels: placedLabels(pen), shapes: pen.shapes() };
}

const compactExamples: readonly ExplainScene[] = MAKER_NAMES.map((m) => MAKERS[m].make(MAKERS[m].example as never, { frame: "compact" }));
const compactDemos = demoScenesFor("compact").filter((s) => s.stage !== undefined);

test("a compact frame is narrow and tall, with larger labels and fewer ticks", () => {
  expect(layoutOf({})).toBe(WIDE_LAYOUT);
  expect(layoutOf({ frame: "compact" })).toBe(COMPACT_LAYOUT);
  expect(COMPACT_LAYOUT.height).toBeGreaterThan(COMPACT_LAYOUT.width);
  expect(COMPACT_LAYOUT.text).toBeGreaterThan(WIDE_LAYOUT.text);
  expect(COMPACT_LAYOUT.xTicks).toBeLessThan(WIDE_LAYOUT.xTicks);
});

test("the explainer demos are made again for the compact frame; the hand-drawn two stay wide", () => {
  const all = demoScenesFor("compact");
  expect(all.length).toBe(demoScenesFor("wide").length);
  expect(compactDemos.length).toBe(3);
  for (const s of compactDemos) expect(s.stage?.width).toBe(COMPACT_LAYOUT.width);
});

describe("on a phone, every label of a compact scene is at least 12 px tall, on the stage, and clear of the others", () => {
  for (const scene of [...compactDemos, ...compactExamples]) {
    test(scene.title, () => {
      const stage = scene.stage ?? { width: 900, height: 520 };
      const k = PHONE_WIDTH / stage.width;
      for (const p of TIMES) {
        const { labels } = frameOf(scene, p);
        for (const l of labels) {
          expect([l.key, l.size * k >= 12]).toEqual([l.key, true]);
          // Inside the stage, or as wide as the stage allows.
          const r = l.rect;
          expect([l.key, r.x0 >= -1 || r.x1 - r.x0 > stage.width, r.x1 <= stage.width + 1 || r.x1 - r.x0 > stage.width, r.y0 >= -1, r.y1 <= stage.height + 1]).toEqual([l.key, true, true, true, true]);
        }
        const free = labels.filter((l) => !l.fixed);
        for (let i = 0; i < free.length; i += 1) {
          for (let j = i + 1; j < labels.length; j += 1) {
            const a = free[i];
            const b = labels[j];
            if (a === undefined || b === undefined || a === b) continue;
            expect([a.key, b.key, rectsMeet(a.rect, b.rect, -1)]).toEqual([a.key, b.key, false]);
          }
        }
      }
    });
  }
});

test("a compact graph carries fewer tick labels than the wide one", () => {
  const data = { fn: "\\frac{x^2}{2}", domain: [-1, 3] as const, from: -0.5, to: 2.5 };
  const ticks = (s: Scene) => frameOf(s, 1).labels.filter((l) => l.key.includes("axes.")).length;
  const wide = ticks(makeDerivative(data));
  const compact = ticks(makeDerivative(data, { frame: "compact" }));
  expect(compact).toBeLessThan(wide);
  expect(compact).toBeGreaterThanOrEqual(4);
});

test("a segment meets a box only where it passes through it", () => {
  const r: Rect = { x0: 0, y0: 0, x1: 10, y1: 10 };
  expect(segmentMeetsRect([-5, 5], [15, 5], r)).toBe(true);
  expect(segmentMeetsRect([-5, -5], [15, 15], r)).toBe(true);
  expect(segmentMeetsRect([-5, 12], [15, 12], r)).toBe(false);
  expect(segmentMeetsRect([11, -5], [30, 20], r)).toBe(false);
});

test("a label on a line moves to the nearest free spot off it; one off every line stays", () => {
  const bounds: Rect = { x0: 0, y0: 0, x1: 400, y1: 400 };
  const label: Rect = { x0: 100, y0: 90, x1: 160, y1: 110 };
  const line = [[[0, 100], [400, 100]]] as const;
  const m = offLines(label, [], line, bounds);
  expect(m).not.toBe(null);
  const moved: Rect = { x0: label.x0 + (m?.[0] ?? 0), y0: label.y0 + (m?.[1] ?? 0), x1: label.x1 + (m?.[0] ?? 0), y1: label.y1 + (m?.[1] ?? 0) };
  expect(segmentMeetsRect([0, 100], [400, 100], moved)).toBe(false);
  expect(Math.hypot(m?.[0] ?? 0, m?.[1] ?? 0)).toBeLessThanOrEqual(16);
  expect(offLines({ x0: 100, y0: 120, x1: 160, y1: 140 }, [], line, bounds)).toBe(null);
});

test("the eigenvalue labels of the matrix scene sit off the eigen lines and arrows", () => {
  for (const frame of ["wide", "compact"] as const) {
    const scene = makeMatrix({ matrix: [[2, 1], [1, 2]] }, { frame });
    const { labels, shapes } = frameOf(scene, 1);
    const heavy = shapes.filter((s) => s.kind === "line" && s.width >= 2 && s.opacity > 0.05 && !s.key.includes("grid"));
    const lambdas = labels.filter((l) => l.tex.startsWith("\\lambda"));
    expect(lambdas.length).toBe(2);
    for (const l of lambdas) {
      for (const s of heavy) if (s.kind === "line") expect([frame, l.tex, s.key, segmentMeetsRect(s.from, s.to, l.rect)]).toEqual([frame, l.tex, s.key, false]);
    }
  }
});

test("the limit scene in a compact frame keeps its two formulas apart", () => {
  const s = makeLimit({ fn: "\\frac{x^2}{2}", domain: [-1, 3], a: 1, h: 1.5 }, { frame: "compact" });
  const { labels } = frameOf(s, 1);
  const top = labels.filter((l) => !l.fixed);
  for (let i = 0; i < top.length; i += 1) for (let j = i + 1; j < top.length; j += 1) expect(rectsMeet((top[i] as { rect: Rect }).rect, (top[j] as { rect: Rect }).rect)).toBe(false);
});
