import { expect, test } from "bun:test";
import { distinctTurns, goesWords, humanWho } from "./tutor-data.ts";
import { aboutHash, addCost, askBody, askFailure, asCost, asTutorReply, asTutorState, costWords, dollars, followUps, parseAbout, QUESTION_MAX, todayCostWords, tutorWho, proseOfMath, tutorPieces, unitHref } from "./tutor-data.ts";

test("what a question is about comes from the hash, and goes back into it", () => {
  expect(parseAbout("#concept=c%2Flimit")).toEqual({ concept: "c/limit" });
  expect(parseAbout("#problem=p1")).toEqual({ problem: "p1" });
  for (const h of ["", "#q", "#concept=", "#topic=x", "#concept=%E0%A4%A"]) expect(parseAbout(h)).toBeNull();
  expect(aboutHash({ concept: "c/limit" })).toBe("#concept=c%2Flimit");
  expect(aboutHash(null)).toBe("");
});

test("the body names the question and at most one subject; an empty or long question is not sent", () => {
  expect(askBody("  Why?  ", { problem: "p1" })).toEqual({ body: JSON.stringify({ question: "Why?", problem: "p1" }) });
  expect(askBody("Why?", null)).toEqual({ body: JSON.stringify({ question: "Why?" }) });
  expect(askBody("   ", null)).toEqual({ problem: "Write a question first." });
  expect("problem" in askBody("x".repeat(QUESTION_MAX + 1), null)).toBe(true);
});

test("a reply is on with blocks, or off with its reason; unknown blocks are dropped", () => {
  expect(asTutorReply({ on: false, reason: "The tutor is off: no key" })).toEqual({ on: false, reason: "The tutor is off: no key" });
  expect(asTutorReply({ on: true, blocks: [{ kind: "text", text: "Hi" }, { kind: "html", html: "<b>" }, 3], hintLevel: 1, gaveAnswer: false })).toEqual({ on: true, blocks: [{ kind: "text", text: "Hi" }], hintLevel: 1, gaveAnswer: false });
  for (const bad of [null, {}, { on: true }, { on: false }]) expect(asTutorReply(bad)).toBeNull();
});

test("hints before answers: after a hint on a problem, a bigger hint, then the answer only when asked", () => {
  const hint = { hintLevel: 1, gaveAnswer: false, blocks: [{ kind: "hint" as const, level: 1 as const, text: "Look." }] };
  expect(followUps(hint, { problem: "p" }).map((f) => f.label)).toEqual(["A bigger hint", "Show me the answer"]);
  expect(followUps({ ...hint, hintLevel: 3 }, { problem: "p" }).map((f) => f.label)).toEqual(["Show me the answer"]);
  expect(followUps({ ...hint, gaveAnswer: true }, { problem: "p" })).toEqual([]);
  expect(followUps(hint, { concept: "c" })).toEqual([]);
  // A note that holds a problem is hinted like one: the same next asks.
  expect(followUps(hint, { note: "p1/s2" }).map((f) => f.label)).toEqual(["A bigger hint", "Show me the answer"]);
  expect(followUps({ ...hint, blocks: [{ kind: "text", text: "x" }] }, { problem: "p" })).toEqual([]);
  expect(tutorWho(hint.blocks)).toBe("Tutor · a hint, not the answer");
  expect(tutorWho([{ kind: "answer", text: "6" }])).toBe("Tutor · the answer");
  // The notebook's Agent sheet names its speaker "Agent", as its heading does.
  expect(tutorWho([{ kind: "answer", text: "6" }], "Agent")).toBe("Agent · the answer");
  expect(tutorWho(hint.blocks, "Agent")).toBe("Agent · a hint, not the answer");
  expect(tutorWho([], "Agent")).toBe("Agent");
});

test("the kept conversation comes from the server, his question then the reply, in order; bad turns are skipped", () => {
  const state = asTutorState({
    v: 1, on: true, reason: null,
    turns: [
      { question: "Why?", about: { concept: "c" }, blocks: [{ kind: "text", text: "Because." }, { kind: "html", html: "x" }], hintLevel: 0, gaveAnswer: false },
      { question: 3, blocks: [] },
      { question: "Stuck", about: null, blocks: [{ kind: "hint", level: 1, text: "Look." }], hintLevel: 1, gaveAnswer: false },
    ],
  });
  expect(state).toEqual({
    on: true, reason: null, today: null,
    turns: [
      { who: "you", text: "Why?" }, { who: "tutor", blocks: [{ kind: "text", text: "Because." }], hintLevel: 0, gaveAnswer: false },
      { who: "you", text: "Stuck" }, { who: "tutor", blocks: [{ kind: "hint", level: 1, text: "Look." }], hintLevel: 1, gaveAnswer: false },
    ],
  });
  expect(asTutorState({ v: 1, on: false, reason: "The tutor is not switched on yet", turns: [] })).toEqual({ on: false, reason: "The tutor is not switched on yet", turns: [], today: null });
  for (const bad of [null, {}, { v: 1, on: "yes", turns: [] }, { v: 1, on: true }]) expect(asTutorState(bad)).toBeNull();
});

test("a failed ask says what to do", () => {
  expect(askFailure(null, null)).toContain("still in the box");
  expect(askFailure(503, { error: "tutor", message: "The model did not answer." })).toBe("The model did not answer.");
  expect(askFailure(404, {})).toContain("not in your course");
  // No status number, no "server": words for a learner.
  for (const s of [null, 500, 400, 413]) expect(askFailure(s, {})).not.toMatch(/server|\d{3}/);
});

test("a sentence sent as mathematics reads as text, its symbols inline; a formula stays a formula", () => {
  expect(proseOfMath("\\text{The integer } x \\text{ is even.}")).toBe("The integer $x$ is even.");
  expect(proseOfMath("\\text{So } \\sqrt{2} \\notin \\mathbb{Z} \\text{, as we wanted to show.}")).toBe("So $\\sqrt{2} \\notin \\mathbb{Z}$, as we wanted to show.");
  expect(proseOfMath("\\text{It has } 2 \\text{ roots in all.}")).toBe("It has 2 roots in all.");
  expect(proseOfMath("x \\in A \\text{ and } y \\in B")).toBeNull();
  expect(proseOfMath("f(x) = 0 \\quad \\text{if } x < 0")).toBeNull();
  expect(proseOfMath("\\sqrt{2} \\in \\mathbb{Z}")).toBeNull();
  expect(proseOfMath("\\text{broken")).toBeNull();
});

test("a book section and the idea it backs are one pointer line, in the reply's order", () => {
  const names = { concept: (id: string) => (id === "c/even" ? "Even, odd, divides" : undefined), book: (id: string) => (id === "bop" ? "Book of Proof" : undefined) };
  const pieces = tutorPieces(
    [
      { kind: "text", text: "Look at the definition." },
      { kind: "concept", conceptId: "c/even" },
      { kind: "section", source: "bop", chapter: "4", section: "4.2" },
      { kind: "section", source: "other", chapter: "1" },
    ] as never,
    names,
  );
  expect(pieces.map((p) => (p.kind === "pointer" ? [p.conceptId, p.text, p.where] : p.block.kind))).toEqual([
    "text",
    ["c/even", "Even, odd, divides", "Book of Proof, 4, 4.2"],
    [null, "other, 1", null],
  ]);
});

test("cost is shown as the ledger recorded it, and says what kind of number it is; nothing is guessed", () => {
  const r = (usd: number | null, calls = 1, unknownCalls = 0) => ({ usd, calls, unknownCalls, kind: "reported" as const });
  const s = (usd: number | null, calls = 1, unknownCalls = 0) => ({ usd, calls, unknownCalls, kind: "list-price-subscription" as const });
  const cases: [Parameters<typeof costWords>[0], string | null][] = [
    [r(0.0412), "This cost about $0.04."],
    [s(0.0412), "This cost about $0.04 at list price, on your subscription."],
    [r(0.001), "This cost under a cent."],
    [r(0), "This was free."],
    [r(0.04, 2, 1), "This cost about $0.04; one call did not report its cost."],
    [r(null), "Its cost was not reported."],
    [r(null, 2, 2), "Their cost was not reported."],
    [r(0, 0), null],
    [null, null],
  ];
  for (const [c, words] of cases) expect({ c, words: costWords(c) }).toEqual({ c, words });
  expect(todayCostWords(s(0.31, 7))).toBe("Today: 7 calls, about $0.31 at list price, on your subscription.");
  expect(todayCostWords(r(null, 1, 1))).toBe("Today: 1 call, cost not reported.");
  expect(todayCostWords(r(0, 0))).toBeNull();
  expect(addCost(r(0.1, 2), r(null, 1, 1))).toEqual(r(0.1, 3, 1));
  expect(dollars(1.2)).toBe("$1.20");
  expect(dollars(0.0001)).toBe("under a cent");
  expect(todayCostWords(r(0.0001, 2))).toBe("Today: 2 calls, under a cent.");
  expect(asCost({ usd: 0.02, calls: 1, unknownCalls: 0, kind: "reported" })).toEqual(r(0.02));
  for (const bad of [null, { usd: -1, calls: 1, unknownCalls: 0, kind: "reported" }, { usd: 1, calls: 1, unknownCalls: 0, kind: "guess" }]) expect(asCost(bad)).toBeNull();
  expect(asTutorReply({ on: true, blocks: [], cost: { usd: 0.02, calls: 1, unknownCalls: 0, kind: "reported" } })).toMatchObject({ cost: r(0.02) });
});

test("a unit's chip goes to the unit in its track", () => {
  expect(unitHref("unit/calculus-1/7")).toBe("/course.html#/track/calculus-1/7");
  expect(unitHref("odd")).toBe("/course.html#/");
});

test("a model's id reads as its name; a name, and the route after it, stay as they are", () => {
  expect(humanWho("qwen/qwen3.8-27b, through OpenRouter on wafer")).toBe("Qwen 3.8 27B, through OpenRouter on wafer");
  expect(humanWho("Claude Opus, through Claude Code")).toBe("Claude Opus, through Claude Code");
  expect(humanWho("fake-tutor")).toBe("Fake Tutor");
  expect(goesWords("google/gemini-2.5-flash")).toBe("Your question and the idea it is about go to Gemini 2.5 Flash. At most 50 questions a day.");
  expect(goesWords(null)).toContain("the tutor's model");
  for (const w of [goesWords("qwen/qwen3.8-27b"), goesWords("fake-tutor")]) expect(w).not.toMatch(/\/|fake-|_KEY/);
});

test("a question asked again with the same answer shows once, where it was last asked", () => {
  const q = (text: string) => ({ who: "you" as const, text });
  const a = (text: string) => ({ who: "tutor" as const, blocks: [{ kind: "hint" as const, level: 1 as const, text }], hintLevel: 1, gaveAnswer: false });
  const turns = [q("How do I start?"), a("Put x in."), q("How do I start?"), a("Put x in."), q("And then?"), a("Times two.")];
  expect(distinctTurns(turns)).toEqual([q("How do I start?"), a("Put x in."), q("And then?"), a("Times two.")]);
  // A different answer to the same words is a new exchange.
  expect(distinctTurns([q("Why?"), a("One."), q("Why?"), a("Two.")])).toHaveLength(4);
  expect(distinctTurns([])).toEqual([]);
});
