import { expect, test } from "bun:test";
import type { Scene } from "@hylla-io/paj";
import { demoScenes } from "@hylla-io/paj/demo";
import { EXPLAINER_WORDS, explainerRows, explainerTrail, LIST_HASH, sceneHash, sceneOfHash } from "./explainer-list.ts";

const scene = (title: string, narration?: readonly string[]): Scene => ({ title, ...(narration ? { narration } : {}), draw: () => {} });

test("each scene is one row: its short title, its own line, and its own address", () => {
  const rows = explainerRows([scene("Completing the square", ["We want to solve x squared plus six x equals seven."]), scene("Quiet")]);
  expect(rows).toEqual([
    { index: 0, title: "Completing the square", gist: EXPLAINER_WORDS["Completing the square"]!.gist, href: "#scene-1" },
    { index: 1, title: "Quiet", gist: "", href: "#scene-2" },
  ]);
});

test("a scene that tells what another tells is left off the list, and keeps its address", () => {
  const rows = explainerRows([scene("The unit circle draws a sine wave"), scene("Completing the square"), scene("Sine from the unit circle")]);
  expect(rows.map((r) => r.href)).toEqual(["#scene-2", "#scene-3"]);
  // Alone, it is listed.
  expect(explainerRows([scene("The unit circle draws a sine wave")]).length).toBe(1);
  expect(sceneOfHash("#scene-1", 3)).toBe(0);
});

test("every demo scene listed has a line of its own: no two alike, none spelled for the ear", () => {
  const rows = explainerRows(demoScenes);
  expect(rows.length).toBeGreaterThanOrEqual(2);
  for (const r of rows) {
    expect(r.gist.length).toBeGreaterThan(0);
    expect(r.gist).not.toMatch(/numerator|denominator|end fraction|squared/);
  }
  expect(new Set(rows.map((r) => r.gist)).size).toBe(rows.length);
  expect(new Set(rows.map((r) => r.title)).size).toBe(rows.length);
});

test("the hash opens one scene, counted from 1; anything else is the list", () => {
  const cases: [string, number | null][] = [["", null], [LIST_HASH, null], ["#scene-1", 0], ["#scene-3", 2], ["#scene-4", null], ["#scene-0", null], ["#scene-x", null], ["#scene-1x", null]];
  for (const [hash, want] of cases) expect([hash, sceneOfHash(hash, 3)]).toEqual([hash, want]);
  expect(sceneOfHash(sceneHash(2), 3)).toBe(2);
});

test("the trail goes up to the list in the page; the scene is the last step and does not link", () => {
  expect(explainerTrail(null)).toEqual([{ label: "Explainers" }]);
  expect(explainerTrail("Circle")).toEqual([{ label: "Explainers", href: LIST_HASH }, { label: "Circle" }]);
  expect(sceneOfHash(LIST_HASH, 5)).toBeNull();
});

import { ideaChip, stepChipLabel } from "./explainer-list.ts";
test("a step chip is its number and at most three words", () => {
  expect(stepChipLabel("Watch the values of two x as x comes close to 3", 0)).toBe("1 Watch the values");
  expect(stepChipLabel("From both sides…", 1)).toBe("2 From both sides");
  expect(stepChipLabel("Near the point, not at it", 2)).toBe("3 Near the point");
  expect(stepChipLabel("Why?", 3)).toBe("4 Why");
  expect(stepChipLabel(" — ", 4)).toBe("5");
});

test("a step chip is the written idea: its number and three words at most, a formula one word kept to be drawn", () => {
  const words = (idea: string, i: number) => { const c = ideaChip(idea, i); return [c.number, ...c.parts.map((p) => (p.math ? "$" + p.text + "$" : p.text))]; };
  expect(words("Drop a perpendicular from $P$ to the line.", 1)).toEqual(["2", "Drop", "a", "perpendicular"]);
  expect(words("$f'(x)$ is the slope of the tangent.", 0)).toEqual(["1", "$f'(x)$", "is", "the"]);
  expect(words("When $P$ moves.", 2)).toEqual(["3", "When", "$P$", "moves"]);
  expect(words("Why?", 3)).toEqual(["4", "Why"]);
  expect(words(" — ", 4)).toEqual(["5"]);
});
