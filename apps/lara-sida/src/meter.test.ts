import { expect, test } from "bun:test";
import { createRateMeter } from "./meter.ts";

test("counts events in the last second", () => {
  const m = createRateMeter();
  for (let t = 0; t < 1000; t += 4) m.add(t);
  expect(m.rate(999)).toBe(250);
  // The window is (now - 1000, now], so the event at 500 has left it.
  expect(m.rate(1500)).toBe(124);
  expect(m.rate(5000)).toBe(0);
});

test("a shorter window scales to one second", () => {
  const m = createRateMeter({ windowMs: 250 });
  for (let t = 0; t < 250; t += 10) m.add(t);
  expect(m.rate(249)).toBe(100);
});
