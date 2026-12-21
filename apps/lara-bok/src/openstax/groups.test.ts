import { describe, expect, test } from "bun:test";
import { item } from "./book-problems.test-support.ts";
import { continuesOf, endGroups, ownSentence } from "./groups.ts";

// Invented exercises in the items file's shape: none of this text is any book's.
const ex = (number: string, statement: string, instruction?: string, o: Record<string, string> = {}) =>
  item({ module: "g1", kind: "exercise", part: "section-exercises", number, statement, ...(instruction !== undefined ? { instruction } : {}), ...o });
const GRAPH = "For the following exercises, graph each curve.";
const COST = "The following problems consider the price of a widget over ten years.";
const LET = "Let $W_{n}$ denote the invented widget count after n days.";

describe("endGroups: a group's instruction ends where an exercise brings its own setup", () => {
  test("members that are formulas keep the instruction; a sentence of its own after them ends it, and the rest stay out", () => {
    const items = [ex("1", "$y=x^{2}$", GRAPH), ex("2", "$y=2x$", GRAPH), ex("3", "[T] A cart rolls down an invented ramp for six seconds and stops.", GRAPH), ex("4", "$y=3x$", GRAPH)];
    expect(endGroups(items).map((i) => i.instruction ?? null)).toEqual([GRAPH, GRAPH, null, null]);
  });
  test("members in sentences that share the instruction's words keep it; one about something else ends it", () => {
    const items = [
      ex("5", "The price of a widget can be approximated by the invented function $p(t)=3t$.", COST),
      ex("6", "Find the average price of a widget over the first five years.", COST),
      ex("7", "The speed of an invented cart can be approximated by $v(t)=2t$ in metres.", COST),
    ];
    expect(endGroups(items).map((i) => i.instruction ?? null)).toEqual([COST, COST, null]);
  });
  test("never its first member; never by a fragment that finishes the instruction's sentence; never a setup the members share", () => {
    expect(endGroups([ex("8", "Explain in words why an invented line has no slope at all.", GRAPH)])[0]!.instruction).toBe(GRAPH);
    const fragment = [ex("9", "$y=x$", GRAPH), ex("10", "$dV$ if an invented cylinder grows from three to four units tall", GRAPH)];
    expect(endGroups(fragment)[1]!.instruction).toBe(GRAPH);
    expect(ownSentence(fragment[1]!)).toBe(false);
    const shared = [ex("11", "Compute the invented count for the first week of the trial.", LET), ex("12", "Assume the count doubles each day and draw the field of slopes.", LET)];
    expect(endGroups(shared).map((i) => i.instruction)).toEqual([LET, LET]);
  });
  test("a new instruction starts a new group; other kinds are untouched; run again it changes nothing", () => {
    const items = [ex("13", "$y=x$", GRAPH), ex("14", "[T] An invented boat crosses a river of width ten metres today.", GRAPH), ex("15", "$y=1$", COST), item({ module: "g1", kind: "example", number: "1", statement: "A worked invented example." })];
    const once = endGroups(items);
    expect(once.map((i) => i.instruction ?? null)).toEqual([GRAPH, null, COST, null]);
    expect(endGroups(once)).toEqual(once);
  });
});

describe("continuesOf: an exercise that leans on the one before it", () => {
  const setup = ex("20", "The speed of an invented cart is given by $v(t)=2t$ metres a second.");
  test("a short question about what the one before set up, with nothing of its own", () => {
    const next = ex("21", "What is the average speed of the cart over the first second?");
    expect(continuesOf([setup, next]).get(next)).toBe(setup);
  });
  test("one that names the preceding exercise", () => {
    const next = ex("22", "Use the table in the preceding exercise to estimate the rate.");
    expect(continuesOf([ex("19", "$y=x$"), next]).get(next)?.number).toBe("19");
  });
  test("not one with a setup of its own, not one sharing too little, not across modules", () => {
    expect(continuesOf([setup, ex("23", "What is the speed of a cart given by $v(t)=5t$?")]).size).toBe(0);
    expect(continuesOf([setup, ex("24", "What is the mass of an invented moon?")]).size).toBe(0);
    expect(continuesOf([setup, { ...ex("25", "What is the average speed of the cart?"), module: "g2" }]).size).toBe(0);
  });
});
