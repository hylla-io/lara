import { expect, test } from "bun:test";
import { claimLine, leanBody, NO_LEAN, NOT_READ } from "./proof-lean.ts";
import { LEAN_READ_ONLY, LEAN_UNDECIDED } from "./canvas-regions.ts";

const NEEDS = "This needs the Mac. It is not reachable right now.";
const lean = (truth?: string) => ({ lean: { statement: "theorem t : True", checked: "yes", ...(truth ? { truth: { verdict: truth } } : {}) } });

test("Check with Lean says what a Lean section says: the same four sentences", () => {
  expect(claimLine(200, lean("proved"), NEEDS, false)).toBe("Lean proved this.");
  expect(claimLine(200, lean("refuted"), NEEDS, false)).toBe("Lean shows this is false.");
  expect(claimLine(200, lean("unknown"), NEEDS, false)).toBe(LEAN_UNDECIDED);
  expect(claimLine(200, lean(), NEEDS, false)).toBe(LEAN_READ_ONLY);
  expect(claimLine(200, { lean: { statement: "x", checked: "not-run" }, note: "Lean did not check this: the math service is not ready." }, NEEDS, false)).toBe("Not checked by Lean: the math service is not ready.");
});

test("without a verdict it says why in plain words; away from the Mac it says the Mac is needed", () => {
  expect(claimLine(null, null, NEEDS, true)).toBe(NEEDS);
  expect(claimLine(null, null, NEEDS, false)).toBe("Lean could not be reached. Try again in a moment.");
  expect(claimLine(422, {}, NEEDS, false)).toBe(NOT_READ);
  expect(claimLine(503, {}, NEEDS, false)).toBe(NO_LEAN);
  expect(claimLine(500, {}, NEEDS, false)).toBe("Lean could not check this just now (500). Try again in a moment.");
  expect(JSON.parse(leanBody("p/1", "x > 0"))).toEqual({ problem: "p/1", statement: "x > 0" });
});
