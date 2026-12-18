import { expect, test } from "bun:test";
import { aboutHash, askBody, askFailure, asTutorReply, asTutorState, followUps, parseAbout, QUESTION_MAX, tutorWho, proseOfMath, tutorPieces } from "./tutor-data.ts";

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
  expect(followUps({ ...hint, blocks: [{ kind: "text", text: "x" }] }, { problem: "p" })).toEqual([]);
  expect(tutorWho(hint.blocks)).toBe("Tutor · a hint, not the answer");
  expect(tutorWho([{ kind: "answer", text: "6" }])).toBe("Tutor · the answer");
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
    on: true, reason: null,
    turns: [
      { who: "you", text: "Why?" }, { who: "tutor", blocks: [{ kind: "text", text: "Because." }], hintLevel: 0, gaveAnswer: false },
      { who: "you", text: "Stuck" }, { who: "tutor", blocks: [{ kind: "hint", level: 1, text: "Look." }], hintLevel: 1, gaveAnswer: false },
    ],
  });
  expect(asTutorState({ v: 1, on: false, reason: "The tutor is not switched on on your Mac yet", turns: [] })).toEqual({ on: false, reason: "The tutor is not switched on on your Mac yet", turns: [] });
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
