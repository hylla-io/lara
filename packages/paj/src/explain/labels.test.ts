import { describe, expect, test } from "bun:test";
import { demoScenes } from "../demo/all.ts";
import { createPen } from "../pen.ts";
import { sceneTimeline, type Scene } from "../scene.ts";
import type { TextShape } from "../shapes.ts";
import { mapper } from "../vec.ts";
import { STAGE_H, STAGE_W, placedLabels, type ExplainScene } from "./kit.ts";
import { placeRect, rectsMeet, type Rect } from "./place.ts";
import { MAKER_NAMES, MAKERS } from "./spec.ts";

const TIMES = [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 1];

/** One frame drawn with a pen kept, so the labels it placed can be read back. */
function frameOf(scene: Scene, p: number, reducedMotion: boolean) {
  const pen = createPen({ map: mapper(scene.view ?? { origin: [STAGE_W / 2, STAGE_H / 2], scale: 75 }), timeline: sceneTimeline(scene), reducedMotion });
  scene.draw(pen, p);
  return { labels: placedLabels(pen), shapes: pen.shapes() };
}

/** A plain text shape's box, roughly: half an em a letter wide, one em high about its middle. */
function textRect(t: TextShape): Rect {
  const w = Array.from(t.text).length * t.size * 0.5;
  const x0 = t.anchor === "start" ? t.at[0] : t.anchor === "end" ? t.at[0] - w : t.at[0] - w / 2;
  return { x0, y0: t.at[1] - t.size * 0.5, x1: x0 + w, y1: t.at[1] + t.size * 0.5 };
}

const area = (r: Rect): string => [r.x0, r.y0, r.x1, r.y1].map((v) => v.toFixed(1)).join(" ");
const examples: readonly ExplainScene[] = MAKER_NAMES.map((m) => MAKERS[m].make(MAKERS[m].example as never, {}));

describe("no label covers another, or a marked point, and every label is on the stage", () => {
  for (const scene of [...demoScenes, ...examples]) {
    test(scene.title, () => {
      for (const reducedMotion of [false, true]) {
        for (const p of TIMES) {
          const { labels, shapes } = frameOf(scene, p, reducedMotion);
          const where = scene.title + " at " + p + (reducedMotion ? " (reduced motion)" : "");
          const plain = shapes.filter((s): s is TextShape => s.kind === "text" && s.role !== "math" && s.opacity > 0.05).map((t) => ({ key: t.key, rect: textRect(t) }));
          const boxes = [...labels.map((l) => ({ key: l.key + " " + l.tex, rect: l.rect })), ...plain];
          for (let i = 0; i < boxes.length; i += 1) {
            const a = boxes[i];
            if (a === undefined) continue;
            for (let j = i + 1; j < boxes.length; j += 1) {
              const b = boxes[j];
              // Two parts of a sequence share the stage only while one fades out and the next fades in.
              const part = (k: string): string => /^s\d+:/.exec(k)?.[0] ?? "";
              if (b !== undefined && part(a.key) !== part(b.key)) continue;
              if (b !== undefined && rectsMeet(a.rect, b.rect)) throw new Error(where + ": " + a.key + " [" + area(a.rect) + "] covers " + b.key + " [" + area(b.rect) + "]");
            }
          }
          for (const l of labels) {
            const r = l.rect;
            expect([where, l.tex, r.x0 >= 0 && r.y0 >= 0 && r.x1 <= STAGE_W && r.y1 <= STAGE_H]).toEqual([where, l.tex, true]);
            for (const d of shapes) {
              if (d.kind !== "dot" || !(d.opacity > 0.05) || l.fixed) continue;
              const dot: Rect = { x0: d.at[0] - d.radius, y0: d.at[1] - d.radius, x1: d.at[0] + d.radius, y1: d.at[1] + d.radius };
              if (rectsMeet(r, dot)) throw new Error(where + ": " + l.tex + " covers the point " + d.key);
            }
          }
        }
      }
    });
  }
});

describe("placing one label", () => {
  const stage: Rect = { x0: 0, y0: 0, x1: 900, y1: 520 };
  test("a free spot keeps the label where it was asked for", () => {
    expect(placeRect({ x0: 10, y0: 10, x1: 50, y1: 30 }, [{ x0: 100, y0: 100, x1: 120, y1: 120 }], stage)).toEqual([0, 0]);
  });
  test("a label stacked under a taller one moves down past it, by the taller one's measured height", () => {
    const fraction: Rect = { x0: 80, y0: 6, x1: 170, y1: 74 };
    const below: Rect = { x0: 80, y0: 62, x1: 190, y1: 86 };
    const [dx, dy] = placeRect(below, [fraction], stage);
    expect(dx).toBe(0);
    expect(below.y0 + dy).toBe(fraction.y1 + 4);
  });
  test("a label past the stage's edge is brought back onto it", () => {
    const [dx, dy] = placeRect({ x0: 880, y0: -10, x1: 940, y1: 10 }, [], stage);
    expect([880 + dx <= 900 - 60, -10 + dy >= 0]).toEqual([true, true]);
  });
  test("a label boxed in on every side takes the nearest free spot", () => {
    const want: Rect = { x0: 100, y0: 100, x1: 140, y1: 120 };
    const taken: Rect[] = [want, { x0: 100, y0: 124, x1: 140, y1: 150 }];
    const [dx, dy] = placeRect(want, taken, stage);
    const moved: Rect = { x0: want.x0 + dx, y0: want.y0 + dy, x1: want.x1 + dx, y1: want.y1 + dy };
    for (const t of taken) expect(rectsMeet(moved, t)).toBe(false);
    expect(Math.abs(dx) + Math.abs(dy)).toBeLessThanOrEqual(30);
  });
});
