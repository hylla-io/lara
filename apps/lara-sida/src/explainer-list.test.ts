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

import { CHIP_CHARS, stepChip, stepChipLabel } from "./explainer-list.ts";
test("a demo scene's chip is its number and at most three words", () => {
  expect(stepChipLabel("Watch the values of two x as x comes close to 3", 0)).toBe("1 Watch the values");
  expect(stepChipLabel("From both sides…", 1)).toBe("2 From both sides");
  expect(stepChipLabel("Near the point, not at it", 2)).toBe("3 Near the point");
  expect(stepChipLabel("Why?", 3)).toBe("4 Why");
  expect(stepChipLabel(" — ", 4)).toBe("5");
});

test("a step's chapter is a short title, never a cut sentence: its own title, else its idea's first clause without loose ends", () => {
  const words = (idea: string, i: number, title?: string) => {
    const c = stepChip(title === undefined ? { idea } : { idea, title }, i);
    return c.number + " " + c.parts.map((p) => (p.math ? "$" + p.text + "$" : p.text)).join("");
  };
  const cases: [string, string][] = [
    ["Watch the values of $2x$ as $x$ comes close to 3.", "1 Watch the values"],
    ["By definition, the point's across-coordinate is $\\cos x$ and its up-coordinate is $\\sin x$.", "1 Point's across-coordinate is $\\cos x$"],
    ["That limit is the derivative.", "1 Limit is the derivative"],
    ["Example: for an odd $n$, the sum is even.", "1 Odd $n$"],
    ["Turn by any angle $x$ around a circle of radius 1.", "1 Turn by any angle"],
    ["Try $x_n = 1/n$. Take a big $n$.", "1 Try $x_n = 1/n$"],
    ["From both sides they head for 6.", "1 From both sides"],
    ["Near the point, not at it: that is all a limit asks.", "1 Near the point"],
    ["Why?", "1 Why"],
  ];
  for (const [idea, want] of cases) expect([idea, words(idea, 0)]).toEqual([idea, want]);
  expect(words("Anything at all here.", 2, "Two sides close in")).toBe("3 Two sides close in");
  for (const [idea] of cases) {
    const c = stepChip({ idea }, 0);
    const text = c.parts.map((p) => p.text).join("");
    expect(text.length).toBeLessThanOrEqual(CHIP_CHARS + 10);
    expect(text).not.toMatch(/\b(the|a|an|of|is|for|to)$/i);
  }
});

test("a thin or cluttered heading is made a better short title: no step number, no filler at either end, the idea when it says more", () => {
  const words = (idea: string, title?: string) => {
    const c = stepChip(title === undefined ? { idea } : { idea, title }, 3);
    return c.number + " " + c.parts.map((p) => (p.math ? "$" + p.text + "$" : p.text)).join("");
  };
  const cases: [string, string | undefined, string][] = [
    // "4 Limit": a one-word heading, and an idea that says more about the limit.
    ["So the limit of $2x$ at 3 is 6.", "Limit", "4 Limit of $2x$"],
    ["The limits from both sides agree.", "Limit", "4 Limits from both sides"],
    // The idea says nothing of the heading's word: the heading stays.
    ["Watch the values of $2x$ as $x$ comes close to 3.", "Limit", "4 Limit"],
    // A step number and filler words are never part of the title.
    ["They head for 6.", "Step 4: The limit of the", "4 Limit"],
    ["The limit is 6.", "Step 4: The limit of the", "4 Limit is 6"],
    ["Anything.", "4. Two sides close in", "4 Two sides close in"],
    ["Anything.", "(4) Near the point and", "4 Near the point"],
    ["Anything.", "Squeeze both sides to the middle", "4 Squeeze both sides"],
    ["Anything.", "$\\lim_{x \\to 3}$", "4 $\\lim_{x \\to 3}$"],
    // No heading: the idea's first clause, its step number and a one-word label left off.
    ["4. Take the limit as $x$ nears 3.", undefined, "4 Take the limit"],
    ["Limit: the values crowd round 6.", undefined, "4 Values crowd round 6"],
    ["Limit: it.", undefined, "4 Limit"],
    ["Step 4 - Double each one.", undefined, "4 Double each one"],
    // The thin "4 Limit" a long idea used to give: a later clause that says more.
    ["So a limit is about the near, never the at: the values of the function may crowd round one number.", undefined, "4 Values of the function"],
    ["Why?", undefined, "4 Why"],
  ];
  for (const [idea, title, want] of cases) expect([idea, title, words(idea, title)]).toEqual([idea, title, want]);
  for (const [idea, title] of cases) {
    const text = stepChip(title === undefined ? { idea } : { idea, title }, 3).parts.map((p) => p.text).join("");
    expect(text.split(" ").filter((w) => w !== "").length).toBeLessThanOrEqual(6);
    expect(text).not.toMatch(/\b(the|a|an|of|and|to|is)$/i);
    expect(text).not.toMatch(/^(step\s*)?\d/i);
  }
});

test("a demo scene's chip drops a leading step number and a filler word at its end", () => {
  expect(stepChipLabel("Step 2: The limit of", 1)).toBe("2 The limit");
  expect(stepChipLabel("3. Watch the values", 2)).toBe("3 Watch the values");
});
