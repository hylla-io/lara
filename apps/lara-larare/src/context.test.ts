import { describe, expect, test } from "bun:test";
import { buildContext, type ContextPart, estimateTokens, fitBudget } from "./context.ts";
import { turnRules } from "./hints.ts";
import type { Note } from "./memory.ts";
import { trigGraph } from "./test-graph.ts";

const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i}`);

describe("fitBudget", () => {
  const parts: ContextPart[] = [
    { key: "low", priority: 5, header: "Low:", lines: lines(10, "low") },
    { key: "rules", priority: 0, header: "Rules:", lines: lines(2, "rule") },
    { key: "work", priority: 1, header: "Work:", lines: lines(10, "work"), keepEnd: true },
  ];
  const count = (t: string) => t.length; // one token a character, so the arithmetic is plain

  test("never passes the budget, and the joined text's count is within the sum", () => {
    for (const budget of [0, 20, 50, 90, 200, 1000]) {
      const f = fitBudget(parts, budget, count);
      const rulesCost = count("Rules:\n") + count("rule 0\n") + count("rule 1\n");
      expect(f.tokens).toBeLessThanOrEqual(Math.max(budget, rulesCost));
      expect(count(f.text)).toBeLessThanOrEqual(f.tokens);
    }
  });

  test("priority 0 is kept whole even over the budget", () => {
    expect(fitBudget(parts, 0, count)).toMatchObject({ kept: { rules: 2 }, dropped: ["work", "low"] });
  });

  test("higher priority first; keepEnd keeps the latest lines; a part that cannot fit one line is dropped", () => {
    const f = fitBudget(parts, 50, count);
    expect(f.text).toBe(["Rules:", "rule 0", "rule 1", "Work:", "work 7", "work 8", "work 9"].join("\n"));
    expect(f.dropped).toEqual(["low"]);
  });

  test("the default count is about four characters a token", () => {
    expect(estimateTokens("abcdefgh")).toBe(2);
    expect(estimateTokens("abcdefghi")).toBe(3);
  });
});

describe("buildContext", () => {
  const g = trigGraph();
  const notes: Note[] = [
    { id: "n1", kind: "misconception", text: "Drops the minus sign under a root.", at: 1, by: "tutor", conceptId: "trig/sine-cosine" },
    { id: "n2", kind: "preference", text: "Wants a picture first.", at: 0, by: "person" },
    { id: "n3", kind: "worked", text: "The unit circle drawing helped.", at: 2, by: "tutor", conceptId: "algebra/other" },
  ];

  test("on a problem: the rules, the statement, book hints only to the allowed level, never the solution", () => {
    const rules = turnRules({ problemId: "trig/p-cos", given: 1, question: "help" });
    const c = buildContext(g, { where: { kind: "problem", problemId: "trig/p-cos" }, rules });
    expect(c.focus).toEqual(["trig/pythagorean-identity"]);
    expect(c.text).toContain("Highest hint level allowed now: 2");
    expect(c.text).toContain("hint 2: $\\cos^2 t = 1 - \\sin^2 t$");
    expect(c.text).not.toContain("hint 3");
    expect(c.text).not.toContain("4/5");
    expect(c.problem?.id).toBe("trig/p-cos");
  });

  test("a plain ask brings the solution in", () => {
    const rules = turnRules({ problemId: "trig/p-cos", given: 0, question: "just give me the answer" });
    expect(buildContext(g, { where: { kind: "problem", problemId: "trig/p-cos" }, rules }).text).toContain("solution: cos t = 4/5.");
  });

  test("what it needs comes weakest first, marked weak below the line; notes put preferences first", () => {
    const c = buildContext(g, {
      where: { kind: "concept", conceptId: "trig/pythagorean-identity" },
      rules: turnRules({ problemId: null, given: 0, question: "" }),
      mastery: { "trig/angle": 0.9, "trig/unit-circle": { strength: 0.4 } },
      notes,
    });
    const need = c.text.split("\n").filter((l) => l.startsWith("- trig/"));
    expect(need.slice(0, 3)).toEqual([
      "- trig/sine-cosine sine and cosine: not studied",
      "- trig/unit-circle unit circle: 40% WEAK",
      "- trig/angle angle: 90%",
    ]);
    const noteLines = c.text.split("\n").filter((l) => /^- (preference|misconception|worked)/.test(l));
    expect(noteLines).toEqual([
      "- preference: Wants a picture first.",
      "- misconception (trig/sine-cosine): Drops the minus sign under a root.",
      "- worked (algebra/other): The unit circle drawing helped.",
    ]);
    expect(c.text).toContain("source trig (A Made-up Trigonometry), chapter 4, section 4.1, pages 10-12");
  });

  test("a free question with no place takes its focus from search", () => {
    const c = buildContext(g, { rules: turnRules({ problemId: null, given: 0, question: "" }), related: ["trig/unit-circle", "nope"] });
    expect(c.focus).toEqual(["trig/unit-circle"]);
    expect(c.text).toContain("What it leads to:\n- trig/sine-cosine");
  });

  test("a section focuses on the concepts it holds; recent work keeps its last lines in a small budget", () => {
    const work = { text: lines(200, "a line of my work").join("\n") };
    const c = buildContext(g, { where: { kind: "section", source: "trig", chapter: "2" }, work, budget: 150, rules: turnRules({ problemId: null, given: 0, question: "" }) });
    expect(c.focus).toEqual(["trig/unit-circle"]);
    expect(c.tokens).toBeLessThanOrEqual(150);
    expect(c.text).toContain("a line of my work 199");
    expect(c.text).not.toContain("a line of my work 0\n");
  });
});

test("what the tutor cannot see this time is kept whole after the rules, whatever the budget", () => {
  const ctx = buildContext(trigGraph(), { rules: turnRules({ problemId: null, given: 0, question: "what is a slope" }), unavailable: ["The Mac is off.", "No course map."], budget: 1 });
  expect(ctx.text).toContain("Not available to you this time");
  expect(ctx.text).toContain("- The Mac is off.");
  expect(ctx.text.indexOf("Turn rules:")).toBeLessThan(ctx.text.indexOf("Not available"));
  expect(ctx.kept.unavailable).toBe(2);
});
