import { expect, test } from "bun:test";
import { asksWhy, correctionBody, pickReason, REASON_CHOICES } from "./canvas-correct.ts";

test("the question is asked when ink-read text or LaTeX changes, never for a typed block or an unchanged result", () => {
  const inked = { strokeIds: ["s1"] };
  expect(asksWhy(inked, { kind: "text", text: "helo" }, { kind: "text", text: "hello" })).toBe(true);
  expect(asksWhy(inked, { kind: "latex", latex: "x+1" }, { kind: "latex", latex: "x+2" })).toBe(true);
  expect(asksWhy(inked, { kind: "text", text: "same" }, { kind: "text", text: "same" })).toBe(false);
  expect(asksWhy({ strokeIds: [] }, { kind: "text", text: "a" }, { kind: "text", text: "b" })).toBe(false);
});

test("two answers, none chosen at first; a second press takes the answer back", () => {
  expect(REASON_CHOICES.map((c) => c.label)).toEqual(["The reader erred", "My work changed"]);
  expect(pickReason(null, "misread")).toBe("misread");
  expect(pickReason("misread", "my-change")).toBe("my-change");
  expect(pickReason("misread", "misread")).toBeNull();
});

test("no answer sends no reason; an answer goes with the result", () => {
  const result = { kind: "text" as const, text: "hello" };
  expect(JSON.parse(correctionBody("p1", result, null))).toEqual({ page: "p1", result });
  expect(JSON.parse(correctionBody("p1", result, "misread"))).toEqual({ page: "p1", result, reason: "misread" });
});
