import { describe, expect, test } from "bun:test";
import { fakeModel, type FakeStep, ModelError } from "uttag";
import { REPLY_SCHEMA } from "./blocks.ts";
import { memoryNotesStore } from "./memory.ts";
import { TUTOR_SYSTEM_PROMPT } from "./prompt.ts";
import { createTutor, parseTutorState, type TutorDeps } from "./session.ts";
import { trigGraph } from "./test-graph.ts";

type B = Record<string, unknown>;
const reply = (...blocks: B[]): FakeStep => ({ text: JSON.stringify({ blocks }), json: { blocks } });
const text = (t: string): B => ({ kind: "text", text: t });
const hint = (level: number, t: string): B => ({ kind: "hint", level, text: t });
const onProblem = { where: { kind: "problem" as const, problemId: "trig/p-cos" } };
const userText = (r: { messages: readonly { parts: readonly { type: string; text?: string }[] }[] }) =>
  r.messages.at(-1)!.parts.map((p) => p.text ?? "").join("");

function tutor(script: FakeStep[], over: Partial<TutorDeps> = {}) {
  const model = fakeModel(script);
  let clock = 1000;
  const t = createTutor({ model, graph: trigGraph(), learner: "me", now: () => clock++, ...over });
  return { t, model };
}

describe("a free question", () => {
  test("is answered as blocks, with the short prompt, the schema and graph context found by words", async () => {
    const { t, model } = tutor([reply(text("Sine squared plus cosine squared is one."), { kind: "math", latex: "\\sin^2 t + \\cos^2 t = 1" }, { kind: "concept", conceptId: "trig/pythagorean-identity" })]);
    const r = await t.ask("Why is sine squared plus cosine squared one?");
    expect(r.blocks.map((b) => b.kind)).toEqual(["text", "math", "concept"]);
    expect(r).toMatchObject({ calls: 1, repaired: [], unsure: false, gaveAnswer: false });
    const req = model.requests[0]!;
    expect(req.system).toBe(TUTOR_SYSTEM_PROMPT);
    expect(req.json?.schema).toBe(REPLY_SCHEMA);
    expect(req.tag).toBe("tutor");
    expect(userText(req)).toContain("Concepts found by searching his words (not linked to his page or problem; use one only if it fits):\n- trig/pythagorean-identity: Pythagorean identity.");
    expect(userText(req)).toContain("Question: Why is sine squared plus cosine squared one?");
  });

  test("says when it is unsure", async () => {
    const { t } = tutor([reply({ kind: "unsure", text: "I am not sure which book you mean." })]);
    expect((await t.ask("What did the book say?")).unsure).toBe(true);
  });
});

describe("a problem he is working", () => {
  test("an answer he did not ask for is sent back once, and the hint comes instead", async () => {
    const { t, model } = tutor([reply({ kind: "answer", text: "cos t = 4/5" }), reply(hint(1, "Which identity joins sine and cosine?"))]);
    const r = await t.ask("I am stuck", onProblem);
    expect(r.blocks).toEqual([{ kind: "hint", level: 1, text: "Which identity joins sine and cosine?" }]);
    expect(r).toMatchObject({ calls: 2, repaired: ["rules"], hintLevel: 1 });
    expect(userText(model.requests[1]!)).toContain("he did not ask for the answer");
    expect(model.requests[1]!.tag).toBe("tutor-repair");
  });

  test("a model that keeps breaking the rules is held by code", async () => {
    const { t } = tutor([reply(hint(3, "cos t = 0.8")), reply(hint(1, "Use the identity."), { kind: "answer", text: "0.8" })]);
    const r = await t.ask("help", onProblem);
    expect(r.blocks).toEqual([
      { kind: "hint", level: 1, text: "Use the identity." },
      { kind: "text", text: "Ask for the next hint, or ask plainly for the answer if you want it." },
    ]);
    expect(r.gaveAnswer).toBe(false);
  });

  test("hints climb one level a turn, and the state remembers the level", async () => {
    const { t, model } = tutor([reply(hint(1, "Which identity?")), reply(hint(2, "Write cos^2 t = 1 - sin^2 t."))]);
    await t.ask("help", onProblem);
    const r = await t.ask("more help", onProblem);
    expect(r).toMatchObject({ calls: 1, hintLevel: 2 });
    expect(userText(model.requests[1]!)).toContain("Highest hint level allowed now: 2");
    expect(t.state().hints).toEqual({ "trig/p-cos": 2 });
    // The earlier turn goes with the question, as a short text.
    expect(model.requests[1]!.messages.length).toBe(3);
  });

  test("a plain ask gets the answer", async () => {
    const { t, model } = tutor([reply({ kind: "answer", text: "cos t = 4/5, since cos is positive in the first quadrant." })]);
    const r = await t.ask("Just give me the answer.", onProblem);
    expect(r).toMatchObject({ gaveAnswer: true, calls: 1 });
    expect(userText(model.requests[0]!)).toContain("solution: cos t = 4/5.");
    expect(t.state().hints["trig/p-cos"]).toBe(3);
  });
});

describe("math", () => {
  test("LaTeX that does not parse is sent once to be fixed", async () => {
    const { t, model } = tutor([reply({ kind: "math", latex: "\\frac{1}{" }), { text: "", json: { fixes: [{ index: 0, latex: "\\frac{1}{2}" }] } }]);
    const r = await t.ask("what is a half?");
    expect(r.blocks).toEqual([{ kind: "math", latex: "\\frac{1}{2}" }]);
    expect(r).toMatchObject({ calls: 2, repaired: ["math"] });
    expect(model.requests[1]!.tag).toBe("tutor-math-fix");
  });

  test("still bad after the fix, it is shown as marked text", async () => {
    const { t } = tutor([reply({ kind: "math", latex: "\\frac{1}{" }), { text: "", json: { fixes: [{ index: 0, latex: "\\bogus" }] } }]);
    expect((await t.ask("what is a half?")).blocks).toEqual([{ kind: "text", text: "\\frac{1}{", unparsedMath: true }]);
  });

  test("a failed fix call does not lose the answer", async () => {
    const { t } = tutor([reply(text("A half:"), { kind: "math", latex: "\\frac{1}{" }), new ModelError({ kind: "refused-by-limits", message: "cap" })]);
    const r = await t.ask("what is a half?");
    expect(r.blocks).toEqual([{ kind: "text", text: "A half:" }, { kind: "text", text: "\\frac{1}{", unparsedMath: true }]);
  });
});

describe("pointers and shape", () => {
  test("a concept the map does not hold is sent back, then kept only as words", async () => {
    const { t } = tutor([
      reply({ kind: "concept", conceptId: "made/up", text: "See the made-up concept." }),
      reply({ kind: "concept", conceptId: "made/up", text: "See the made-up concept." }),
    ]);
    const r = await t.ask("unit circle?");
    expect(r.blocks).toEqual([{ kind: "text", text: "See the made-up concept." }]);
    expect(r.repaired).toEqual(["shape"]);
  });

  test("a reply that is not JSON is asked again; nothing usable leaves an unsure block", async () => {
    const { t } = tutor([{ text: "plain words" }, { text: "still plain" }]);
    const r = await t.ask("hello");
    expect(r.blocks).toEqual([{ kind: "unsure", text: "I could not form a clear answer this time. Please ask again, perhaps in other words." }]);
    expect(r.calls).toBe(2);
  });

  test("JSON in the text, fenced, is read", async () => {
    const { t } = tutor([{ text: "```json\n" + JSON.stringify({ blocks: [text("Hi.")] }) + "\n```" }]);
    expect((await t.ask("hello")).blocks).toEqual([{ kind: "text", text: "Hi." }]);
  });

  test("a failed first call leaves the state as it was", async () => {
    const { t } = tutor([new ModelError({ kind: "unreachable", message: "down" })]);
    await expect(t.ask("hello")).rejects.toMatchObject({ kind: "unreachable" });
    expect(t.state().turns).toEqual([]);
  });
});

describe("memory", () => {
  test("a remember block is saved as a note he can see, and the note feeds the next context", async () => {
    const notes = memoryNotesStore();
    const { t, model } = tutor(
      [reply(text("Mind the sign."), { kind: "remember", note: "misconception", text: "Took the negative root in quadrant one.", conceptId: "trig/sine-cosine" }), reply(text("ok"))],
      { notes },
    );
    const r = await t.ask("why is my cos negative?", onProblem);
    expect(r.notesAdded.map((n) => n.text)).toEqual(["Took the negative root in quadrant one."]);
    expect(r.blocks[1]).toMatchObject({ kind: "remember", noteId: "n1" });
    expect(notes.saved.get("me")!.notes.length).toBe(1);
    await t.ask("and now?", onProblem);
    expect(userText(model.requests[1]!)).toContain("- misconception (trig/sine-cosine): Took the negative root in quadrant one.");
  });

  test("without a store, remember blocks are shown but not kept", async () => {
    const { t } = tutor([reply({ kind: "remember", note: "preference", text: "Likes short answers." })]);
    const r = await t.ask("keep it short");
    expect(r.notesAdded).toEqual([]);
    expect(r.blocks[0]).not.toHaveProperty("noteId");
  });
});

describe("state", () => {
  test("is small JSON that resumes, and renders as a transcript", async () => {
    const first = tutor([reply(hint(1, "Which identity?"))]);
    await first.t.ask("help", onProblem);
    const saved = JSON.parse(JSON.stringify(first.t.state()));
    const parsed = parseTutorState(saved, "me");
    if (!parsed.ok) throw new Error(parsed.error);
    const again = tutor([reply(hint(2, "Next step."))]);
    const resumed = createTutor({ model: again.model, graph: trigGraph(), learner: "me", now: () => 5 }, parsed.state);
    expect((await resumed.ask("more", onProblem)).hintLevel).toBe(2);
    expect(resumed.transcript().map((e) => e.role)).toEqual(["learner", "tutor", "learner", "tutor"]);
    expect(resumed.transcript()[0]).toMatchObject({ role: "learner", text: "help", where: onProblem.where });
    expect(parseTutorState(saved, "you").ok).toBe(false);
    expect(parseTutorState({ ...saved, turns: [{ at: 1 }] }, "me").ok).toBe(false);
  });

  test("keeps only the latest turns", async () => {
    const { t } = tutor([reply(text("1")), reply(text("2")), reply(text("3"))], { turnsKept: 2 });
    for (const q of ["a", "b", "c"]) await t.ask(q);
    expect(t.state().turns.map((x) => x.question)).toEqual(["b", "c"]);
  });

  test("stream gives the blocks one by one, then the whole reply", async () => {
    const { t } = tutor([reply(text("One."), text("Two."))]);
    const events = [];
    for await (const e of t.stream("count")) events.push(e.type === "block" ? e.block : "done");
    expect(events).toEqual([{ kind: "text", text: "One." }, { kind: "text", text: "Two." }, "done"]);
  });

  test("questions asked at once are answered in order", async () => {
    const { t } = tutor([reply(text("first")), reply(text("second"))]);
    const [a, b] = await Promise.all([t.ask("one"), t.ask("two")]);
    expect([a.blocks, b.blocks]).toEqual([[{ kind: "text", text: "first" }], [{ kind: "text", text: "second" }]]);
    expect(t.state().turns.map((x) => x.question)).toEqual(["one", "two"]);
  });
});

describe("a question about his own notes", () => {
  const note = (text: string) => ({ where: { kind: "note" as const, page: "p1", section: "s2", text } });

  test("a note that holds a problem is worked like a course problem: a locked first hint, then a bigger one, the answer only when asked plainly", async () => {
    const { t, model } = tutor([reply(hint(1, "Write both sides as powers of two.")), reply(hint(2, "Then the exponents must agree.")), reply(text("So x is 3."))]);
    const first = await t.ask("How do I solve this?", note("Solve $2^x = 8$."));
    expect(first.blocks).toEqual([{ kind: "hint", level: 1, text: "Write both sides as powers of two." }]);
    expect(model.requests[0]!.json?.schema).not.toBe(REPLY_SCHEMA);
    expect(userText(model.requests[0]!)).toContain("He is working problem note:p1/s2.");
    const second = await t.ask("Please give me a bigger hint.", note("Solve $2^x = 8$."));
    expect(second.hintLevel).toBe(2);
    await t.ask("Please show me the answer.", note("Solve $2^x = 8$."));
    expect(model.requests[2]!.json?.schema).toBe(REPLY_SCHEMA);
  });

  test("a note that is not a problem (a definition) is answered directly", async () => {
    const { t, model } = tutor([reply(text("It means the angle measured round the circle."))]);
    await t.ask("What does this mean?", note("A radian is defined as the angle that cuts off an arc as long as the radius."));
    expect(model.requests[0]!.json?.schema).toBe(REPLY_SCHEMA);
    expect(userText(model.requests[0]!)).toContain("A free question: explain fully");
  });

  test("concepts are searched in the note's words, never only in \"How do I solve this?\"; one common word is not enough to give one", async () => {
    const { t, model } = tutor([reply(text("a")), reply(text("b"))]);
    await t.ask("How do I solve this?", note("Draw the picture: a ladder leans on a wall."));
    expect(userText(model.requests[0]!)).not.toContain("Concepts found by searching");
    expect(userText(model.requests[0]!)).not.toContain("trig/");
    await t.ask("How do I solve this?", note("Why is sine squared plus cosine squared one?"));
    expect(userText(model.requests[1]!)).toContain("- trig/pythagorean-identity: Pythagorean identity.");
  });
});
