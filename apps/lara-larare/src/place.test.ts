import { describe, expect, test } from "bun:test";
import { fakeModel, type FakeStep } from "uttag";
import { buildContext, placeKey, type Where } from "./context.ts";
import { turnRules } from "./hints.ts";
import { createTutor } from "./session.ts";
import { trigGraph } from "./test-graph.ts";

const reply = (t: string): FakeStep => ({ text: "", json: { blocks: [{ kind: "text", text: t }] } });
const sent = (r: { messages: readonly { parts: readonly { type: string; text?: string }[] }[] }): string => r.messages.map((m) => m.parts.map((p) => p.text ?? "").join("")).join("\n---\n");

describe("a place", () => {
  test("has one key, the same for the same place, apart from every other", () => {
    const places: (Where | undefined)[] = [
      undefined,
      { kind: "concept", conceptId: "trig/angle" },
      { kind: "problem", problemId: "trig/p-cos" },
      { kind: "unit", unitId: "u/1", title: "Angles", conceptIds: [] },
      { kind: "note", page: "p1", section: "s2", text: "anything" },
      { kind: "note", page: "p1", text: "anything" },
    ];
    const keys = places.map(placeKey);
    expect(new Set(keys).size).toBe(places.length);
    expect(keys[0]).toBe("");
    expect(placeKey({ kind: "note", page: "p1", section: "s2", text: "other words" })).toBe(keys[4]!);
  });

  test("a unit puts its title and its first concepts in the context", () => {
    const ctx = buildContext(trigGraph(), { rules: turnRules({ problemId: null, given: 0, question: "what is here" }), where: { kind: "unit", unitId: "u/1", title: "Circles", conceptIds: ["trig/angle", "trig/unit-circle", "trig/no-such"], problemIds: ["trig/p-cos"] } });
    expect(ctx.focus).toEqual(["trig/angle", "trig/unit-circle"]);
    expect(ctx.text).toContain('unit "Circles" of the course, with 3 concepts and 1 problems');
  });

  test("a marked part of a notebook page puts its page and its text in the context", () => {
    const ctx = buildContext(trigGraph(), { rules: turnRules({ problemId: null, given: 0, question: "is this right" }), where: { kind: "note", page: "p1", section: "s2", text: "sin^2 + cos^2 = 1" } });
    expect(ctx.text).toContain("a marked part of his notebook page p1, section s2");
    expect(ctx.text).toContain("it holds: sin^2 + cos^2 = 1");
  });
});

test("the earlier turns sent with a question are those of the same place only", async () => {
  const model = fakeModel([reply("About angles."), reply("About the problem."), reply("Angles again.")]);
  const t = createTutor({ model, graph: trigGraph(), learner: "me", now: () => 1 });
  const angle = { kind: "concept" as const, conceptId: "trig/angle" };
  await t.ask("What is an angle?", { where: angle });
  await t.ask("How do I start?", { where: { kind: "problem", problemId: "trig/p-cos" } });
  await t.ask("And a right angle?", { where: angle });
  const third = sent(model.requests[2]!);
  expect(third).toContain("What is an angle?");
  expect(third).not.toContain("How do I start?");
  expect(sent(model.requests[1]!)).not.toContain("What is an angle?");
});
