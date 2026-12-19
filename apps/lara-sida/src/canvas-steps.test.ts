import { expect, test } from "bun:test";
import type { Region } from "./canvas-api.ts";
import { splitAtRelation } from "./canvas-steps.ts";
import { betweenMarks, canCheckSteps, canvasStepsFailure, checkStepsBody, checkStepsPath, keptSteps, readCheckReply, stepRows, stepsSummary } from "./canvas-steps.ts";

const latex = "\\begin{aligned} 2x + 2 &= 2(x + 1) \\\\ &= 2x + 1 \\\\ &= 3 \\end{aligned}";
const region = (over: Partial<Region>): Region => ({ id: "r1", page: "p1", rect: { x: 0, y: 0, w: 10, h: 10 }, state: "converted", strokeIds: ["s"], created: 1, changed: 1, ...over });

test("the route and body are the contract's", () => {
  expect(checkStepsPath("r 1")).toBe("/api/canvas/region/r%201/check-steps");
  expect(JSON.parse(checkStepsBody("p1"))).toEqual({ page: "p1" });
});

test("check my steps is offered only on a converted region with two or more lines of LaTeX", () => {
  expect(canCheckSteps(region({ result: { kind: "latex", latex } }))).toBe(true);
  expect(canCheckSteps(region({ result: { kind: "latex", latex: "x = 1" } }))).toBe(false);
  expect(canCheckSteps(region({ result: { kind: "text", text: "a \\\\ b" } }))).toBe(false);
  expect(canCheckSteps(region({ state: "converting", result: { kind: "latex", latex } }))).toBe(false);
});

test("a reply becomes one mark between each two lines: equal, not equal with its line, could not tell", () => {
  const reply = { lines: ["a", "b", "c", "d"], pairs: [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }, { from: 2, to: 3, verdict: "unknown" }], region: {} };
  const got = readCheckReply(reply);
  expect(got?.steps.lines).toEqual(["a", "b", "c", "d"]);
  expect(betweenMarks(got!.steps.check)).toEqual([
    { line: 2, mark: "follows", symbol: "=", words: "Line 2 follows from line 1" },
    { line: 3, mark: "does-not-follow", symbol: "≠", words: "Line 3 does not follow from line 2" },
    { line: 4, mark: "unknown", symbol: "?", words: "Could not tell whether line 4 follows from line 3" },
  ]);
});

test("each checked line shows its mark and, where it does not follow, one line of why that never gives the fix", () => {
  const got = readCheckReply({ lines: ["x=1", "x+1=2", "x+1=3", "y=7"], pairs: [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }, { from: 2, to: 3, verdict: "unknown" }] })!;
  const rows = stepRows(got.steps);
  expect(rows.map((r) => r.tone)).toEqual([null, "ok", "bad", "unsure"]);
  expect(rows.map((r) => r.markText)).toEqual(["", "follows", "does not follow", "not sure"]);
  expect(rows[2]!.label).toBe("Line 3 does not follow from line 2");
  expect(rows[1]!.why).toBe("");
  expect(rows[2]!.why).toContain("line 2");
  // The why names the line it is compared with and nothing of what it should be.
  for (const line of ["x=1", "x+1=2", "x+1=3", "y=7"]) expect(rows[2]!.why).not.toContain(line);
  expect(rows[3]!.why).toContain("could not");
  expect(stepsSummary(got.steps.check)).toBe("1 of 3 steps follow. Line 3 does not.");
  expect(stepsSummary(readCheckReply({ lines: ["a", "b"], pairs: [{ from: 0, to: 1, verdict: "equal" }] })!.steps.check)).toBe("1 of 1 step follows.");
  expect(stepsSummary(readCheckReply({ lines: ["a", "b"], pairs: [] })!.steps.check)).toBe("0 of 1 step follows. Line 2 could not be told.");
});

test("a reply that does not read is null, and a missing pair is could not tell", () => {
  expect(readCheckReply(null)).toBeNull();
  expect(readCheckReply({ lines: ["a"], pairs: [] })).toBeNull();
  expect(readCheckReply({ lines: ["a", 2], pairs: [] })).toBeNull();
  expect(betweenMarks(readCheckReply({ lines: ["a", "b"], pairs: [] })!.steps.check)[0]?.mark).toBe("unknown");
});

test("the pairs kept on the region show again after a reload, against its LaTeX's lines", () => {
  const kept = keptSteps({ kind: "latex", latex, steps: [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }] });
  expect(kept?.lines).toEqual(["2x + 2 = 2(x + 1)", "2x + 2 = 2x + 1", "2x + 2 = 3"]);
  expect(kept?.check.marks).toEqual(["first", "follows", "does-not-follow"]);
  expect(keptSteps({ kind: "latex", latex })).toBeNull();
  expect(keptSteps(undefined)).toBeNull();
});

test("refusals are plain sentences that never quote the service", () => {
  expect(canvasStepsFailure(409, "no-latex")).toContain("two or more lines");
  expect(canvasStepsFailure(409, "busy")).toContain("busy");
  expect(canvasStepsFailure(503, "no-math")).toContain("math service is not running");
  expect(canvasStepsFailure(null, undefined)).toContain("cannot be reached");
});

test("a checked line is cut at its first relation outside braces, so the relations stand under one another", () => {
  const cases: Array<[string, { left: string; right: string } | null]> = [
    ["x^2 - 4 = 0", { left: "x^2 - 4", right: "= 0" }],
    ["x \\leq 3", { left: "x", right: "\\leq 3" }],
    ["\\frac{a=b}{2} = c", { left: "\\frac{a=b}{2}", right: "= c" }],
    ["\\left< u, v \\right> = 0", { left: "\\left< u, v \\right>", right: "= 0" }],
    ["= 4", null],
    ["x + 1", null],
    ["\\lefteqn{x}", null],
  ];
  for (const [line, want] of cases) expect([line, splitAtRelation(line)]).toEqual([line, want]);
});
