import { expect, test } from "bun:test";
import { opaqueId, shuffled } from "./seed.ts";

test("the same seed gives the same order, another seed another", () => {
  const items = Array.from({ length: 20 }, (_, i) => i);
  expect(shuffled(items, 1)).toEqual(shuffled(items, 1));
  expect(shuffled(items, 1)).not.toEqual(shuffled(items, 2));
  expect([...shuffled(items, 1)].sort((a, b) => a - b)).toEqual(items);
});

test("an opaque id is stable, hides the item id and differs by seed", () => {
  const a = opaqueId({ seed: 1, itemId: "own-page-03" });
  expect(a).toBe(opaqueId({ seed: 1, itemId: "own-page-03" }));
  expect(a).not.toContain("own");
  expect(a).toMatch(/^page-[0-9a-f]{12}$/);
  expect(a).not.toBe(opaqueId({ seed: 2, itemId: "own-page-03" }));
  expect(a).not.toBe(opaqueId({ seed: 1, itemId: "own-page-04" }));
});
