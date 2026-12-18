import { expect, test } from "bun:test";
import {
  cleanSettings, cleanWords, forgetAsRead, handSource, parseAsRead, parseHandChoices, rememberAsRead, spellingOffered, spellingWords, writableText,
} from "./canvas-hand.ts";

test("the sliders' choices are read back per region; a bad entry is left out", () => {
  const text = JSON.stringify({ a: { clean: 0.25, spelling: "as-written" }, b: { clean: 2, spelling: "corrected" }, c: { clean: 0.5, spelling: "loud" }, d: 3 });
  expect(parseHandChoices(text)).toEqual({ a: { clean: 0.25, spelling: "as-written" } });
  expect(parseHandChoices("not json")).toEqual({});
  expect(parseHandChoices(null)).toEqual({});
});

test("the reader's first text is kept; a later correction does not replace it; a new reading forgets it", () => {
  let kept = rememberAsRead({}, "r1", "helo wrld");
  kept = rememberAsRead(kept, "r1", "hello wrld");
  expect(kept).toEqual({ r1: "helo wrld" });
  expect(parseAsRead(JSON.stringify(kept))).toEqual(kept);
  expect(forgetAsRead(kept, "r1")).toEqual({});
});

test("the kept texts stay under their cap, the oldest going first", () => {
  let kept: Record<string, string> = {};
  for (let i = 0; i < 505; i++) kept = rememberAsRead(kept, "r" + i, "t");
  expect(Object.keys(kept).length).toBe(500);
  expect("r0" in kept).toBe(false);
  expect("r504" in kept).toBe(true);
});

test("spelling: as written is the first reading, corrected is the text now; offered only when they differ", () => {
  expect(handSource("hello", "helo", "as-written")).toBe("helo");
  expect(handSource("hello", "helo", "corrected")).toBe("hello");
  expect(handSource("hello", undefined, "as-written")).toBe("hello");
  expect(spellingOffered("hello", "helo")).toBe(true);
  expect(spellingOffered("hello", "hello")).toBe(false);
  expect(spellingOffered("hello", undefined)).toBe(false);
  expect(spellingWords("as-written")).toBe("As written");
});

test("a hand writes math in its plain reading and no highlight marks", () => {
  expect(writableText("area ==is $\\pi r^2$==")).toBe("area is π r^2");
});

test("how clean: 0 keeps the fitted jitter, 1 has none, between shrinks evenly", () => {
  expect(cleanSettings({ jitterScale: 0.8 }, 0).jitterScale).toBeCloseTo(0.8);
  expect(cleanSettings({ jitterScale: 0.8 }, 0.5).jitterScale).toBeCloseTo(0.4);
  expect(cleanSettings({ jitterScale: 0.8 }, 1).jitterScale).toBe(0);
  expect(cleanSettings({ jitterScale: 0.8 }, Number.NaN).jitterScale).toBeCloseTo(0.8);
  expect([cleanWords(0), cleanWords(0.5), cleanWords(1)]).toEqual(["As loose as your samples", "50% of the way to your ideal letters", "Your ideal letters"]);
});
