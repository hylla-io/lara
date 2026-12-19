import { describe, expect, test } from "bun:test";
import { frameTimes } from "../export.ts";
import { render, sceneDuration, sentencesOf, type Scene } from "../scene.ts";
import type { Shape } from "../shapes.ts";
import { chalkTheme, contrastRatio, paperTheme, stageTheme, type Theme } from "../theme.ts";
import { ExplainError } from "./check.ts";
import { explainDemoScenes } from "./demos.ts";
import { makeCayleyTable, makeSymmetries } from "./group.ts";
import { makeDerivative, makeLimit, makeRiemann } from "./calculus.ts";
import type { ExplainScene } from "./kit.ts";
import { makeMatrix } from "./linear.ts";
import { labelEvery, makeNumberLine, pointMarks } from "./line.ts";
import { proofRows } from "./proof.ts";
import { laidOut } from "./kit.ts";
import { makeProof } from "./proof.ts";
import { MAKER_NAMES, MAKERS } from "./spec.ts";
import { END_ANGLE, makeUnitCircle, unitCircleSweep } from "./trig.ts";
import { placedLabels } from "./kit.ts";
import { createPen } from "../pen.ts";
import { sceneTimeline } from "../scene.ts";
import { mapper } from "../vec.ts";

/** Every maker on its example, and a few on harder data: an asymptote, open-ended intervals, a flip, a custom group. */
const scenes: readonly ExplainScene[] = [
  ...MAKER_NAMES.map((m) => MAKERS[m].make(MAKERS[m].example as never, {})),
  makeDerivative({ fn: "\\tan(x)", domain: [-3, 3], range: [-4, 4], from: -1, to: 1 }, { id: "tan" }),
  makeRiemann({ fn: "\\sin(x)", domain: [0, 7], interval: [0, 6.28], counts: [3, 7, 64], rule: "left" }, { id: "sinarea" }),
  makeNumberLine({ range: [-5, 5], intervals: [{ from: null, to: 0, right: "open" }, { from: 2, to: null }], points: [{ at: 1, label: "\\pi/3" }] }, { id: "rays" }),
  makeMatrix({ matrix: [[0, -1], [1, 0]] }, { id: "rotation" }),
  makeMatrix({ matrix: [[1, 1], [0, 1]], eigen: true }, { id: "shear" }),
  makeSymmetries({ n: 5, actions: ["s", "r", "r", "s"] }, { id: "pentagon" }),
  makeCayleyTable({ group: "dihedral", n: 3 }, { id: "d3" }),
  makeUnitCircle({ show: ["cos"], turns: 2 }, { id: "cos" }),
];
const themes: readonly Theme[] = [stageTheme, paperTheme, chalkTheme];

/** Every number anywhere in the shapes: points, sizes, opacities. */
function numbers(v: unknown, out: number[] = []): number[] {
  if (typeof v === "number") out.push(v);
  else if (Array.isArray(v)) for (const x of v) numbers(x, out);
  else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) numbers(x, out);
  return out;
}

const decorative = (s: Shape): boolean => s.key.includes(".deco.");

describe("every maker renders at the start, the middle and the end", () => {
  for (const s of scenes) {
    test(s.id, () => {
      for (const reducedMotion of [false, true]) {
        for (const p of [0, 0.25, 0.5, 0.75, 1]) {
          const shapes = render(s, p, { reducedMotion });
          const bad = numbers(shapes).filter((n) => !Number.isFinite(n));
          expect([s.id, p, reducedMotion, bad.length]).toEqual([s.id, p, reducedMotion, 0]);
          const keys = shapes.map((x) => x.key);
          expect([s.id, p, new Set(keys).size]).toEqual([s.id, p, keys.length]);
        }
      }
      // The end shows something, and the start is nearly empty: the picture is built in front of the viewer.
      expect(render(s, 1).length).toBeGreaterThan(render(s, 0).length);
    });
  }
});

test("each scene has one sentence per slot and a length from its words", () => {
  for (const s of scenes) {
    expect([s.id, sentencesOf(s.narration).length]).toEqual([s.id, s.slots.length]);
    expect(sceneDuration(s)).toBeGreaterThan(5);
    expect(s.description.length).toBeGreaterThan(20);
  }
});

test("the same moment draws the same picture at 60 and at 120 frames per second, in any order", () => {
  for (const s of scenes) {
    const d = sceneDuration(s);
    const f60 = frameTimes(d, 60);
    const f120 = frameTimes(d, 120);
    expect([f60.at(-1), f120.at(-1)]).toEqual([1, 1]);
    for (let i = 0; i < f60.length - 1; i += 97) {
      const a = f60[i] ?? 0;
      expect(f120[2 * i]).toBe(a);
      expect([s.id, i, render(s, a)]).toEqual([s.id, i, render(s, f120[2 * i] ?? -1)]);
    }
    // No state is kept between frames: a frame drawn after the end matches one drawn fresh.
    const fresh = render(s, 0.4);
    render(s, 1);
    expect(render(s, 0.4)).toEqual(fresh);
  }
});

test("reduced motion ends on the same picture, reached in a few still steps rather than motion", () => {
  for (const s of scenes) {
    expect([s.id, render(s, 1, { reducedMotion: true })]).toEqual([s.id, render(s, 1)]);
    const seen = new Set<string>();
    for (let i = 0; i <= 400; i += 1) seen.add(JSON.stringify(render(s, i / 400, { reducedMotion: true })));
    // A handful of steps per slot at most; moving pictures make hundreds.
    expect([s.id, seen.size <= s.slots.length * 6]).toEqual([s.id, true]);
  }
});

describe("colours by role hold their contrast on all three themes", () => {
  for (const t of themes) {
    test(t.name, () => {
      for (const s of scenes) {
        for (const p of [0.5, 0.8, 1]) {
          for (const shape of render(s, p, { theme: t })) {
            if (decorative(shape)) continue;
            const where = [t.name, s.id, shape.key];
            if (shape.kind === "text") {
              const r = contrastRatio(shape.color, t.background);
              expect([...where, r >= 4.5 ? "ok" : r]).toEqual([...where, "ok"]);
            } else if (shape.kind === "polygon") {
              if (shape.stroke !== null) {
                const r = contrastRatio(shape.stroke, t.background);
                expect([...where, r >= 3 ? "ok" : r]).toEqual([...where, "ok"]);
              }
            } else if (shape.kind !== "path" || shape.fill === null || shape.width > 0) {
              const r = contrastRatio(shape.color, t.background);
              expect([...where, r >= 3 ? "ok" : r]).toEqual([...where, "ok"]);
            }
          }
        }
      }
    });
  }
});

test("a scene names no colour itself: the same scene on another theme takes that theme's colours", () => {
  const s = makeDerivative({ fn: "x^2", domain: [-2, 2] });
  const colours = (t: Theme): Set<string> => new Set(render(s, 1, { theme: t }).flatMap((x) => ("color" in x ? [x.color] : [])));
  expect(colours(stageTheme).has(stageTheme.hues.blue)).toBe(true);
  expect(colours(paperTheme).has(paperTheme.hues.blue)).toBe(true);
  expect(colours(paperTheme).has(stageTheme.hues.blue)).toBe(false);
});

test("every label is set by kvot: text on the stage is math, never a plain text record", () => {
  for (const s of scenes) for (const shape of render(s, 1)) if (shape.kind === "text") expect([s.id, shape.key, shape.role]).toEqual([s.id, shape.key, "math"]);
});

test("options choose roles, sentences, length and theme, and refuse what does not fit", () => {
  const s = makeLimit({ fn: "x^2", domain: [-1, 3], a: 1 }, { roles: { tangent: "good" }, narration: { tangent: "Now it is the tangent." }, duration: 12, theme: "paper", title: "Mine" });
  expect(s.roles["tangent"]).toBe("good");
  expect(sentencesOf(s.narration)[4]).toBe("Now it is the tangent.");
  expect(sceneDuration(s)).toBe(12);
  expect(s.theme).toBe("paper");
  expect(s.title).toBe("Mine");
  const refused = (f: () => unknown): string => {
    try {
      f();
      return "accepted";
    } catch (e) {
      return e instanceof ExplainError ? e.issues.map((i) => i.path).join(",") : "other";
    }
  };
  expect(refused(() => makeLimit({ fn: "x^2", domain: [-1, 3], a: 1 }, { roles: { nope: "a" } }))).toBe("roles.nope");
  expect(refused(() => makeLimit({ fn: "x^2", domain: [-1, 3], a: 1 }, { roles: { tangent: "background" } }))).toBe("roles.tangent");
  expect(refused(() => makeLimit({ fn: "x^2", domain: [-1, 3], a: 1 }, { narration: ["one", "two"] }))).toBe("narration");
  expect(refused(() => makeLimit({ fn: "x^2", domain: [-1, 3], a: 1 }, { narration: { nope: "x" } }))).toBe("narration.nope");
  expect(refused(() => makeLimit({ fn: "x^2", domain: [3, -1], a: 1 }))).toBe("data.domain");
  expect(refused(() => makeLimit({ fn: "x^2", domain: [-1, 3], a: 9 }))).toBe("data.a");
  expect(refused(() => makeLimit({ fn: "\\foo(x)", domain: [-1, 3], a: 1 }))).toBe("data.fn");
  expect(refused(() => makeProof({ steps: [{ tex: "a" }] }))).toBe("data.steps");
  expect(refused(() => makeCayleyTable({ group: "custom", elements: ["e", "a"], table: [[0, 1], [1, 1]] }))).toBe("data.table");
});

test("the three demo scenes are built from their specs and draw cleanly", () => {
  expect(explainDemoScenes.map((s) => s.title)).toEqual(["The derivative is a slope", "A matrix moves the plane", "Sine from the unit circle"]);
  for (const s of explainDemoScenes as readonly Scene[]) {
    for (let i = 0; i <= 50; i += 1) expect(numbers(render(s, i / 50)).every(Number.isFinite)).toBe(true);
  }
});

test("dense number-line ticks keep every few labels only, so no two touch; a short range spans the stage", () => {
  const ticks = [-0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2];
  // Compact: 396 pixels for 1.48 units; wide: 840.
  const compact = labelEvery(ticks, 0.1, 396 / 1.48, 17);
  const wide = labelEvery(ticks, 0.1, 840 / 1.48, 17);
  expect(compact).toBeGreaterThan(1);
  expect(wide).toBeLessThanOrEqual(compact);
  expect(labelEvery([0, 1, 2, 3], 1, 120, 17)).toBe(1);
  // The Cauchy explainer's line: [-0.2, 1.2] now spans most of the stage's width, not a stub in its middle.
  const s = makeNumberLine({ range: [-0.2, 1.2], intervals: [{ from: 0, to: 0.25, left: "open" }], points: [{ at: 1 }, { at: 0.5 }, { at: 0.3333 }, { at: 0.25 }, { at: 0.2 }, { at: 0.1667 }] });
  const shafts = render(s, 1, {}).filter((sh): sh is Extract<Shape, { kind: "line" }> => sh.kind === "line" && sh.key.endsWith(".shaft") && !sh.key.includes("iv"));
  const xs = shafts.flatMap((sh) => [sh.from[0], sh.to[0]]);
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(700);
});

test("rewrite rows are as tall as their lines: a tall fraction never runs into the line above or below", () => {
  const lines = ["\\frac{f(3+h) - f(3)}{h}", "\\frac{(3+h)^2 - 9}{h}", "\\frac{6h + h^2}{h}", "6 + h"];
  const at30 = lines.map((t) => laidOut(t, 30, "start"));
  const { size, baselines } = proofRows(at30, 32, 600);
  const k = size / 30;
  for (let i = 1; i < lines.length; i += 1) {
    const top = baselines[i]! - at30[i]!.height * k;
    const bottomAbove = baselines[i - 1]! + at30[i - 1]!.depth * k;
    expect(top - bottomAbove).toBeGreaterThanOrEqual(14);
  }
  expect(baselines[lines.length - 1]! + at30[lines.length - 1]!.depth * k).toBeLessThanOrEqual(570);
});



/** The pen after drawing a scene at progress p. */
function penAt(s: ExplainScene, p: number) {
  const pen = createPen({ map: mapper(s.view ?? { origin: [0, 0], scale: 75 }), timeline: sceneTimeline(s), reducedMotion: false });
  s.draw(pen, p);
  return pen;
}

describe("crowded points on a number line", () => {
  // The Cauchy line: 1/4, 1/5 and 1/6 lie a few pixels apart on a phone.
  const pts = [{ at: 1 }, { at: 0.5 }, { at: 0.3333 }, { at: 0.25 }, { at: 0.2 }, { at: 0.1667 }];
  test("pointMarks: dots shrink so none touch, and labels too close go down a row", () => {
    expect(pointMarks([0, 100], [null, null]).radius).toBe(8);
    expect(pointMarks([0, 10], [null, null]).radius).toBe(4);
    expect(pointMarks([0, 4], [null, null]).radius).toBe(3);
    expect(pointMarks([0, 10, 20, 200], [30, 30, 30, 30]).rows).toEqual([0, 1, 2, 0]);
    expect(pointMarks([0, 10], [null, 30]).rows).toEqual([0, 0]);
  });
  test("compact frame: no two dots overlap and no two point labels intersect", () => {
    const labelled = pts.map((p, i) => ({ ...p, label: "\\frac{1}{" + (i + 1) + "}" }));
    for (const points of [pts, labelled]) {
      for (const frame of ["compact", "wide"] as const) {
        const s = makeNumberLine({ range: [-0.2, 1.2], intervals: [{ from: 0, to: 0.25, left: "open" }], points }, { frame });
        const pen = penAt(s, 1);
        const dots = pen.shapes().filter((x): x is Extract<Shape, { kind: "dot" }> => x.kind === "dot" && x.key.includes(".p"));
        expect(dots.length).toBe(6);
        const xs = dots.map((d) => d.at[0]).sort((a, b) => a - b);
        for (let i = 1; i < xs.length; i += 1) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(2 * dots[0]!.radius);
        const boxes = placedLabels(pen).filter((l) => l.key.includes(".pl")).map((l) => l.rect);
        expect(boxes.length).toBe(points === pts ? 0 : 6);
        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i]!;
            const b = boxes[j]!;
            expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
          }
          expect(boxes[i]!.y1).toBeLessThanOrEqual(s.stage.height);
        }
      }
    }
  });
});

describe("the unit circle ends where its angle shows", () => {
  test("a whole number of turns sweeps on to 50 degrees; a part turn ends where it stops", () => {
    expect(unitCircleSweep(1)).toBeCloseTo(2 * Math.PI + END_ANGLE, 9);
    expect(unitCircleSweep(2)).toBeCloseTo(4 * Math.PI + END_ANGLE, 9);
    expect(unitCircleSweep(0.25)).toBeCloseTo(Math.PI / 2, 9);
    expect(unitCircleSweep(0.99)).toBeCloseTo(2 * Math.PI + END_ANGLE, 9);
  });
  test("the last frame names the angle, both frames, and its waves and their ends stay on the stage", () => {
    for (const frame of ["wide", "compact"] as const) {
      const s = makeUnitCircle({ angle: "x" }, { frame });
      const pen = penAt(s, 1);
      expect(placedLabels(pen).some((l) => l.key.endsWith(".theta") && l.tex === "x")).toBe(true);
      for (const sh of pen.shapes()) {
        if (sh.kind === "dot") expect(sh.at[0] + sh.radius).toBeLessThanOrEqual(s.stage.width);
        if (sh.kind === "path") for (const p of sh.points) expect(p[0]).toBeLessThanOrEqual(s.stage.width);
      }
      for (const l of placedLabels(pen)) expect(l.rect.x1).toBeLessThanOrEqual(s.stage.width);
    }
  });
});
