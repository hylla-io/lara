import { expect, test } from "bun:test";
import { BUILTIN_HAND, withScript, write } from "handstil";
import { foldedResult } from "./device-convert.ts";
import { foldCapsFromInk } from "./hand-caps.ts";

test("on the device, a text reading of all-caps ink comes back in ordinary case; other kinds are left alone", () => {
  const caps = withScript(BUILTIN_HAND, { allCaps: true, own: [] });
  const ink = write("Mixed Case", caps, { seed: 4, x: 10, y: 200, size: 100, settings: { jitterScale: 0.3 } }).strokes;
  const fold = (t: string): string => foldCapsFromInk(t, ink, { hand: caps });
  expect(foldedResult({ kind: "text", text: "MIXED CASE" }, fold)).toEqual({ kind: "text", text: "Mixed Case" });
  expect(foldedResult({ kind: "latex", latex: "X^2" }, fold)).toEqual({ kind: "latex", latex: "X^2" });
  expect(foldedResult({ kind: "text", text: "MIXED CASE" }, undefined)).toEqual({ kind: "text", text: "MIXED CASE" });
  expect(foldedResult({ kind: "text", text: "A" }, () => { throw new Error("no"); })).toEqual({ kind: "text", text: "A" });
});
