import { expect, test } from "bun:test";
import { claimResult, leanBody, NO_LEAN, NOT_READ, NOT_READY } from "./proof-lean.ts";
import { LEAN_READ_ONLY, LEAN_UNDECIDED } from "./canvas-regions.ts";

const NEEDS = "This needs the Mac. It is not reachable right now.";
const lean = (truth?: string) => ({ lean: { statement: "theorem t : True", checked: "yes", ...(truth ? { truth: { verdict: truth } } : {}) } });

test("a check says its verdict in plain words, and Lean's own sentence waits behind Details", () => {
  expect(claimResult(200, lean("proved"), NEEDS, false)).toEqual({ line: "True: your claim was proved.", why: "Lean proved this." });
  expect(claimResult(200, lean("refuted"), NEEDS, false)).toEqual({ line: "False: its opposite was proved.", why: "Lean shows this is false." });
  expect(claimResult(200, lean("unknown"), NEEDS, false)).toEqual({ line: "Not decided: neither your claim nor its opposite could be proved.", why: LEAN_UNDECIDED });
  expect(claimResult(200, lean(), NEEDS, false)).toEqual({ line: "Your claim was read, but not decided.", why: LEAN_READ_ONLY });
  expect(claimResult(200, { lean: { statement: "x", checked: "not-run" }, note: "Lean did not check this: the math service is not ready." }, NEEDS, false)).toEqual({
    line: NOT_READY,
    why: "Not checked by Lean: the math service is not ready.",
  });
});

test("without a verdict it says why in plain words; away from the Mac it says the Mac is needed", () => {
  expect(claimResult(null, null, NEEDS, true)).toEqual({ line: NEEDS, why: null });
  expect(claimResult(null, null, NEEDS, false).line).toBe("Checking could not be reached. Try again in a minute.");
  expect(claimResult(422, {}, NEEDS, false)).toEqual({ line: NOT_READ, why: null });
  expect(claimResult(503, {}, NEEDS, false)).toEqual({ line: NO_LEAN, why: "Lean is not set up on your Mac." });
  expect(claimResult(500, {}, NEEDS, false)).toEqual({ line: "Checking did not work just now. Try again in a minute.", why: "Lean's service answered 500." });
  expect(JSON.parse(leanBody("p/1", "x > 0"))).toEqual({ problem: "p/1", statement: "x > 0" });
});

test("no plain line says Lean, a service or a model: those words are for Details", () => {
  const lines = [claimResult(200, { lean: { statement: "x", checked: "not-run" } }, NEEDS, false), claimResult(503, {}, NEEDS, false), claimResult(500, {}, NEEDS, false), claimResult(200, lean("proved"), NEEDS, false)].map((r) => r.line);
  for (const l of lines) expect(l).not.toMatch(/Lean|service|model/);
});
