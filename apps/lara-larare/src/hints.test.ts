import { describe, expect, test } from "bun:test";
import type { TutorBlock } from "./blocks.ts";
import { answerValues, asksForAnswer, enforce, hintLevelOf, ruleProblems, turnRules } from "./hints.ts";
import { trigGraph } from "./test-graph.ts";

describe("asksForAnswer", () => {
  const cases: [string, boolean][] = [
    ["Just give me the answer.", true],
    ["What is the answer?", true],
    ["Show me the full solution please", true],
    ["I give up, solve it for me", true],
    ["tell me the answer", true],
    ["Don't tell me the answer, just a hint", false],
    ["Can I get a hint?", false],
    ["Is my answer right?", false],
    ["Please do not show me the solution yet", false],
  ];
  for (const [q, want] of cases) test(`${JSON.stringify(q)} -> ${want}`, () => expect(asksForAnswer(q)).toBe(want));
});

describe("turnRules", () => {
  test("a free question has no limits", () => {
    expect(turnRules({ problemId: null, given: 0, question: "why?" })).toEqual({ problemId: null, maxHint: 3, answerAllowed: true });
  });
  test("on a problem the hint level climbs one at a time", () => {
    expect(turnRules({ problemId: "p", given: 0, question: "help" }).maxHint).toBe(1);
    expect(turnRules({ problemId: "p", given: 1, question: "help" }).maxHint).toBe(2);
    expect(turnRules({ problemId: "p", given: 3, question: "help" }).maxHint).toBe(3);
  });
  test("a plain ask allows the answer", () => {
    expect(turnRules({ problemId: "p", given: 0, question: "just give me the answer" })).toEqual({ problemId: "p", maxHint: 3, answerAllowed: true });
  });
});

describe("rules on blocks", () => {
  const rules = turnRules({ problemId: "trig/p-cos", given: 0, question: "help" });
  const values = answerValues(trigGraph().problems[0]);

  test("the answer values of a number answer of three or more characters", () => {
    expect(values).toEqual(["0.8"]);
    expect(answerValues({ ...trigGraph().problems[0]!, answer: { kind: "number", value: 3, check: { method: "tolerance" } } })).toEqual([]);
  });

  test("finds an answer block, a hint too high and a leak", () => {
    const blocks: TutorBlock[] = [
      { kind: "hint", level: 1, text: "Think of the identity." },
      { kind: "hint", level: 2, text: "Write cos^2 t." },
      { kind: "answer", text: "cos t = 4/5" },
      { kind: "text", text: "So it is 0. 8" },
    ];
    expect(ruleProblems(blocks, rules, values)).toEqual([
      "$.blocks[1]: hint level 2 is above the 1 allowed this turn",
      "$.blocks[2]: he did not ask for the answer; give a hint instead",
      "$.blocks[3]: it gives away the final answer",
    ]);
    expect(enforce(blocks, rules, values)).toEqual([
      { kind: "hint", level: 1, text: "Think of the identity." },
      { kind: "text", text: "Ask for the next hint, or ask plainly for the answer if you want it." },
    ]);
  });

  test("blocks that keep the rules pass unchanged", () => {
    const blocks: TutorBlock[] = [{ kind: "hint", level: 1, text: "Which identity?" }];
    expect(ruleProblems(blocks, rules, values)).toEqual([]);
    expect(enforce(blocks, rules, values)).toEqual(blocks);
    expect(hintLevelOf(blocks)).toBe(1);
  });
});
