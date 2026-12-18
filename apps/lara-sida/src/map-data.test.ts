import { expect, test } from "bun:test";
import {
  blocksText, conceptHref, conceptPath, difficultyLabel, EMPTY_GRAPH_NOTE, mapFailure, masteryBody, masteryMessage, needsText, newPageBody,
  parseConcept, parseGraphReply, parseKartaBlock, parseMastery, parseNext, problemTitle, spanText,
} from "./map-data.ts";

test("the graph reply keeps concepts once and prerequisite edges only", () => {
  const g = parseGraphReply({
    graph: {
      format: "karta",
      concepts: [{ id: "a", title: "Sets", one_line: "Collections." }, { id: "b", one_line: 3 }, { id: "a", title: "again" }, { title: "no id" }],
      edges: [{ from: "a", to: "b", kind: "prereq" }, { from: "b", to: "a", kind: "uses" }, { from: 1, to: "b", kind: "prereq" }],
    },
    mastered: ["a", 7],
  });
  expect(g.concepts).toEqual([{ id: "a", title: "Sets", one_line: "Collections." }, { id: "b", title: "b", one_line: "" }]);
  expect(g.prereqs).toEqual([["a", "b"]]);
  expect([...g.mastered]).toEqual(["a"]);
  expect(parseGraphReply(null)).toEqual({ concepts: [], prereqs: [], mastered: new Set() });
});

test("the frontier and the paths", () => {
  expect(parseNext({ frontier: [{ id: "x", title: "X", one_line: "x." }, { title: "no id" }] })).toEqual([{ id: "x", title: "X", one_line: "x." }]);
  expect(parseNext("junk")).toEqual([]);
  expect(conceptPath("a b/c")).toBe("/api/concept/a%20b%2Fc");
  expect(conceptHref("a&b")).toBe("/map.html?concept=a%26b");
});

test("an empty map says how a graph gets there; failures are plain notes", () => {
  expect(EMPTY_GRAPH_NOTE).toContain("lara-bok");
  expect(EMPTY_GRAPH_NOTE).toContain("PUT /api/graph");
  expect(mapFailure(404, "map")).toBe("This server does not keep a concept map yet.");
  expect(mapFailure(503, "map")).toBe("This server does not keep a concept map yet.");
  expect(mapFailure(404, "concept")).toBe("This concept is not in the map.");
  expect(mapFailure(503, "grade")).toContain("mastered");
  expect(mapFailure(null, "map")).toContain("cannot be reached");
  expect(mapFailure(500, "map")).toContain("500");
});

test("the server's message is shown; a 404 to a grade means the concept left the map", () => {
  expect(mapFailure(404, "grade", { error: "not-found", message: "no concept has this id" })).toBe("This concept is no longer in the map, so the grade was not saved.");
  expect(mapFailure(507, "grade", { error: "full", message: "the mastery file is full" })).toBe("The record of what you have mastered is full, so this was not saved: the mastery file is full.");
  expect(mapFailure(422, "concept", { error: "bad-graph", message: "this concept cannot be explained" })).toBe("This concept cannot be shown, because the map has a fault: this concept cannot be explained.");
  expect(mapFailure(500, "map", { error: "store", message: "bad file" })).toBe("The server could not read what it keeps (it answered 500): bad file.");
  expect(mapFailure(422, "plan", { error: "bad-plan", message: "no plan can be made from this" })).toBe("No plan can be made from this: no plan can be made from this.");
  expect(mapFailure(404, "plan")).toBe("This server cannot make a study plan yet.");
  expect(mapFailure(418, "map", "text")).toBe("That did not work (the server answered 418).");
});

test("the list says what each concept needs first", () => {
  const title = (id: string): string => id.toUpperCase();
  expect(needsText("c", [["a", "c"], ["b", "c"], ["a", "c"], ["c", "d"]], title)).toBe("Needs A and B.");
  expect(needsText("d", [["a", "d"], ["b", "d"], ["c", "d"]], title)).toBe("Needs A, B and C.");
  expect(needsText("a", [["a", "c"]], title)).toBe("Needs nothing first.");
});

test("karta blocks: every kind is read, unknown ones are dropped", () => {
  const cases: Array<[unknown, unknown]> = [
    [{ kind: "text", text: "t" }, { kind: "text", text: "t" }],
    [{ kind: "list", items: ["a", 1] }, { kind: "list", items: ["a"] }],
    [{ kind: "table", header: ["h"], rows: [["1"], "x"] }, { kind: "table", header: ["h"], rows: [["1"], []] }],
    [{ kind: "steps", steps: ["s"] }, { kind: "steps", steps: ["s"] }],
    [{ kind: "math", latex: "x^2", display: true }, { kind: "math", latex: "x^2", display: true }],
    [{ kind: "quote", text: "q", by: "B", span: { source: "s", pages: { from: 1, to: 2 } } }, { kind: "quote", text: "q", by: "B", span: { source: "s", pages: { from: 1, to: 2 } } }],
    [{ kind: "scene", scene: "sc", caption: "c" }, { kind: "scene", scene: "sc", caption: "c" }],
    [{ kind: "poem", text: "no" }, undefined],
    [{ kind: "math" }, undefined],
  ];
  for (const [input, want] of cases) expect({ input, got: parseKartaBlock(input) as unknown }).toEqual({ input, got: want });
});

// karta's explain result, as the server sends it.
const explained = {
  explain: {
    ok: true,
    value: {
      concept: { id: "deriv", title: "Derivative", aliases: ["slope"], kind: "definition", evidence: "source", depths: { one_line: "Rate of change.", short: "The limit of difference quotients.", deep: [{ kind: "math", latex: "f'(x)" }, { kind: "bad" }] } },
      prerequisites: [{ id: "lim", title: "Limit", one_line: "Approach.", mastered: true }],
      ready: true,
      unlocks: [{ id: "chain", title: "Chain rule", one_line: "Compose.", readyAfter: true }],
      problems: [
        { difficulty: 3, problems: [{ id: "p3", statement: [{ kind: "text", text: "Hard one." }], answer: { kind: "expr", value: "SECRET" }, solution: [{ kind: "text", text: "SECRET" }], hints: [] }] },
        { difficulty: 1, problems: [{ id: "p1", statement: [{ kind: "text", text: "Differentiate" }, { kind: "math", latex: "x^2" }] }] },
      ],
      sources: [{ source: { id: "b1", title: "Calculus" }, sourceId: "b1", spans: [{ source: "b1", chapter: "2", pages: { from: 10, to: 12 } }] }, { sourceId: "gone", spans: [] }],
      otherBooks: [],
    },
  },
};

test("a concept: depths, links, problems by difficulty, sources; answers and solutions are not kept", () => {
  const c = parseConcept(explained)!;
  expect([c.id, c.title, c.oneLine, c.short]).toEqual(["deriv", "Derivative", "Rate of change.", "The limit of difference quotients."]);
  expect(c.deep).toEqual([{ kind: "math", latex: "f'(x)" }]);
  expect(c.prerequisites).toEqual([{ id: "lim", title: "Limit", one_line: "Approach.", mastered: true }]);
  expect(c.unlocks[0]?.readyAfter).toBe(true);
  expect(c.problems.map((g) => g.difficulty)).toEqual([1, 3]);
  expect(JSON.stringify(c)).not.toContain("SECRET");
  expect(c.sources).toEqual([{ title: "Calculus", spans: [{ source: "b1", chapter: "2", pages: { from: 10, to: 12 } }] }, { title: "gone", spans: [] }]);
  expect(parseConcept({ explain: explained.explain.value })?.id).toBe("deriv");
  expect(parseConcept({ explain: { ok: false, faults: [] } })).toBeUndefined();
  expect(parseConcept({ error: "not-found" })).toBeUndefined();
});

test("spans, difficulty and a problem's page title in words", () => {
  expect(spanText({ source: "b", chapter: "2", section: "2.1", pages: { from: 10, to: 12 } })).toBe("chapter 2, section 2.1, pages 10–12");
  expect(spanText({ source: "b", pages: { from: 4, to: 4 } })).toBe("page 4");
  expect(spanText({ source: "b" })).toBe("the whole source");
  expect(difficultyLabel(1)).toBe("Difficulty 1 of 5, easy");
  expect(difficultyLabel(3)).toBe("Difficulty 3 of 5");
  const p1 = parseConcept(explained)!.problems[0]!.problems[0]!;
  expect(problemTitle(p1)).toBe("Differentiate x^2");
  expect(problemTitle({ id: "p9", statement: [] })).toBe("Problem p9");
  const long = problemTitle({ id: "p", statement: [{ kind: "text", text: "w ".repeat(300) }] });
  expect(long.length).toBe(200);
  expect(blocksText([{ kind: "list", items: ["a", "b"] }, { kind: "scene", scene: "s" }])).toBe("a; b");
  expect(JSON.parse(newPageBody("T"))).toEqual({ title: "T" });
});

test("a self-grade: the request, the reply and what the person hears", () => {
  expect(JSON.parse(masteryBody("deriv", "good"))).toEqual({ concept: "deriv", grade: "good" });
  const now = Date.UTC(2026, 11, 18);
  const reply = parseMastery({ mastered: ["deriv"], due: [{ id: "deriv", at: now + 3 * 86_400_000 }, { id: "x", at: "soon" }, { at: 1 }] })!;
  expect(reply.due).toEqual([{ id: "deriv", at: now + 3 * 86_400_000 }]);
  expect(masteryMessage({ concept: "deriv", grade: "good", reply, now })).toBe("Saved: good. You have mastered this. It comes back for review in 3 days.");
  const iso = parseMastery({ mastered: [], due: [{ id: "deriv", at: "2026-12-19T00:00:00.000Z" }] })!;
  expect(masteryMessage({ concept: "deriv", grade: "again", reply: iso, now })).toBe("Saved: again. It comes back for review tomorrow.");
  expect(masteryMessage({ concept: "deriv", grade: "hard", reply: { mastered: [], due: [] }, now })).toBe("Saved: hard.");
  expect(parseMastery(null)).toBeUndefined();
});
