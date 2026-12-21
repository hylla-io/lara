import { expect, test } from "bun:test";
import type { ConceptBody, CourseView, MasteryView, NextThing, TrackView } from "lara-delat";
import {
  answerInput, asConcept, asCourse, asGraph, asTrack, bookPlace, courseHref, dayWords, failureWords, fitMap, knowWords, linePath, mapOfConcept, mapOfCourse, mapOfUnit, mapOfUnits,
  hashView, hashWithView, masteryWords, otherStop, parseRoute, parseView, practiseTarget, relatedOf, type Screen, shownView, stopsOf, viewsFor, walkStart, recallNumbers, routeHash, routePath, sendFailure, sentence, splitMath, stateClass, summaryAfterGist, todayLede, trackWords,
  tutorHref, verdictWords, waitingWords, aboutWords, asTopicProblems, funGroupWords, topicCountWords, topicPath, viewKind, viewLabel,
} from "./course-data.ts";

const NOW = Date.UTC(2026, 11, 18, 12);
const DAY = 86_400_000;
const m = (state: MasteryView["state"], strength = 0, due: number | null = null): MasteryView => ({ state, strength, due });

test("a level's address goes there and back, a slash in an id kept as one part", () => {
  for (const r of [{ kind: "track", id: "calculus-1" }, { kind: "track", id: "proof-writing", unit: 3 }, { kind: "concept", id: "c/limit" }, { kind: "problem", id: "p/a b" }, { kind: "game", id: "game/need/c/limit" }] as const) {
    expect(parseRoute(routeHash(r))).toEqual(r);
  }
  expect(routeHash({ kind: "concept", id: "c/limit" })).toBe("#/concept/c%2Flimit");
  expect(courseHref({ kind: "today" })).toBe("/course.html#/");
});

test("anything that is not a level is today; #/map is today as a map", () => {
  for (const h of ["", "#", "#/", "#main", "#/nope/x", "#/concept/", "#/concept/%E0%A4%A", "#/track/a/b", "#/concept/a/1", "#/track/a/01"]) expect(parseRoute(h)).toEqual({ kind: "today" });
  expect(routePath({ kind: "track", id: "t", unit: 2 })).toBe("/api/course/track/t");
  expect(parseRoute("#/map")).toEqual({ kind: "today", map: true });
});

test("each level reads one path; ids are encoded for the server", () => {
  expect(routePath({ kind: "today" })).toBe("/api/course");
  expect(routePath({ kind: "concept", id: "c/limit" })).toBe("/api/course/concept/c%2Flimit");
  expect(tutorHref({ concept: "c/limit" })).toBe("/tutor.html#concept=c%2Flimit");
  expect(tutorHref({ problem: "p/1" })).toBe("/tutor.html#problem=p%2F1");
  expect(tutorHref()).toBe("/tutor.html");
});

test("the remembered view is one of the four, Learn by default; the old names still open theirs", () => {
  for (const v of ["learn", "atlas", "walk", "wild"] as const) expect(parseView(v)).toBe(v);
  expect(parseView("map")).toBe("atlas");
  expect(parseView("read")).toBe("learn");
  for (const v of [null, undefined, "", "list", "MAP", "machine"]) expect(parseView(v)).toBe("learn");
});

test("the address names the view, so a link opens the same one; the level is read without it", () => {
  const r = { kind: "concept", id: "c/limit" } as const;
  expect(hashWithView(r, "walk")).toBe("#/concept/c%2Flimit?view=walk");
  expect(parseRoute(hashWithView(r, "walk"))).toEqual(r);
  expect(hashView(hashWithView(r, "walk"))).toBe("walk");
  expect(hashWithView({ kind: "track", id: "t", unit: 2 }, "wild")).toBe("#/track/t/2?view=wild");
  expect(parseRoute("#/track/t/2?view=wild")).toEqual({ kind: "track", id: "t", unit: 2 });
  // The old map address becomes today in Map, never "#/map?view=…", which would force Map again.
  expect(hashWithView({ kind: "today", map: true }, "learn")).toBe("#/?view=learn");
  for (const h of ["#/concept/x", "#/concept/x?view=", "#/concept/x?view=machine", "#/?v=walk"]) expect(hashView(h)).toBeNull();
  expect(hashView("#/?x=1&view=map")).toBe("atlas");
});

const course = (over: Partial<CourseView> = {}): CourseView => ({
  v: 1, ready: true, reason: null, books: [], tracks: [], waiting: 0, games: [], today: { next: null, reviews: [] }, ...over,
});
const next = (kind: NextThing["kind"], id = "c/limit"): NextThing => ({ kind, id, title: "Limit", track: "calculus-1", unit: "u1", why: "Next in Calculus 1" });

test("answers that do not have the contract's shape are refused, not drawn", () => {
  expect(asCourse(course())).not.toBeNull();
  for (const bad of [null, 1, "x", [], { v: 2, ready: true, reason: null }, { v: 1, ready: "yes", reason: null }, { ...course(), tracks: null }, { ...course(), today: { next: 3, reviews: [] } }]) {
    expect(asCourse(bad)).toBeNull();
  }
  expect(asTrack({ v: 1, ready: false, reason: "r", track: null })).not.toBeNull();
  expect(asTrack({ v: 1, ready: true, reason: null, track: { units: "x" } })).toBeNull();
  expect(asConcept({ v: 1, ready: true, reason: null, concept: { gist: 1, deep: [] } })).toBeNull();
  expect(asGraph({ v: 1, ready: true, reason: null, nodes: [], edges: [] })).not.toBeNull();
});

test("today's one sentence counts what waits, without repeating the next thing", () => {
  expect(todayLede(course())).toBe("Nothing is waiting. Pick a track to go on.");
  expect(todayLede(course({ today: { next: null, reviews: [{ id: "a", title: "A", due: 0 }] } }))).toBe("Start with one review.");
  // the card under it already says it
  expect(todayLede(course({ today: { next: next("concept"), reviews: [] } }))).toBeNull();
  expect(todayLede(course({ today: { next: next("review", "a"), reviews: [{ id: "a", title: "A", due: 0 }] } }))).toBeNull();
  expect(todayLede(course({ today: { next: next("problem"), reviews: [{ id: "a", title: "A", due: 0 }, { id: "b", title: "B", due: 0 }] } }))).toBe("One problem next, then 2 reviews.");
  // the next thing is the first review: it is not counted twice
  expect(todayLede(course({ today: { next: next("review", "a"), reviews: [{ id: "a", title: "A", due: 0 }, { id: "b", title: "B", due: 0 }] } }))).toBe("One review first, then one review.");
});

test("mastery in words and as a dot", () => {
  expect(masteryWords(m("new"), NOW)).toBe("");
  expect(masteryWords(m("learning", 0.4, NOW - 1), NOW)).toBe("learning · review due");
  expect(masteryWords(m("mastered", 0.9, NOW + DAY / 2), NOW)).toBe("learned · review tomorrow");
  expect(masteryWords(m("mastered", 0.9, Date.UTC(2026, 11, 23, 12)), NOW)).toBe("learned · review 23 Dec");
  expect(stateClass(m("mastered", 0.9, NOW + DAY), NOW)).toBe("learned");
  expect(stateClass(m("mastered", 0.9, NOW - 1), NOW)).toBe("due");
  expect(stateClass(m("new"), NOW)).toBe("");
});

test("how well a concept is known is said in a learner's words; the numbers are kept apart", () => {
  // NOW is a Friday.
  expect(knowWords(m("new"), NOW)).toBe("Not reviewed yet");
  expect(knowWords(m("mastered", 1, NOW + 2 * DAY), NOW)).toBe("You know this well. Review due Sunday");
  expect(knowWords(m("learning", 0.5, NOW + DAY), NOW)).toBe("Still learning. Review due tomorrow");
  expect(knowWords(m("learning", 0.5, NOW - 1), NOW)).toBe("Review due now");
  for (const x of [m("mastered", 1, NOW + 2 * DAY), m("learning", 0.625, NOW + 9 * DAY)]) expect(knowWords(x, NOW)).not.toMatch(/\d\.\d/);
  expect(dayWords(NOW + 9 * DAY, NOW)).toBe("27 Dec");
  expect(recallNumbers(m("learning", 0.625, NOW))).toBe("Recall strength 0.63; 0.80 or more counts as known.");
});

test("real book places read calmly; the tracks still waiting get one quiet line", () => {
  expect(bookPlace("CHAPTER 2. Logic / 2.1 Statements")).toBe("Chapter 2. Logic · 2.1 Statements");
  expect(bookPlace(null)).toBe("");
  expect(waitingWords(0)).toBeNull();
  expect(waitingWords(1)).toBe("One more track comes when its book is read.");
  expect(waitingWords(11)).toBe("11 more tracks come when their books are read.");
});

test("LaTeX in course text is split out to be drawn; money and plain text are left alone", () => {
  expect(splitMath("Show $\\forall x \\in A$, then \\(x^2\\).")).toEqual([
    { math: false, text: "Show " }, { math: true, text: "\\forall x \\in A" }, { math: false, text: ", then " }, { math: true, text: "x^2" }, { math: false, text: "." },
  ]);
  expect(splitMath("$$\\sum_{i=1}^n i$$")).toEqual([{ math: true, text: "\\sum_{i=1}^n i", display: true }]);
  expect(splitMath("It costs $5 and $6.")).toEqual([{ math: false, text: "It costs $5 and $6." }]);
  // A pair holding a LaTeX command or an operator is maths, never money.
  expect(splitMath("Then $2 \\cdot 3$ is six.")).toEqual([{ math: false, text: "Then " }, { math: true, text: "2 \\cdot 3" }, { math: false, text: " is six." }]);
  expect(splitMath("So $ x^2 $ grows.")).toEqual([{ math: false, text: "So " }, { math: true, text: "x^2" }, { math: false, text: " grows." }]);
  expect(splitMath("Symbolize x ∈ A − B.")).toEqual([{ math: false, text: "Symbolize x ∈ A − B." }]);
});

test("Short adds to the gist and never repeats it; a reason reads as a sentence", () => {
  expect(summaryAfterGist("The value approached.", "The value approached. It is first.")).toBe("It is first.");
  expect(summaryAfterGist("The value approached.", "The value approached.")).toBe("");
  expect(summaryAfterGist("A.", "Other words.")).toBe("Other words.");
  expect(sentence("The course is still being built from your books")).toBe("The course is still being built from your books.");
  expect(sentence("Done.")).toBe("Done.");
});

test("a track's line is in numbers; a fun track counts problems", () => {
  expect(trackWords({ group: "relearn", concepts: 5, mastered: 2, progress: 0.4 })).toBe("2 of 5 learned");
  expect(trackWords({ group: "fun", concepts: 0, mastered: 0, progress: 0.333 })).toBe("33% of the problems done");
});

test("a verdict in plain words", () => {
  expect(verdictWords({ verdict: "right", mastery: {}, next: null })).toBe("Right.");
  expect(verdictWords({ verdict: "wrong", why: "Look at the sign.", mastery: {}, next: null })).toBe("Not yet. Look at the sign.");
  expect(verdictWords({ verdict: "cannot-check", mastery: {}, next: null })).toBe("This answer cannot be checked here.");
  expect(failureWords(null, "track")).toContain("cannot be reached");
  expect(failureWords(404, "concept")).toBe("There is no such concept in your course.");
  // A learner never reads "server" or a status number.
  for (const s of [null, 409, 500, 503]) {
    expect(failureWords(s, "track")).not.toMatch(/server|\d{3}/);
    expect(sendFailure(s)).not.toMatch(/server|\d{3}/);
  }
});

const concept = (over: Partial<ConceptBody> = {}): ConceptBody => ({
  id: "c/limit", title: "Limit", kind: "definition", gist: "The value approached.", summary: "", deep: [], books: [], needs: [{ id: "c/function", title: "Function" }],
  opens: [{ id: "c/derivative", title: "Derivative" }], problems: [{ id: "p1", title: "P1", done: true }, { id: "p2", title: "P2", done: false }], mastery: m("learning", 0.5, NOW + DAY), track: null, ...over,
});

test("practise goes to the first problem not done; the answer kinds the page can send", () => {
  expect(practiseTarget(concept())?.id).toBe("p2");
  expect(practiseTarget(concept({ problems: [{ id: "p1", title: "P1", done: true }] }))).toBeNull();
  const p = (kind: string, options?: { id: string; blocks: [] }[]) => ({ id: "p", title: "", statement: [], concepts: [], difficulty: 1, answer: { kind, ...(options ? { options } : {}) }, hintCount: 0, book: null, done: false, tries: 0 });
  expect(answerInput(p("number"))).toBe("number");
  expect(answerInput(p("choice", [{ id: "a", blocks: [] }]))).toBe("choice");
  expect(answerInput(p("choice", []))).toBe("none");
  expect(answerInput(p("proof"))).toBe("none");
  // karta names an expression answer "expr": its box is the expression box.
  expect(answerInput(p("expr"))).toBe("expression");
  expect(answerInput(p("expression"))).toBe("none");
});

type TrackBody = NonNullable<TrackView["track"]>;

/** A track shaped as the real one: 16 units of about five ideas, with long real titles. */
function realTrack(): TrackBody {
  const titles = ["Translation of English into symbolic logic", "Truth table for a compound statement", "Parentheses and the scope of ∼", "Negating quantified statements", "Statement"];
  return {
    id: "proof-writing", group: "new", name: "Proof writing", progress: 0,
    totals: { concepts: 80, mastered: 2, problems: 16, done: 0 }, next: { kind: "concept", id: "c0-2", title: titles[2]! },
    units: Array.from({ length: 16 }, (_, u) => ({
      id: "unit/proof-writing/" + (u + 1), title: "Unit title " + (u + 1),
      concepts: titles.map((t, i) => ({ id: "c" + u + "-" + i, title: t, gist: "g", mastery: u === 0 && i < 2 ? m("mastered", 1, NOW + DAY) : m("new") })),
      count: 1, done: 0, problems: [{ id: "p" + u, title: "Exercise 1", done: false }], readings: [],
    })),
  };
}

test("the whole course starts high: with one track, its units as nodes; never every concept", () => {
  const t = realTrack();
  const one = course({ tracks: [{ id: t.id, group: "new", name: t.name, units: 16, concepts: 80, mastered: 2, progress: 2 / 80 }], waiting: 11 });
  const map = mapOfCourse(one, t, NOW);
  expect(map.nodes.length).toBe(16);
  expect(map.nodes[0]).toMatchObject({ title: "Unit title 1", gist: "5 ideas · 1 problem", route: { kind: "track", id: "proof-writing", unit: 0 } });
  expect(map.focus).toBe("unit/proof-writing/1");
  expect(map.edges.length).toBe(15);
  // Two tracks or more: the tracks, banded by group.
  const two = mapOfCourse(course({ tracks: [{ id: "a", group: "relearn", name: "A", units: 1, concepts: 1, mastered: 0, progress: 0 }, { id: "b", group: "fun", name: "B", units: 1, concepts: 0, mastered: 0, progress: 0 }] }), null, NOW);
  expect(two.bands.map((b) => [b.label, b.ids])).toEqual([["Relearn", ["a"]], ["For fun", ["b"]]]);
});

test("a unit's map is its ideas in order, between the units before and after", () => {
  const u = mapOfUnit(realTrack(), 3, NOW);
  expect(u.bands.map((b) => b.label)).toEqual(["Before", "Unit 4 of 16: Unit title 4", "After"]);
  expect(u.nodes.length).toBe(7);
  expect(u.nodes[0]!.route).toEqual({ kind: "track", id: "proof-writing", unit: 2 });
  expect(u.edges[0]).toEqual(["unit/proof-writing/3", "c3-0"]);
  expect(u.focus).toBe("c3-0");
  expect(mapOfUnit(realTrack(), 0, NOW).bands.map((b) => b.label)).toEqual(["Unit 1 of 16: Unit title 1", "After"]);
  expect(mapOfUnit(realTrack(), 0, NOW).focus).toBe("c0-2");
  expect(mapOfUnits(realTrack(), NOW).nodes[0]!.state).toBe("now");
});

test("a concept's map: what it needs above, it, what it opens below; its own node opens it to read", () => {
  const c = mapOfConcept(concept(), NOW);
  expect(c.bands.map((b) => [b.label, b.ids])).toEqual([["Needs first", ["c/function"]], ["This idea", ["c/limit"]], ["Opens next", ["c/derivative"]]]);
  expect(c.nodes.find((n) => n.id === "c/limit")).toMatchObject({ gist: "The value approached.", route: null });
  expect(c.focus).toBe("c/limit");
  expect(mapOfConcept(concept({ needs: [], opens: [] }), NOW).bands.map((b) => b.label)).toEqual(["This idea"]);
});

test("a map always fits its width: a phone wraps a band onto more rows, never past the edge", () => {
  const map = mapOfUnits(realTrack(), NOW);
  for (const width of [342, 390, 700, 1100]) {
    const fit = fitMap(map, width);
    expect(fit.nodes.length).toBe(16);
    for (const p of fit.nodes) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + fit.nodeW).toBeLessThanOrEqual(width);
    }
    expect(fit.nodeW).toBeGreaterThanOrEqual(136);
  }
  expect(fitMap(map, 342).nodes.filter((p) => p.y === fitMap(map, 342).nodes[0]!.y).length).toBe(2);
  // One node a band is centred.
  const c = fitMap(mapOfConcept(concept(), NOW), 400);
  expect(c.nodes[1]!.x + c.nodeW / 2).toBeCloseTo(200, 0);
  expect(c.labels.map((l) => l.text)).toEqual(["Needs first", "This idea", "Opens next"]);
});

test("lines go side to side in a row and bottom to top across rows", () => {
  expect(linePath({ id: "a", x: 0, y: 0 }, { id: "b", x: 120, y: 0 }, 100, 40)).toBe("M100 20 L120 20");
  expect(linePath({ id: "a", x: 0, y: 0 }, { id: "b", x: 0, y: 60 }, 100, 40)).toBe("M50 40 C50 50 50 50 50 60");
});

// ---- which views a level offers -------------------------------------------------------------------

test("a walk is every idea of a track in order; it starts at the unit asked for, else the first not known", () => {
  const t = realTrack();
  const stops = stopsOf(t, NOW);
  expect(stops.length).toBe(80);
  expect(stops[7]).toMatchObject({ id: "c1-2", unit: 1, inUnit: 2, unitSize: 5 });
  expect(stops[0]!.state).toBe("learned");
  expect(walkStart(stops, t, null)).toBe(2);
  expect(walkStart(stops, t, 3)).toBe(15);
  expect(walkStart(stops, t, 99)).toBe(2);
  expect(walkStart([], t, null)).toBe(-1);
});

test("a stop keeps its concept's numbered mark, so Surprise can leave a numbered idea out", () => {
  const t = realTrack();
  const first = t.units[0]!.concepts[0]!;
  const marked = { ...t, units: [{ ...t.units[0]!, concepts: [{ ...first, numbered: true }, ...t.units[0]!.concepts.slice(1)] }, ...t.units.slice(1)] };
  const stops = stopsOf(marked, NOW);
  expect(stops[0]!.numbered).toBe(true);
  expect(stops[1]!.numbered).toBeUndefined();
  expect(stops.filter((s) => !s.numbered).length).toBe(79);
});

test("a surprise is never the idea in hand; related ideas are each listed once, never the idea itself", () => {
  for (const rand of [0, 0.2, 0.5, 0.999, 1]) {
    const i = otherStop(5, 2, rand);
    expect(i).not.toBe(2);
    expect(i >= 0 && i < 5).toBe(true);
  }
  expect([0, 0.3, 0.6, 0.99].map((r) => otherStop(4, 0, r))).toEqual([1, 1, 2, 3]);
  expect(otherStop(1, 0, 0.5)).toBe(-1);
  const c = concept({ needs: [{ id: "a", title: "A" }, { id: "c/limit", title: "Limit" }], opens: [{ id: "a", title: "A" }, { id: "b", title: "B" }] });
  expect(relatedOf(c).map((n) => n.id)).toEqual(["a", "b"]);
});

test("a level offers only the views that show something new", () => {
  const t = realTrack();
  const track: Screen = { kind: "track", track: t, unit: null };
  expect(viewsFor(track, NOW)).toEqual(["learn", "atlas", "walk", "wild"]);
  // A track of problems only (the puzzles): no ideas to map, walk or draw from, so Learn alone.
  const puzzles: Screen = { kind: "track", track: { id: "pz", group: "fun", name: "Puzzles", progress: 0, totals: { concepts: 0, mastered: 0, problems: 1, done: 0 }, next: null, units: [{ id: "u", title: "Wells", concepts: [], count: 1, done: 0, problems: [{ id: "p", title: "P", done: false }], readings: [] }] }, unit: null };
  expect(viewsFor(puzzles, NOW)).toEqual(["learn"]);
  // Two ideas: a walk has a Back and a Next, but a surprise would only swap the two.
  const two: TrackBody = { ...t, units: [{ ...t.units[0]!, concepts: t.units[0]!.concepts.slice(0, 2) }] };
  expect(viewsFor({ kind: "track", track: two, unit: null }, NOW)).toEqual(["learn", "walk"]);
  // A concept with its track: all four; with no neighbours and one book, no map; with no track, no walk.
  const inTrack = concept({ id: "c3-1" });
  expect(viewsFor({ kind: "concept", concept: inTrack, trackName: "Proof writing", track: t }, NOW)).toEqual(["learn", "atlas", "walk", "wild"]);
  const lone = concept({ needs: [], opens: [], books: [{ book: "a", section: null, title: "A" }] });
  expect(viewsFor({ kind: "concept", concept: lone, trackName: null, track: null }, NOW)).toEqual(["learn"]);
  // Joined across two books, the map is worth it for where it sits, even with no neighbours.
  const twoBooks = concept({ needs: [], opens: [], books: [{ book: "a", section: null, title: "A" }, { book: "b", section: "2.1", title: "B" }] });
  expect(viewsFor({ kind: "concept", concept: twoBooks, trackName: null, track: null }, NOW)).toEqual(["learn", "atlas"]);
  // A concept its track does not hold (a stale read): no walk from nowhere.
  expect(viewsFor({ kind: "concept", concept: concept({ id: "elsewhere" }), trackName: null, track: t }, NOW)).toEqual(["learn", "atlas"]);
  // Today: Learn and Map; a course still being built has nothing to map.
  const today: Screen = { kind: "today", course: course({ tracks: [{ id: "a", group: "new", name: "A", units: 1, concepts: 1, mastered: 0, progress: 0 }, { id: "b", group: "new", name: "B", units: 1, concepts: 1, mastered: 0, progress: 0 }] }), only: null };
  expect(viewsFor(today, NOW)).toEqual(["learn", "atlas"]);
  expect(viewsFor({ kind: "today", course: course({ ready: false }), only: null }, NOW)).toEqual(["learn"]);
});

test("a view the level does not offer falls back to Learn; the choice itself is kept", () => {
  expect(shownView("wild", ["learn", "atlas"])).toBe("learn");
  expect(shownView("atlas", ["learn", "atlas"])).toBe("atlas");
});

test("a fun track with topics offers its grouping and By topic, remembered as its own kind; Learn is named after the grouping", () => {
  const ref = (id: string, set?: "olympiad" | "puzzle") => ({ id, title: id, done: false, ...(set ? { set } : {}) });
  const olympiad: TrackBody = {
    id: "olympiad", group: "fun", name: "Olympiad problems", progress: 0, totals: { concepts: 0, mastered: 0, problems: 1, done: 0 }, next: null,
    units: [{ id: "u", title: "IMO 1976", concepts: [], count: 1, done: 0, problems: [ref("p1", "olympiad")], readings: [], group: "IMO" }],
    topics: [{ concept: { id: "t/parity", title: "Parity argument" }, topic: true, count: 1, done: 0 }], topicless: { count: 0, done: 0 },
  };
  const s: Screen = { kind: "track", track: olympiad, unit: null };
  expect(viewsFor(s, NOW)).toEqual(["learn", "topics"]);
  expect(viewLabel("learn", s)).toBe("By contest");
  expect(viewLabel("topics", s)).toBe("By topic");
  expect(viewKind(s)).toBe("fun-track");
  const puzzles: TrackBody = { ...olympiad, id: "puzzles", units: [{ ...olympiad.units[0]!, problems: [ref("z1", "puzzle")] }] };
  expect(funGroupWords(puzzles)).toBe("By book");
  // No topics: no By topic; a teaching track keeps Learn and its own kind.
  expect(viewsFor({ kind: "track", track: { ...olympiad, topics: [] }, unit: null }, NOW)).toEqual(["learn"]);
  const teaching: Screen = { kind: "track", track: realTrack(), unit: null };
  expect(viewLabel("learn", teaching)).toBe("Learn");
  expect(viewKind(teaching)).toBe("track");
  expect(viewsFor(teaching, NOW)).not.toContain("topics");
  // A link that names By topic opens it; an old view name still reads.
  expect(hashView("#/track/olympiad?view=topics")).toBe("topics");
  expect(parseView("topics")).toBe("topics");
});

test("a topic group's words: its count, then how many are done; its quiet link reads as a sentence; its address", () => {
  expect(topicCountWords(12, 0)).toBe("12 problems");
  expect(topicCountWords(1, 0)).toBe("1 problem");
  expect(topicCountWords(12, 3)).toBe("3 of 12 done");
  expect(topicCountWords(12, 12)).toBe("all 12 done");
  expect(aboutWords("Pigeonhole principle")).toBe("About pigeonhole principle");
  expect(aboutWords("Fermat's little theorem")).toBe("About Fermat's little theorem");
  expect(aboutWords("Chinese remainder theorem")).toBe("About Chinese remainder theorem");
  expect(aboutWords("AM-GM inequality")).toBe("About AM-GM inequality");
  expect(topicPath("olympiad", "lara-topics/parity-argument")).toBe("/api/course/topic/olympiad/lara-topics%2Fparity-argument");
  expect(topicPath("olympiad", null)).toBe("/api/course/topic/olympiad");
  expect(asTopicProblems({ v: 1, ready: true, reason: null, problems: [] })).not.toBeNull();
  expect(asTopicProblems({ v: 1, ready: true, reason: null })).toBeNull();
});

test("a fun track on the course map opens in its own view, never in a Map it does not have", () => {
  const c = course({ tracks: [
    { id: "a", group: "new", name: "A", units: 1, concepts: 1, mastered: 0, progress: 0 },
    { id: "olympiad", group: "fun", name: "Olympiad problems", units: 300, concepts: 0, mastered: 0, progress: 0 },
  ] });
  const nodes = mapOfCourse(c, null, NOW).nodes;
  expect(nodes.find((n) => n.id === "olympiad")?.ownView).toBe(true);
  expect(nodes.find((n) => n.id === "a")?.ownView).toBeUndefined();
});

import { problemGroups } from "./course-data.ts";
test("a long problem list is grouped under its set's name said once, paged, and filtered", () => {
  const ps = Array.from({ length: 120 }, (_, i) => ({ id: "p" + i, title: "Big Olympiad " + (1950 + Math.floor(i / 30)) + " · Problem " + ((i % 30) + 1) }));
  const first = problemGroups(ps, "", 50);
  expect(first.matched).toBe(120);
  expect(first.groups.map((g) => g.label)).toEqual(["Big Olympiad 1950", "Big Olympiad 1951"]);
  expect(first.groups.flatMap((g) => g.rows).length).toBe(50);
  expect(first.groups[0]!.rows[0]!.title).toBe("Problem 1");
  const found = problemGroups(ps, "1952", 50);
  expect(found.matched).toBe(30);
  expect(found.groups.map((g) => g.label)).toEqual(["Big Olympiad 1952"]);
  // A title said once keeps its whole name: no group of one.
  const lone = problemGroups([{ id: "x", title: "Pocket Puzzles · Problem 1: The two clocks" }, { id: "y", title: "Limits" }], "", 50);
  expect(lone.groups.flatMap((g) => g.rows.map((r) => r.title))).toEqual(["Pocket Puzzles · Problem 1: The two clocks", "Limits"]);
  expect(problemGroups(ps, "no such", 50).matched).toBe(0);
});
