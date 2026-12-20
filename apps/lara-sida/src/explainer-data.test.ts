import { describe, expect, test } from "bun:test";
import { asExplainerList, asKeptExplainer, explainersCount, keptHash, makeBody, makeFailure, makeHref, madeWords, NOTE_TEXT_MAX, parsePajHash } from "./explainer-data.ts";
import { aboutHash, explainAction, parseAbout, statePath, tutorPlaceHref } from "./tutor-data.ts";

const doc = { lara: "explainer", v: 1, title: "Limits", concepts: ["c/limit"], gist: "Where values head.", steps: [{ idea: "Watch $2x$ near 3." }] };

describe("the Explainers page's addresses", () => {
  const cases: [string, unknown][] = [
    ["", { kind: "list" }],
    ["#all", { kind: "list" }],
    ["#scene-2", { kind: "demo", index: 1 }],
    ["#scene-9", { kind: "list" }],
    ["#x/abc-1", { kind: "kept", id: "abc-1", view: "watch" }],
    ["#x/abc-1?view=read", { kind: "kept", id: "abc-1", view: "read" }],
    ["#x/abc-1?view=dance", { kind: "list" }],
    ["#concept=c%2Flimit", { kind: "concept", id: "c/limit" }],
    ["#make?concept=c%2Flimit", { kind: "make", ask: { concept: "c/limit" } }],
    ["#make?problem=p1&q=Why%20six%3F", { kind: "make", ask: { problem: "p1", question: "Why six?" } }],
    ["#make?q=Show%20me%20why", { kind: "make", ask: { question: "Show me why" } }],
    ["#make?concept=a&problem=b", { kind: "list" }],
    ["#make?", { kind: "list" }],
    ["#x/%E0%A4%A", { kind: "list" }],
  ];
  for (const [hash, want] of cases) test(JSON.stringify(hash), () => expect(parsePajHash(hash, 4)).toEqual(want as never));
  test("the hrefs read back as they were made", () => {
    expect(parsePajHash(keptHash("a b", "read"), 4)).toEqual({ kind: "kept", id: "a b", view: "read" });
    const href = makeHref({ unit: "unit/x/1", question: " Why? " });
    expect(href.startsWith("/paj.html#make?")).toBe(true);
    expect(parsePajHash(href.slice("/paj.html".length), 4)).toEqual({ kind: "make", ask: { unit: "unit/x/1", question: "Why?" } });
    expect(JSON.parse(makeBody({ concept: "c" }))).toEqual({ concept: "c" });
  });
});

describe("answers read", () => {
  test("a list: on, the reason, each summary; anything else is not a list", () => {
    expect(asExplainerList({ v: 1, on: true, reason: null, explainers: [{ id: "x", title: "T", gist: "G", madeAt: 1, steps: 2, concepts: [{ id: "c", title: "C" }] }, { id: 3 }] })).toEqual({
      on: true, reason: null, explainers: [{ id: "x", title: "T", gist: "G", madeAt: 1, steps: 2, concepts: [{ id: "c", title: "C" }] }],
    });
    expect(asExplainerList({ on: true })).toBeNull();
  });
  test("one kept explainer is checked again here, so nothing unchecked is drawn", () => {
    const good = { v: 1, explainer: { id: "x", madeAt: 1, model: "m", for: { place: null, question: "Why?" }, doc, concepts: [{ id: "c/limit", title: "Limit" }] } };
    expect(asKeptExplainer(good)).toMatchObject({ id: "x", question: "Why?", doc: { title: "Limits" } });
    expect(asKeptExplainer({ ...good, explainer: { ...good.explainer, doc: { ...doc, script: "alert(1)" } } })).toBeNull();
  });
  test("words: a count only when there are some, failures in plain words, the day made", () => {
    expect(explainersCount(0)).toBeNull();
    expect(explainersCount(2)).toBe("Explainers: 2");
    expect(makeFailure(422, { message: "The explainer did not come out right this time." })).toBe("The explainer did not come out right this time.");
    expect(makeFailure(500, {})).toMatch(/could not be made/);
    expect(makeFailure(null, null)).toMatch(/cannot be reached/);
    expect(madeWords(Date.UTC(2026, 11, 18, 12), Date.UTC(2026, 11, 19))).toBe("18 December");
    expect(madeWords(Date.UTC(2025, 0, 3, 12), Date.UTC(2026, 11, 19))).toBe("3 January 2025");
  });
});

describe("the tutor at a place", () => {
  test("a unit is a place too: its hash, its GET, its link", () => {
    expect(parseAbout("#unit=unit%2Fcalc%2F1")).toEqual({ unit: "unit/calc/1" });
    expect(aboutHash({ unit: "unit/calc/1" })).toBe("#unit=unit%2Fcalc%2F1");
    expect(statePath({ problem: "p/1" })).toBe("/api/tutor?problem=p%2F1");
    expect(statePath(null)).toBe("/api/tutor");
    expect(tutorPlaceHref({ unit: "u" })).toBe("/tutor.html#unit=u");
  });
  test("the quiet second action: Explain this to me at a place, Show me with a question, none with neither", () => {
    expect(explainAction("", { concept: "c" })).toEqual({ label: "Explain this to me", ask: { concept: "c" } });
    expect(explainAction(" why is it 6? ", { problem: "p" })).toEqual({ label: "Show me", ask: { problem: "p", question: "why is it 6?" } });
    expect(explainAction("why", null)).toEqual({ label: "Show me", ask: { question: "why" } });
    expect(explainAction("  ", null)).toBeNull();
  });
});

test("the make address carries a note (page, section, text) and makeBody sends it as the server reads it", () => {
  const note = { page: "p1", section: "r 2", text: "f(x) = x^2 & more" };
  const href = makeHref({ note });
  expect(href.startsWith("/paj.html#make?")).toBe(true);
  expect(parsePajHash(href.slice("/paj.html".length), 3)).toEqual({ kind: "make", ask: { note } });
  expect(JSON.parse(makeBody({ note }))).toEqual({ note });
  // A whole page: no section.
  expect(parsePajHash(makeHref({ note: { page: "p1", text: "All of it" } }).slice(9), 3)).toEqual({ kind: "make", ask: { note: { page: "p1", text: "All of it" } } });
  // A note with no text is no place; a note and a concept together are two places.
  expect(parsePajHash("#make?note=p1&text=", 3)).toEqual({ kind: "list" });
  expect(parsePajHash("#make?note=p1&text=x&concept=c", 3)).toEqual({ kind: "list" });
  // The text is cut at the server's limit.
  const long = (parsePajHash(makeHref({ note: { page: "p1", text: "a".repeat(5000) } }).slice(9), 3) as { ask: { note: { text: string } } }).ask.note.text;
  expect(long.length).toBe(NOTE_TEXT_MAX);
});

test("made on a device with the Mac off: one calm line while they wait, a body the Mac checks, ids two devices never share", async () => {
  const { waitingWords, deviceKeepBody, sendOutcome, deviceExplainerId } = await import("./explainer-data.ts");
  expect([waitingWords(0), waitingWords(1), waitingWords(3)]).toEqual([null, "1 explainer waits for the Mac", "3 explainers wait for the Mac"]);
  const doc = { lara: "explainer", v: 1, title: "T", concepts: [], gist: "G", steps: [] } as never;
  const x = { id: "device-abc-0001", madeAt: 7, model: "m", question: "Why?", doc, concepts: [] };
  expect(JSON.parse(deviceKeepBody(x, { kind: "problem", id: "p/1" }))).toEqual({ id: "device-abc-0001", madeAt: 7, model: "m", question: "Why?", place: { problem: "p/1" }, doc });
  expect(JSON.parse(deviceKeepBody(x, null)).place).toBeNull();
  // Kept (now or before): the device's copy goes. Never taken: it stays here, no longer waiting. Else: sent again later.
  expect([200, 400, 409, 422, 507, 503, null].map(sendOutcome)).toEqual(["kept", "stays", "stays", "stays", "waits", "waits", "waits"]);
  const a = deviceExplainerId("device-", 1_000_000, () => 0.1);
  const b = deviceExplainerId("device-", 1_000_000, () => 0.9);
  expect(a).toMatch(/^device-[0-9a-z]+-[0-9a-z]{4}$/);
  expect(a).not.toBe(b);
});

import { contentKey, foldExplainers, foldKept, twinCandidates } from "./explainer-data.ts";

const aDoc = (title: string, idea = "Values head for 6.") => ({ lara: "explainer", v: 1, title, concepts: [], gist: "Values head for a number.", steps: [{ idea }] });

test("content is the same only when the stored document and question are: key order does not matter, a comma does", () => {
  const a = contentKey({ doc: aDoc("Why a limit"), question: null });
  const reordered = { steps: [{ idea: "Values head for 6." }], gist: "Values head for a number.", concepts: [], title: "Why a limit", v: 1, lara: "explainer" };
  const cases: [string, unknown, string | null, boolean][] = [
    ["the same, keys reordered", reordered, null, true],
    ["one step's words differ", aDoc("Why a limit", "Values head for 6, always."), null, false],
    ["the title differs", aDoc("Why a limit?"), null, false],
    ["the question differs", aDoc("Why a limit"), "Why?", false],
  ];
  for (const [what, d, q, same] of cases) expect([what, contentKey({ doc: d, question: q }) === a]).toEqual([what, same]);
});

test("rows fold only when their content is the same, in the same project; the newest stands for all its copies", () => {
  const r = (id: string, madeAt: number) => ({ id, madeAt });
  const rows = [r("b", 2), r("a", 1), r("c", 3), r("d", 0), r("e", 5)];
  const content: Record<string, string> = { a: "X", b: "X", d: "X", c: "Y" };
  const of = (id: string) => content[id] ?? null;
  // a, b and d are one content: one row, b's place, the newest of them; c differs; e's content is not known.
  expect(foldExplainers(rows, () => "", of).map((f) => [f.row.id, [...f.copies]])).toEqual([["b", ["b", "a", "d"]], ["c", ["c"]], ["e", ["e"]]]);
  // The same content kept in two projects is two rows, each with its own copies.
  const project = (id: string) => (id === "a" ? "maths" : "notes");
  expect(foldExplainers(rows, project, of).map((f) => [f.row.id, [...f.copies]])).toEqual([["b", ["b", "d"]], ["a", ["a"]], ["c", ["c"]], ["e", ["e"]]]);
  expect(foldExplainers([], () => "", of)).toEqual([]);
});

test("only rows that look alike are read; one that cannot be read stays a row of its own", async () => {
  const s = (id: string, title: string, madeAt: number, steps = 1) => ({ id, title, gist: "Values head for a number.", madeAt, steps });
  const rows = [s("b", "Why a limit", 2), s("a", "Why a limit", 1), s("c", "Chain rule", 3), s("d", "Why a limit", 0, 2), s("f", "Why a limit", 0)];
  expect(twinCandidates(rows).sort()).toEqual(["a", "b", "f"]);
  const read: string[] = [];
  const docs: Record<string, unknown> = { a: aDoc("Why a limit"), b: aDoc("Why a limit"), f: aDoc("Why a limit", "Other words.") };
  const folded = await foldKept(rows, () => "", async (id) => {
    read.push(id);
    return docs[id] === undefined ? null : { doc: docs[id] as never, question: null };
  });
  expect(read.sort()).toEqual(["a", "b", "f"]);
  // Alike on the surface, different inside (f): separate rows.
  expect(folded.map((f) => [f.row.id, [...f.copies]])).toEqual([["b", ["b", "a"]], ["c", ["c"]], ["d", ["d"]], ["f", ["f"]]]);
  // A read that throws keeps the row apart.
  const failing = await foldKept(rows, () => "", async () => {
    throw new Error("no answer");
  });
  expect(failing.length).toBe(rows.length);
});
