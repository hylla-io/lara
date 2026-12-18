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
import { makeNumberLine } from "./line.ts";
import { makeProof } from "./proof.ts";
import { MAKER_NAMES, MAKERS } from "./spec.ts";
import { makeUnitCircle } from "./trig.ts";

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
