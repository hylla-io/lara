import { expect, test } from "bun:test";
import { Measures, percentile } from "./canvas-measures.ts";

test("percentiles by nearest rank", () => {
  const v = Array.from({ length: 100 }, (_, i) => i + 1);
  expect(percentile(v, 0.5)).toBe(50);
  expect(percentile(v, 0.99)).toBe(99);
  expect(percentile([7], 0.99)).toBe(7);
  expect(percentile([], 0.5)).toBeNaN();
});

test("event-to-paint keeps only the last 500 events", () => {
  const m = new Measures(500);
  for (let i = 0; i < 500; i++) m.painted(0, 100);
  for (let i = 0; i < 500; i++) m.painted(10, 14);
  expect(m.latency()).toEqual({ p50: 4, p99: 4, count: 500 });
});

test("long frames are counted over the last ten seconds, and a pause is not one", () => {
  const m = new Measures();
  m.frame(0);
  m.frame(16);
  m.frame(60);
  expect(m.longFrames(60)).toBe(1);
  m.pause();
  m.frame(5000);
  expect(m.longFrames(5000)).toBe(1);
  expect(m.longFrames(10_100)).toBe(0);
});

test("coalesced samples a second come from the running total", () => {
  const m = new Measures();
  m.coalesced(0, 0);
  m.coalesced(1000, 120);
  m.coalesced(2000, 360);
  expect(m.coalescedPerSecond(2000)).toBe(180);
});
