import { expect, test } from "bun:test";
import type { Block } from "blicka";
import { checkStepsBody, checkStepsFailure, markText, mathLines, stepMarkAttrs, stepMarks, stepsAnnouncement } from "./steps-check.ts";

const math = (latex: string): Block => ({ kind: "math", latex, doubt: 0, doubts: [] });

test("only a reading of two or more math lines can be checked; crossed-out blocks are left aside", () => {
  expect(mathLines([math("x^2 = 4"), math(" x = 2 ")])).toEqual(["x^2 = 4", "x = 2"]);
  expect(mathLines([math("x = 1"), { kind: "crossed-out", doubt: 0, doubts: [] }, math("x + 1 = 2")])).toEqual(["x = 1", "x + 1 = 2"]);
  expect(mathLines([math("x = 1")])).toBeNull();
  expect(mathLines([math("x = 1"), { kind: "text", text: "so", doubt: 0, doubts: [] }])).toBeNull();
  expect(mathLines([math("x = 1"), math("  ")])).toBeNull();
  expect(JSON.parse(checkStepsBody(["a", "b"]))).toEqual({ steps: ["a", "b"], syntax: "latex" });
});

// The reply fundera's check_steps gives, with the reasons it gives.
const reply = {
  pairs: [
    { from: 0, to: 1, verdict: "equal", method: "symbolic", reason: "the equations differ by the nonzero factor 2" },
    { from: 1, to: 2, verdict: "not-equal", method: "symbolic", reason: "x = -2 solves only the earlier equation", counterexample: { point: { x: "-2" } } },
    { from: 2, to: 3, verdict: "unknown", method: "none", reason: "could not decide" },
  ],
  all_follow: false,
  first_failure: 2,
};

test("each line gets one mark from the pair that ends at it", () => {
  expect(stepMarks(reply, 4)).toEqual({ marks: ["first", "follows", "does-not-follow", "unknown"], firstFailure: 2 });
  expect(stepMarks({ pairs: [{ from: 0, to: 1, verdict: "equal" }], all_follow: true, first_failure: null }, 2)).toEqual({ marks: ["first", "follows"], firstFailure: null });
});

test("a missing, odd or out-of-range pair leaves its line at could not tell", () => {
  const odd = { pairs: [{ from: 0, to: 1, verdict: "maybe" }, { from: 0, to: 2, verdict: "equal" }, { from: 2, to: 3, verdict: "equal" }, null, 5] };
  expect(stepMarks(odd, 3)).toEqual({ marks: ["first", "unknown", "unknown"], firstFailure: 1 });
  expect(stepMarks({ error: "bad" }, 3)).toBeNull();
  expect(stepMarks(null, 3)).toBeNull();
});

test("nothing the page keeps or says holds the service's reason or counterexample", () => {
  const check = stepMarks(reply, 4)!;
  const said = [JSON.stringify(check), stepsAnnouncement(check), ...check.marks.map(markText)].join(" ");
  for (const secret of ["-2", "solves", "factor", "counterexample", "could not decide"]) expect({ secret, shown: said.includes(secret) }).toEqual({ secret, shown: false });
});

test("the announcement names the first failing line only", () => {
  expect(stepsAnnouncement(stepMarks(reply, 4)!)).toBe("Checked. Line 3 does not follow from line 2. Look for the mistake there.");
  expect(stepsAnnouncement({ marks: ["first", "unknown"], firstFailure: 1 })).toBe("Checked. The service could not tell whether line 2 follows from line 1.");
  expect(stepsAnnouncement({ marks: ["first", "follows", "follows"], firstFailure: null })).toBe("Checked 3 lines. Every line follows from the line above.");
});

test("a check that did not come back degrades to a plain note", () => {
  expect(checkStepsFailure(404)).toBe("This server cannot check steps yet.");
  expect(checkStepsFailure(503)).toContain("not running");
  expect(checkStepsFailure(null)).toContain("cannot be reached");
  expect(checkStepsFailure(500)).toContain("500");
});

test("a step mark is an image with a name, so a screen reader reads it", () => {
  expect(stepMarkAttrs("does-not-follow", 3)).toEqual({ role: "img", "aria-label": "Line 3: does not follow from the line above" });
});
