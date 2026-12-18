import { expect, test } from "bun:test";
import { TRAINER_STYLES } from "./styles.ts";

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** The value of a custom property in each block that sets it: light first, then dark. */
function values(name: string): string[] {
  return [...TRAINER_STYLES.matchAll(new RegExp(`--hs-${name}: (#[0-9a-f]{6})`, "g"))].map((m) => m[1]!);
}

test("sample strokes keep 3:1 against the paper in both schemes", () => {
  const paper = values("paper");
  const ghost = values("ghost");
  expect(paper.length).toBe(2);
  expect(ghost.length).toBe(2);
  ghost.forEach((g, i) => expect(contrast(g, paper[i]!)).toBeGreaterThanOrEqual(3));
});

test("text colours keep 4.5:1 and the accent 3:1 against the paper in both schemes", () => {
  const paper = values("paper");
  values("ink").forEach((c, i) => expect(contrast(c, paper[i]!)).toBeGreaterThanOrEqual(4.5));
  values("muted").forEach((c, i) => expect(contrast(c, paper[i]!)).toBeGreaterThanOrEqual(4.5));
  values("accent").forEach((c, i) => expect(contrast(c, paper[i]!)).toBeGreaterThanOrEqual(3));
});

test("the ideal and the samples differ in line width, not in colour alone", () => {
  const width = (cls: string): number => Number(new RegExp(`\\.${cls} \\{[^}]*stroke-width: ([0-9.]+)`).exec(TRAINER_STYLES)![1]);
  expect(width("hs-ideal")).toBeGreaterThanOrEqual(2 * width("hs-ghost"));
});
