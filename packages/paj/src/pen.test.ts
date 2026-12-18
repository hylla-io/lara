import { describe, expect, test } from "bun:test";
import { createPen, MIN_VISIBLE } from "./pen.ts";
import { manim } from "./palette.ts";
import type { Shape } from "./shapes.ts";
import { mapper } from "./vec.ts";

const newPen = (reducedMotion = false) => createPen({ map: mapper({ origin: [100, 200], scale: 10 }), palette: manim, reducedMotion });

describe("near-zero opacity or fraction draws nothing", () => {
  const cases: Array<[string, (pen: ReturnType<typeof newPen>) => void]> = [
    ["line opacity", (pen) => pen.line([0, 0], [1, 0], { opacity: MIN_VISIBLE })],
    ["line fraction", (pen) => pen.line([0, 0], [1, 0], { fraction: 0 })],
    ["polygon", (pen) => pen.polygon([[0, 0], [1, 0], [0, 1]], { opacity: 0 })],
    ["dot", (pen) => pen.dot([0, 0], { opacity: 0.0005 })],
    ["text", (pen) => pen.text([0, 0], "x", { opacity: 0 })],
    ["label", (pen) => pen.label([0, 0], "A", [1, 1], { opacity: 0 })],
    ["arc fraction", (pen) => pen.arc([0, 0], [1, 0], [0, 1], { fraction: 0.0001 })],
    ["right angle", (pen) => pen.rightAngle([0, 0], [1, 0], [0, 1], { opacity: 0 })],
    ["path", (pen) => pen.path([[0, 0], [1, 1]], { opacity: -1 })],
    ["equation", (pen) => pen.equation(0, "a = b", { opacity: 0 })],
    ["NaN point", (pen) => pen.dot([Number.NaN, 0])],
    ["NaN opacity", (pen) => pen.dot([0, 0], { opacity: Number.NaN })],
  ];
  for (const [name, call] of cases) {
    test(name, () => {
      const pen = newPen();
      call(pen);
      expect(pen.shapes()).toEqual([]);
    });
  }
});

test("records are data in screen pixels with named options and defaults", () => {
  const pen = newPen();
  pen.line([0, 0], [2, 1], { color: "#f00", width: 2, fraction: 0.5, dashed: true });
  pen.dot([1, 1]);
  const [line, dot] = pen.shapes() as [Shape, Shape];
  expect(line).toEqual({ kind: "line", key: "line1", from: [100, 200], to: [120, 190], fraction: 0.5, opacity: 1, color: "#f00", width: 2, dashed: true });
  expect(dot).toEqual({ kind: "dot", key: "dot2", at: [110, 190], radius: 6, color: manim.ink, opacity: 1 });
});

test("skipped calls still take a key number, so keys stay stable as things fade", () => {
  const keysAt = (op: number): string[] => {
    const pen = newPen();
    pen.dot([0, 0], { opacity: op });
    pen.line([0, 0], [1, 1]);
    return pen.shapes().map((s) => s.key);
  };
  expect(keysAt(1)).toEqual(["dot1", "line2"]);
  expect(keysAt(0)).toEqual(["line2"]);
});

test("a given key wins over the automatic one", () => {
  const pen = newPen();
  pen.dot([0, 0], { key: "sun" });
  expect(pen.shapes()[0]?.key).toBe("sun");
});

test("label is pushed away from the reference point", () => {
  const pen = newPen();
  pen.label([0, 0], "A", [0, 1], { distance: 25 });
  const s = pen.shapes()[0];
  expect(s?.kind === "text" && s.role === "label" ? s.at : null).toEqual([100, 225]);
});

test("arc takes the short way round and right angle marks the corner", () => {
  const pen = newPen();
  pen.arc([0, 0], [1, 0], [0, 1], { radius: 20 });
  pen.rightAngle([0, 0], [1, 0], [0, 1], { size: 5 });
  const [arc, mark] = pen.shapes();
  expect(arc?.kind === "arc" ? Math.round(arc.sweep * 1000) / 1000 : null).toBe(-Math.round((Math.PI / 2) * 1000) / 1000);
  expect(mark?.kind === "rightAngle" ? mark.points : null).toEqual([[105, 200], [105, 195], [100, 195]]);
});

test("equations rise as they fade in, but not under reduced motion", () => {
  const y = (reduced: boolean, opacity: number): number => {
    const pen = newPen(reduced);
    pen.equation(1, "x", { opacity });
    const s = pen.shapes()[0];
    return s?.kind === "text" ? s.at[1] : Number.NaN;
  };
  expect(y(false, 1)).toBe(108);
  expect(y(false, 0.5)).toBe(114);
  expect(y(true, 0.5)).toBe(108);
});

test("text keeps a tex seam for a later math renderer", () => {
  const pen = newPen();
  pen.text([0, 0], "α", { tex: "\\alpha" });
  const s = pen.shapes()[0];
  expect(s?.kind === "text" ? [s.text, s.tex] : null).toEqual(["α", "\\alpha"]);
});
