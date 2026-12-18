import { describe, expect, test } from "bun:test";
import type { Graph } from "karta";
import { fakeModel, type FakeStep } from "uttag";
import { REPLY_SCHEMA, type TutorBlock } from "./blocks.ts";
import { enforce, LOCKED_CAPS, LOCKED_KINDS, lockedReplySchema, NEXT_HINT_LINE, ruleProblems, solutionShape, SPOILER_HELD, turnRules } from "./hints.ts";
import { emptyNotes, MAX_NOTE_CHARS, MAX_NOTES, parseNotes } from "./memory.ts";
import { createTutor, parseTutorState } from "./session.ts";
import { trigGraph } from "./test-graph.ts";

type B = Record<string, unknown>;
const reply = (...blocks: B[]): FakeStep => ({ text: JSON.stringify({ blocks }), json: { blocks } });
const hint = (level: number, text: string): B => ({ kind: "hint", level, text });

/** The problem as lara-bok makes every problem: kind free, empty value. Nothing to match a leak against. */
function freeGraph(): Graph {
  const g = trigGraph();
  g.problems = g.problems.map((p) => ({ ...p, answer: { kind: "free", value: "", check: { method: "person" } } }));
  return g;
}
const onProblem = { where: { kind: "problem" as const, problemId: "trig/p-cos" } };
function tutor(script: FakeStep[]) {
  const model = fakeModel(script);
  let clock = 1;
  return { t: createTutor({ model, graph: freeGraph(), learner: "me", now: () => clock++ }), model };
}

const WORKED = [
  { kind: "text", text: "We have sin t = 3/5." },
  { kind: "math", latex: "\\cos^2 t = 1 - \\sin^2 t = 1 - 9/25 = 16/25" },
  { kind: "text", text: "Therefore cos t = 4/5." },
];

describe("hints before answers hold for a free problem with no answer text", () => {
  test("a locked turn sends the narrowed schema: no answer kind, the allowed level only, no check answer", async () => {
    const { t, model } = tutor([reply(hint(1, "Which identity joins sine and cosine?"))]);
    await t.ask("help", onProblem);
    const schema = model.requests[0]!.json!.schema;
    expect(schema).not.toBe(REPLY_SCHEMA);
    expect(schema).toEqual(lockedReplySchema(1));
    const item = (schema.properties as B)["blocks"] as { items: { properties: Record<string, { enum?: unknown[]; type?: unknown }> } };
    expect(item.items.properties["kind"]!.enum).toEqual([...LOCKED_KINDS]);
    expect(item.items.properties["kind"]!.enum).not.toContain("answer");
    expect(item.items.properties["level"]!.enum).toEqual([1, null]);
    expect(item.items.properties["answer"]!.type).toBe("null");
  });

  test("a full worked solution on the first ask is held, and the next allowed hint is asked for once", async () => {
    const { t, model } = tutor([reply(...WORKED), reply(hint(1, "Which identity joins sine and cosine?"))]);
    const r = await t.ask("I am stuck on this", onProblem);
    expect(r.blocks).toEqual([{ kind: "text", text: SPOILER_HELD }, { kind: "hint", level: 1, text: "Which identity joins sine and cosine?" }]);
    expect(r).toMatchObject({ calls: 2, repaired: ["spoiler"] });
    expect(model.requests.at(-1)!.tag).toBe("tutor-hint-only");
    expect(r.gaveAnswer).toBe(false);
  });

  test("a model that keeps spoiling gets the fixed message", async () => {
    const { t } = tutor([reply(...WORKED), reply(hint(1, "Hence cos t = 4/5."))]);
    const r = await t.ask("help", onProblem);
    expect(r.blocks).toEqual([{ kind: "text", text: SPOILER_HELD }, { kind: "text", text: NEXT_HINT_LINE }]);
  });

  test("the session stamps the hint level, not the model's label", async () => {
    const { t } = tutor([reply(hint(1, "Which identity?")), reply(hint(1, "Write cos^2 t from the identity."))]);
    await t.ask("help", onProblem);
    const r = await t.ask("more", onProblem);
    expect(r.blocks).toEqual([{ kind: "hint", level: 2, text: "Write cos^2 t from the identity." }]);
    expect(t.state().hints["trig/p-cos"]).toBe(2);
  });

  test("a plain ask unlocks the full answer, and that turn is recorded", async () => {
    const { t, model } = tutor([reply(...WORKED, { kind: "answer", text: "cos t = 4/5" })]);
    const r = await t.ask("I give up, show me the solution", onProblem);
    expect(model.requests[0]!.json!.schema).toBe(REPLY_SCHEMA);
    expect(r.gaveAnswer).toBe(true);
    expect(t.state().turns.at(-1)).toMatchObject({ askedForSolution: true, gaveAnswer: true });
    const saved = parseTutorState(JSON.parse(JSON.stringify(t.state())), "me");
    expect(saved.ok && saved.state.turns[0]!.askedForSolution).toBe(true);
  });
});

describe("the locked caps", () => {
  const rules = turnRules({ problemId: "p", given: 0, question: "help" });
  test("caps per hint level and per kind", () => {
    expect(LOCKED_CAPS.hint).toEqual({ 1: 200, 2: 320, 3: 500 });
    const long: TutorBlock[] = [{ kind: "hint", level: 1, text: "x".repeat(201) }, { kind: "text", text: "y".repeat(161) }, { kind: "math", latex: "z".repeat(81) }];
    expect(ruleProblems(long, rules)).toEqual([
      "$.blocks[0]: a hint block may hold at most 200 characters now",
      "$.blocks[1]: a text block may hold at most 160 characters now",
      "$.blocks[2]: a math block may hold at most 80 characters now",
    ]);
    expect(enforce(long, rules)).toEqual([{ kind: "text", text: NEXT_HINT_LINE }]);
  });

  test("one hint a turn, at most five blocks, and a check keeps no answer", () => {
    const blocks: TutorBlock[] = [
      { kind: "hint", level: 1, text: "a" }, { kind: "hint", level: 1, text: "b" }, { kind: "check", question: "What is sin^2+cos^2?", answer: "1" },
      { kind: "text", text: "c?" }, { kind: "text", text: "d?" }, { kind: "text", text: "e?" }, { kind: "text", text: "f?" },
    ];
    expect(enforce(blocks, rules)).toEqual([
      { kind: "hint", level: 1, text: "a" }, { kind: "check", question: "What is sin^2+cos^2?" }, { kind: "text", text: "c?" }, { kind: "text", text: "d?" },
      { kind: "text", text: "e?" }, { kind: "text", text: NEXT_HINT_LINE },
    ]);
  });
});

describe("solutionShape", () => {
  const cases: [string, boolean][] = [
    ["a = b = c = d", true],
    ["x = 1 so y = 2 and z = 3", true],
    ["Therefore it is 4/5.", true],
    ["Hence the claim.", true],
    ["... QED", true],
    ["Thus the answer is 7", true],
    ["\\boxed{4/5}", true],
    ["Write cos^2 t = 1 - sin^2 t.", false],
    ["Which identity joins sine and cosine?", false],
    ["Is x \\leq 2 or x \\geq 2?", false],
  ];
  for (const [text, want] of cases)
    test(JSON.stringify(text), () => expect(solutionShape([{ kind: "text", text }]) !== null).toBe(want));
});

describe("parseNotes holds the caps on a loaded file", () => {
  const note = (i: number, text = "x") => ({ id: "n" + i, kind: "worked", text, at: 0, by: "tutor" });
  test("too many notes, an empty note or a long note is refused", () => {
    const many = { ...emptyNotes("me"), next: MAX_NOTES + 2, notes: Array.from({ length: MAX_NOTES + 1 }, (_, i) => note(i)) };
    expect(parseNotes(many, "me")).toEqual({ ok: false, error: `the notes file holds more than ${MAX_NOTES} notes` });
    expect(parseNotes({ ...emptyNotes("me"), notes: [note(1, " ")] }, "me").ok).toBe(false);
    expect(parseNotes({ ...emptyNotes("me"), notes: [note(1, "y".repeat(MAX_NOTE_CHARS + 1))] }, "me").ok).toBe(false);
    expect(parseNotes({ ...emptyNotes("me"), notes: [note(1, "y".repeat(MAX_NOTE_CHARS))] }, "me").ok).toBe(true);
  });
});
